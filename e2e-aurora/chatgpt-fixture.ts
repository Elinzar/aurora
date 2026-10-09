import type { Page } from '@playwright/test';
export async function mockChatGPT(page: Page, connected = true){
  await page.route(/\/(?:v1|api\/openai)\/models$/, route => route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify({ models:[{ slug:'fixture-model', visibility:'list' }] }) }));
  /* The Deno host answers the same-origin cancellation endpoint. E2E serves
     the static page without that host, so model-stream mocks must provide it
     too; otherwise a normal stream close looks like a console error (404). */
  await page.route('**/api/openai/cancel', route => route.fulfill({ status:200, contentType:'application/json', body:'{"ok":true}' }));
  await page.route('**/api/bridge/chatgpt_*', route => route.fulfill({ status:200, contentType:'application/json',
    body:JSON.stringify({ ok:true, auth:connected ? {
      authenticated:true,
      saved_at:Date.now(), expires_at:Date.now()+3600_000, expires_in:3600,
      scope:'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct',
      usePlan:true, account:{ email:'test@example.com' }
    } : null }) }));
}
export const responseText = (text: string) => ({ output:[{ type:'message', role:'assistant', content:[{ type:'output_text', text }] }] });
export const responseCall = (name: string, args: unknown) => ({ output:[{ type:'function_call', call_id:'c1', name, arguments:JSON.stringify(args) }] });

export const streamResponse = (response: unknown) => 'event: response.completed\ndata: ' + JSON.stringify({ type:'response.completed', response }) + '\n\n';
