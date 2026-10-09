import { openaiRoute } from '../host/lib/openai.js';
const assert = condition => { if(!condition) throw new Error('Assertion failed'); };
const auth = { access_token:'host-secret', usePlan:true, scope:'chatgpt.tokens.use.direct' };
const req = (path, init = {}) => new Request('http://127.0.0.1:4322/api/openai/' + path, init);
Deno.test('inference is streamed from Deno with host credentials and required settings', async () => {
  let controller;
  const upstream = new ReadableStream({ start(value){ controller = value; value.enqueue(new TextEncoder().encode('data: first\n\n')); } });
  const request = req('responses', { method:'POST', headers:{ origin:'http://127.0.0.1:4322', authorization:'Bearer page-secret' }, body:JSON.stringify({ model:'available', input:[], store:true, stream:false }) });
  const response = await openaiRoute(request, new URL(request.url), { getAuth:async () => auth, fetchImpl:async (url, init) => {
    assert(url === 'https://api.openai.com/v1/responses');
    assert(init.headers.authorization === 'Bearer host-secret');
    assert(init.redirect === 'error');
    const body = JSON.parse(init.body);
    assert(body.store === false && body.stream === true);
    return new Response(upstream, { headers:{ 'content-type':'text/event-stream', 'x-request-id':'test-request' } });
  } });
  assert(response.status === 200 && response.headers.get('x-request-id') === 'test-request');
  const reader = response.body.getReader();
  assert(new TextDecoder().decode((await reader.read()).value) === 'data: first\n\n');
  controller.close();
  assert((await reader.read()).done);
  reader.releaseLock();
});
Deno.test('unknown routes, methods, foreign origins and unsigned sessions make no upstream call', async () => {
  let calls = 0;
  const deps = { getAuth:async () => null, fetchImpl:() => { calls++; throw new Error('unexpected'); } };
  for(const [request, status] of [
    [req('other'),404], [req('responses'),405],
    [req('responses', { method:'POST', headers:{ origin:'http://evil.example' }, body:'{}' }),403],
    [req('models'),401]
  ]) assert((await openaiRoute(request, new URL(request.url), deps)).status === status);
  assert(calls === 0);
});

Deno.test('cancel endpoint aborts an upstream request before headers arrive', async () => {
  const requestId = crypto.randomUUID();
  let started;
  const upstreamStarted = new Promise(resolve => { started = resolve; });
  let upstreamSignal;
  const request = req('responses', { method:'POST', headers:{ origin:'http://127.0.0.1:4322', 'x-aurora-request-id':requestId }, body:'{}' });
  const pending = openaiRoute(request, new URL(request.url), {
    getAuth:async () => auth,
    fetchImpl:(_url, init) => {
      upstreamSignal = init.signal;
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(init.signal.reason), { once:true });
        started();
      });
    },
  });
  await upstreamStarted;
  const cancel = req('cancel', { method:'POST', headers:{ origin:'http://127.0.0.1:4322' }, body:JSON.stringify({ requestId }) });
  const cancelled = await openaiRoute(cancel, new URL(cancel.url));
  assert(cancelled.status === 200 && (await cancelled.json()).ok);
  const response = await pending;
  assert(upstreamSignal.aborted, 'Host cancellation must abort the upstream signal');
  assert(response.status === 499, 'An aborted upstream request should return the cancellation status');
});

