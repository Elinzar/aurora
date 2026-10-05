import { prepareWithSegments, measureLineStats, layout, clearCache } from '../../vendor/pretext/layout.js';

// ResizeObserver supplies the available width; Pretext measures the text
// without reading the height of every bubble during a streamed update.
const entries = new Map();
let width = 0;
const container = document.getElementById('log');
function measure(message){
  if(!message.isConnected) { entries.delete(message); return; }
  const body = message.querySelector('.msg__b');
  if(!body || !width) return;
  const user = message.classList.contains('msg--u');
  const assistant = message.classList.contains('msg--a');
  const streaming = message.classList.contains('msg--streaming');
  if(!user && !assistant && !streaming) { body.style.minHeight = ''; return; }
  const style = getComputedStyle(body);
  const text = body.textContent || '';
  const font = style.fontSize + ' ' + style.fontFamily;
  let cached = entries.get(message);
  if(!cached || cached.text !== text || cached.font !== font){
    cached = { text, font, prepared:prepareWithSegments(text, font, { whiteSpace:'pre-wrap' }) };
    entries.set(message, cached);
  }
  const available = Math.max(24, user ? width * .88 - 26 : width - 14);
  if(user){
    const stats = measureLineStats(cached.prepared, available);
    body.style.width = Math.min(available, Math.max(16, Math.ceil(stats.maxLineWidth) + 2)) + 'px';
  }
  /* Reserve the measured text block for live and completed assistant prose.
     The words stay in their native DOM (including markdown semantics); this
     only prevents a width/font change from making the transcript jump while
     the browser catches up with wrapping. */
  if(streaming || assistant) body.style.minHeight = layout(cached.prepared, available, parseFloat(style.lineHeight)).height + 'px';
  else body.style.minHeight = '';
  message.dataset.textLayout = 'pretext';
}
export function layoutMessage(message){
  entries.set(message, entries.get(message) || null);
  measure(message);
}
if(container){
  new MutationObserver(records => { for(const record of records) for(const node of record.removedNodes) entries.delete(node); }).observe(container, { childList:true });
  new ResizeObserver(([entry]) => {
    if(entry.contentRect.width === width) return;
    width = entry.contentRect.width;
    for(const message of entries.keys()) measure(message);
  }).observe(container);
  document.fonts.ready.then(() => {
    clearCache();
    for(const message of entries.keys()) entries.set(message, null);
    for(const message of entries.keys()) measure(message);
  });
}

let noteCache = new WeakMap();
document.fonts.ready.then(() => { noteCache = new WeakMap(); });
// Called before spotlight placement, so its box includes the reserved text height.
export function layoutNote(body){
  if(!body?.isConnected || !body.clientWidth) return;
  const style = getComputedStyle(body);
  const text = body.textContent || '';
  const font = style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily;
  const available = body.clientWidth;
  let cached = noteCache.get(body);
  if(!cached || cached.text !== text || cached.font !== font){
    cached = { text, font, prepared:prepareWithSegments(text, font) };
    noteCache.set(body, cached);
  }
  const height = layout(cached.prepared, available, parseFloat(style.lineHeight)).height;
  body.style.minHeight = height + 'px';
  body.dataset.textLayout = 'pretext';
}
