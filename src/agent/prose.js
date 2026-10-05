import { esc } from '../dom/writer.js';

export function mdToHtml(text, partial = false){
  let source = String(text || '');
  if(partial){
    if((source.match(/`/g) || []).length % 2) source += '`';
    if((source.match(/\*\*/g) || []).length % 2) source += '**';
  }
  const inline = value => {
    const codes = [];
    let out = esc(value).replace(/`([^`]+)`/g, (_, code) => { codes.push('<code>' + code + '</code>'); return '\u0000' + (codes.length - 1) + '\u0000'; });
    out = out.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|\s)\*([^*\n]+)\*/g, '$1<em>$2</em>');
    return out.replace(/\u0000(\d+)\u0000/g, (_, index) => codes[Number(index)]);
  };
  let out = '', list = '';
  for(const line of source.split('\n')){
    const match = line.match(/^\s*(?:([-+*])\s+|\d+[.)]\s+)(.*)$/);
    const kind = match ? (match[1] ? 'ul' : 'ol') : '';
    if(list && kind !== list){ out += '</' + list + '>'; list = ''; }
    if(kind){ if(!list){ list = kind; out += '<' + list + '>'; } out += '<li>' + inline(match[2]) + '</li>'; }
    else out += inline(line) + '<br>';
  }
  if(list) out += '</' + list + '>';
  return out.replace(/<br>$/, '');
}

const graphemes = new Intl.Segmenter(undefined, { granularity:'grapheme' });
export function renderStreamingProse(body, text, state, animate){
  const template = document.createElement('template'); template.innerHTML = mdToHtml(text, true);
  const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT);
  const nodes = []; while(walker.nextNode()) nodes.push(walker.currentNode);
  const now = performance.now(); let offset = 0, stagger = 0;
  const previous = state.proseLetters || [], next = [];
  for(const node of nodes){
    const fragment = document.createDocumentFragment(); let word = null;
    for(const { segment } of graphemes.segment(node.textContent)){
      const old = previous[offset];
      const born = old?.text === segment ? old.born : now + Math.min(stagger++ * 4, 40);
      next[offset++] = { text:segment, born };
      if(/\s/u.test(segment)){ fragment.appendChild(document.createTextNode(segment)); word = null; continue; }
      if(!word){ word = document.createElement('span'); word.className = 'msg__word'; fragment.appendChild(word); }
      if(!animate || now - born >= 220) word.appendChild(document.createTextNode(segment));
      else {
        const letter = document.createElement('span'); letter.className = 'msg__reveal'; letter.textContent = segment;
        letter.style.animationDelay = (born - now) + 'ms'; word.appendChild(letter);
      }
    }
    node.parentNode.replaceChild(fragment, node);
  }
  state.proseLetters = next;
  body.replaceChildren(template.content);
}