Deno.test('cancelling an active stream cancels its upstream reader and releases the request id', async () => {
  const requestId = crypto.randomUUID();
  let upstreamCancelled = false;
  let started;
  const streamStarted = new Promise(resolve => { started = resolve; });
  const request = req('responses', { method:'POST', headers:{ origin:'http://127.0.0.1:4322', 'x-aurora-request-id':requestId }, body:'{}' });
  const response = await openaiRoute(request, new URL(request.url), {
    getAuth:async () => auth,
    fetchImpl:async () => {
      const body = new ReadableStream({
        start(controller){ controller.enqueue(new TextEncoder().encode('first chunk')); started(); },
        cancel(){ upstreamCancelled = true; },
      });
      return new Response(body, { headers:{ 'content-type':'application/octet-stream' } });
    },
  });
  await streamStarted;
  const reader = response.body.getReader();
  assert(new TextDecoder().decode((await reader.read()).value) === 'first chunk');
  const cancel = req('cancel', { method:'POST', headers:{ origin:'http://127.0.0.1:4322' }, body:JSON.stringify({ requestId }) });
  const cancelResponse = await openaiRoute(cancel, new URL(cancel.url));
  assert(cancelResponse.status === 200);
  await reader.cancel('consumer stopped');
  assert(upstreamCancelled, 'Cancelling the response reader must cancel the upstream stream');

  const retry = req('responses', { method:'POST', headers:{ origin:'http://127.0.0.1:4322', 'x-aurora-request-id':requestId }, body:'{}' });
  const retried = await openaiRoute(retry, new URL(retry.url), { getAuth:async () => auth, fetchImpl:async () => new Response('ok') });
  assert(retried.status === 200, 'Finished requests must release their IDs for later use');
});

Deno.test('an upstream response stream that goes idle terminates and releases its request id', async () => {
  const requestId = crypto.randomUUID();
  let upstreamCancelled = false, upstreamAborted = false;
  const request = req('responses', { method:'POST', headers:{ origin:'http://127.0.0.1:4322', 'x-aurora-request-id':requestId }, body:'{}' });
  const response = await openaiRoute(request, new URL(request.url), {
    streamIdleTimeoutMs:20,
    getAuth:async () => auth,
    fetchImpl:async (_url, init) => {
      init.signal.addEventListener('abort', () => { upstreamAborted = true; }, { once:true });
      return new Response(new ReadableStream({ cancel(){ upstreamCancelled = true; } }), {
        headers:{ 'content-type':'text/event-stream' },
      });
    },
  });
  let streamError;
  try { await response.text(); } catch(error) { streamError = error; }
  assert(streamError instanceof Error, 'A stalled stream must reject instead of leaving inference pending');
  assert(upstreamAborted, 'A stalled stream must abort the upstream request');
  assert(upstreamCancelled, 'A stalled stream must cancel the upstream reader');

  const retry = req('responses', { method:'POST', headers:{ origin:'http://127.0.0.1:4322', 'x-aurora-request-id':requestId }, body:'{}' });
  const retried = await openaiRoute(retry, new URL(retry.url), { getAuth:async () => auth, fetchImpl:async () => new Response('ok') });
  assert(retried.status === 200, 'Timed-out requests must release their IDs for later use');
});

Deno.test('an early cancellation prevents a later inference request from using credentials or contacting OpenAI', async () => {
  const requestId = crypto.randomUUID();
  const cancel = req('cancel', { method:'POST', headers:{ origin:'http://127.0.0.1:4322' }, body:JSON.stringify({ requestId }) });
  assert((await openaiRoute(cancel, new URL(cancel.url))).status === 200);
  let calls = 0;
  const request = req('responses', { method:'POST', headers:{ origin:'http://127.0.0.1:4322', 'x-aurora-request-id':requestId }, body:'{}' });
  const response = await openaiRoute(request, new URL(request.url), {
    getAuth:async () => { calls++; return auth; },
    fetchImpl:async () => { calls++; return new Response('unexpected'); },
  });
  assert(response.status === 499 && calls === 0);
});

Deno.test('vision payloads pass the host boundary and oversized requests remain bounded', async () => {
  let calls=0;
  const image='data:image/jpeg;base64,' + 'A'.repeat(3*1024*1024);
  const request=req('responses',{method:'POST',body:JSON.stringify({input:[{role:'user',content:[{type:'input_image',image_url:image}]}]})});
  const response=await openaiRoute(request,new URL(request.url),{getAuth:async()=>auth,fetchImpl:async(_url,init)=>{
    calls++;const input=JSON.parse(init.body);assert(input.input[0].content[0].image_url===image);return new Response('ok');
  }});
  assert(response.status===200 && calls===1);await response.text();
  const oversized=req('responses',{method:'POST',body:' '.repeat(16*1024*1024+1)});
  const blocked=await openaiRoute(oversized,new URL(oversized.url),{getAuth:async()=>auth,fetchImpl:async()=>{calls++;return new Response('unexpected');}});
  assert(blocked.status===413 && calls===1);
});
