/* ================================================================
   PREFS — the agent's projection of the settings dialog
   ------------------------------------------------------------
   The spotlight and the agent's voice both need two facts about
   how the product is configured. Publishing them from a leaf module
   keeps the dependency graph acyclic: neither of them has to know
   that a settings dialog exists, and the dialog does not have to
   know who reads it.
   ================================================================ */
const P = { notes:true, autoPoint:false, name:'', navigation:'button', tourStart:'auto', tourFinish:'auto', tourPace:2400, model:'gpt-5.6-luna' };
export { P };

// Account identity is a session default, separate from the saved custom name.
let accountName = '';
export function chatName(){ return P.name || accountName || 'Tu'; }
export function syncChatName(){
  document.querySelectorAll('.msg--u').forEach(message => {
    message.setAttribute('aria-label', chatName());
    const label = message.querySelector('.msg__t'); if(label) label.textContent = chatName();
  });
}
export function setAccountName(name){
  accountName = typeof name === 'string' ? name.trim().slice(0,60) : '';
  syncChatName();
  const input = document.getElementById('set-name');
  if(input instanceof HTMLInputElement && !P.name && document.activeElement !== input) input.value = chatName() === 'Tu' ? '' : chatName();
}
