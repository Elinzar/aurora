import { esc } from '../dom/writer.js';

export function mdToHtml(text){
  let out = esc(String(text || ''));
  out = out.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  out = out.replace(/(^|\s)\*([^*\n]+)\*/g, '$1<em>$2</em>');
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  return out.replace(/\n{2,}/g, '<br><br>').replace(/\n/g, ' ');
}

