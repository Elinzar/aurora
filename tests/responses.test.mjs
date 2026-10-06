import test from 'node:test';
import assert from 'node:assert/strict';
import { complete, readStream, responses } from '../src/agent/sdk/providers.js';
const event = value => 'data: ' + JSON.stringify(value) + '\r\n\r\n';
test('account model catalog, streaming and namespaced tools are used', async () => {
  let requests = 0;
  const result = await complete('chatgpt', { model:'', access_token:'test' }, [{ role:'system', content:'rules' }, { role:'user', content:'hello' }], [{ name:'inspect', description:'inspect', params:{ type:'object' } }], async (url, init) => {
    requests++;
    if(url.endsWith('/models')) return Response.json({ models:[{ slug:'hidden', visibility:'hide' }, { slug:'available', visibility:'list' }] });
    const body = JSON.parse(init.body);
    assert.equal(body.model, 'available');
    assert.equal(body.stream, true);
    assert.equal(body.store, false);
    assert.equal(body.tools[0].type, 'namespace');
    assert.equal(body.tools[0].tools[0].name, 'inspect');
    assert.equal(body.tools[0].tools[0].strict, false);
    assert.equal(body.instructions, 'rules');
    assert.equal(body.input[0].role, 'user');
    const bytes = new TextEncoder().encode(event({ type:'response.completed', response:{ output:[{ type:'message', content:[{ type:'output_text', text:'hola ñ' }] }] } }));
    return new Response(new ReadableStream({ start(controller){ for(const byte of bytes) controller.enqueue(Uint8Array.of(byte)); controller.close(); } }));
  });
  assert.equal(result.text, 'hola ñ');
  assert.equal(requests, 2);
});
test('partial text, failures and incomplete responses cannot become success', async () => {
  await assert.rejects(readStream(new Response(event({ type:'response.output_text.delta', delta:'partial' }))), /sin response.completed/);
  for(const type of ['response.failed','response.incomplete','error']){
    await assert.rejects(readStream(new Response(event({ type, response:{ error:{ code:'usage_limit' } } }))), /usage_limit/);
  }
});
test('store:false completion assembles streamed messages and function calls when terminal output is empty', async () => {
  const message = { type:'message', content:[{ type:'output_text', text:'hola' }] };
  const call = { type:'function_call', call_id:'call-1', name:'inspect', arguments:'{"id":1}', namespace:'aurora' };
  const body = event({ type:'response.output_item.done', output_index:1, item:call }) + event({ type:'response.output_item.done', output_index:0, item:message }) + event({ type:'response.completed', response:{ output:[], status:'completed' } });
  const response = await readStream(new Response(body));
  assert.deepEqual(response.output, [message, call]);
  const result = await complete('chatgpt', { model:'available', access_token:'test' }, [], [], async () => new Response(body));
  assert.equal(result.text, 'hola');
  assert.deepEqual(result.calls, [{ id:'call-1', name:'inspect', args:{ id:1 } }]);
});
test('text deltas are delivered before the terminal event', async () => {
  let controller;
  const deltas = [];
  const response = new Response(new ReadableStream({ start(value){ controller = value; } }));
  const pending = readStream(response, delta => deltas.push(delta));
  controller.enqueue(new TextEncoder().encode(event({ type:'response.output_text.delta', delta:'first' })));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(deltas, ['first']);
  controller.enqueue(new TextEncoder().encode(event({ type:'response.completed', response:{ output:[] } })));
  controller.close();
  await pending;
});

test('document images preserve the selected vision detail, separate from tool text', () => {
  const image='data:image/jpeg;base64,ZmFrZS1pbWFnZQ==';
  const payload=responses.build({model:'available'},[{role:'system',content:'Read source safely'},{role:'user',content:'Page one',images:[image],imageDetail:'original'}],[]);
  assert.equal(payload.input[0].content[1].type,'input_image');
  assert.equal(payload.input[0].content[1].image_url,image);
  assert.equal(payload.input[0].content[1].detail,'original');
  const fallback=responses.build({model:'available'},[{role:'user',content:'Photo',images:[image]}],[]);
  assert.equal(fallback.input[0].content[1].detail,'high');
  assert.equal(payload.store,false);
});
