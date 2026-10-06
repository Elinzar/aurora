import { attach } from './sdk/attach.js';
import { isWorking, stopTurn } from './sdk/ui.js';
import { config, memory } from './sdk/agent.js';

// Drives the actual composer and attachment flow. Sending a financial file
// authorizes only its validated append and categories on newly added rows;
// destructive and unrelated writes keep visible confirmation.
export const chat = {
  busy:isWorking,
  stop:stopTurn,
  attach,
  confirm(accept){
    const button = /** @type {HTMLButtonElement} */ (document.querySelector(accept ? '#log [data-ok]' : '#log [data-no]'));
    if(!button) return false; button.click(); return true;
  },
  async send({ text = '', files = [] } = {}){
    await /** @type {any} */ (window).AV.ready;
    if(!config().provider) throw new Error('Conectá ChatGPT antes de usar chat.send.');
    if(isWorking()) throw new Error('Hay una respuesta en curso.');
    if(files.length){ const result = await attach(files); if(result.refused.length) throw new Error(result.refused.map(file => file.why).join('; ')); }
    if(!text.trim() && !files.length) throw new Error('Necesito una pregunta o un archivo.');
    const input = /** @type {HTMLTextAreaElement} */ (document.querySelector('textarea#ask-in')); input.value = text;
    input.dispatchEvent(new Event('input', { bubbles:true }));
    return new Promise(resolve => {
      window.addEventListener('av:turn-complete', event => resolve({ .../** @type {CustomEvent} */ (event).detail, messages:memory().filter(row => row.role === 'user' || row.role === 'assistant'), transcript:document.getElementById('log').innerText }), { once:true });
      /** @type {HTMLFormElement} */ (document.querySelector('form#ask')).requestSubmit();
    });
  }
};
