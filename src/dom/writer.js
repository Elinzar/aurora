import { $$ } from '../util/dom.js';
/* DOM/WRITER */


/* ================================================================
   14 · SAFE DOM WRITER
   ================================================================ */
function esc(s){
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
}
function html(str){
  const doc = new DOMParser().parseFromString('<body>' + str + '</body>', 'text/html');
  $$('script,iframe,object,embed,link,meta', doc.body).forEach(n => n.remove());
  const f = document.createDocumentFragment();
  Array.from(doc.body.childNodes).forEach(n => f.appendChild(document.importNode(n, true)));
  return f;
}
const set = (el, str) => el.replaceChildren(html(str));
export { esc, html, set };
