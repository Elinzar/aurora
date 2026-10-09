import { mdToHtml } from './prose.js';
import { get, write } from '../app/vault.js';
import { displayTranscriptRow, memory, restore, clearMemory } from './sdk/agent.js';
import { push } from './places.js';
import { esc, set } from '../dom/writer.js';
const KEY = 'chats';
let chats = [], active = null, newPending = true;
const log = document.getElementById('log');
function save(rows){
  if(!rows.length) return;
  if(!active) active = crypto.randomUUID();
  const firstUser=rows.find(r => r.role === 'user');
  const entry = { id:active, title:(firstUser?.displayContent || firstUser?.content || 'Conversación').slice(0,90), at:Date.now(), rows };
  chats = [entry, ...chats.filter(c => c.id !== active)].slice(0,30);
  write(KEY, JSON.stringify(chats));
}
window.addEventListener('av:data-cleared', () => { chats = []; active = null; newPending = false; log.replaceChildren(); });
window.addEventListener('av:thread', event => save(/** @type {CustomEvent} */ (event).detail));
export async function welcome(){
  const stored = await get(KEY);
  try {
    chats = JSON.parse(stored.text || '[]').filter(c => c.id && Array.isArray(c.rows)).slice(0,30).map(chat => {
      const rows=chat.rows.map(displayTranscriptRow);
      const firstUser=rows.find(row=>row.role==='user');
      const title=firstUser?.displayContent||firstUser?.content||chat.title||'Conversación';
      return {...chat,title:title.slice(0,90),rows};
    });
  } catch { chats = []; }
  const rows = memory();
  if(rows.length){ active = chats.find(c => JSON.stringify(c.rows) === JSON.stringify(rows))?.id || null; save(rows); }
  showHistory();
}
export function showHistory(){
  newPending = true; active = null;
  log.replaceChildren();
  const home = document.createElement('section');
  home.className = 'chat-home'; home.id = 'chat-home';
  set(home, '<div class="micro">Aurora</div><h2>Tu espacio de lectura</h2><p>Traé un extracto o empezá una conversación.</p><div class="micro">Conversaciones</div>' +
    (chats.length ? chats.map(c => '<button type="button" class="chat-history" data-chat="' + esc(c.id) + '"><span>' + esc(c.title) + '</span><time>' + new Date(c.at).toLocaleDateString('es-UY') + '</time></button>').join('') : '<p class="chat-home__empty">Tus conversaciones aparecerán acá, guardadas en este dispositivo.</p>'));
  home.addEventListener('click', event => {
    const button = /** @type {HTMLElement} */ ((/** @type {HTMLElement} */ (event.target)).closest('[data-chat]'));
    const id = button?.dataset.chat;
    const chat = chats.find(c => c.id === id); if(!chat) return;
    active = id; newPending = false; restore(chat.rows);
    dismissWelcome();
    for(const row of chat.rows) push(row.role === 'user' ? 'msg--u' : 'msg--a', '', row.role === 'user' ? esc(row.displayContent || row.content).replace(/\n/g, '<br>') : mdToHtml(row.content));
  });
  log.appendChild(home);
}
export function dismissWelcome(){
  const home = document.getElementById('chat-home'); if(!home || home.dataset.leaving) return;
  home.dataset.leaving = 'true';
  home.inert = true;
  home.addEventListener('animationend', () => home.remove(), { once:true });
  setTimeout(() => home.remove(), 300);
}
export function beginConversation(){
  if(newPending){ active = null; clearMemory(); newPending = false; }
  dismissWelcome();
}
export function newConversation(){ clearMemory(); showHistory(); }
