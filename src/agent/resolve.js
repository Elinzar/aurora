import { N, PLACES, VIEWS, VLAB } from './places.js';
import { intakeOpen } from '../app/intake.js';
import { TX } from '../data/state.js';
import { DF_S, money, moneyC, n1, norm } from '../format.js';
import { $, T } from '../util/dom.js';
import { AN, REC, REC_TOP } from '../views/pulso.js';
/* AGENT/RESOLVE */










const stem = w => w.length > 4 ? w.replace(/(es|s)$/, '') : w;
function score(text, tokens){
  const t = ' ' + norm(text) + ' ';
  let s = 0;
  tokens.forEach(raw => {
    const w = stem(raw);
    if(w.length < 3) return;
    const rx = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if(new RegExp('(^|[^a-z0-9])' + rx + '([^a-z0-9]|$)').test(t)) s += 12;
    else if(w.length >= 5 && t.indexOf(' ' + w) >= 0) s += 9;
    else if(t.split(' ').some(k => k.length >= 4 && (stem(k) === w || (stem(k).indexOf(w) === 0 && w.length >= 4)))) s += 5;
  });
  return s;
}
/* Verbs are matched as prefixes, never as exact stems. "señalamé" is spelled
   senalame, senalar, senale, senalizame, seniale… and "ubicate" is not the verb
   "ubica" plus a typo. An anchored alternation silently drops every inflected
   form, the question falls through to the numeric branches, and the agent
   answers a question nobody asked. */
const POINTER_VERB = /^(senal\w*|marc\w*|apunt\w*|encuadr\w*|mostr\w*|ubic\w*|ensen\w*|mira\w*|destac\w*|resalt\w*)\b/;
const tourTokens = q => /\b(recorr\w*|gui\w*|orient\w*|primer\w*|tura?\b|empec\w*|explic\w*|todo|toda|todo_?)\b/.test(norm(q));

/* Every region the markup itself marks as addressable. */
function liveRegions(){
  const out = [];
  /* Un cajón cerrado no es una región viva: enumerarlo haría que el agente
     ofreciera señalar algo que nadie puede ver. */
  const closedDrawer = !intakeOpen;
  document.querySelectorAll('[data-od-id]').forEach(el => {
    if(!el.id) return;
    if(closedDrawer && el.closest('#intake')) return;
    const r = el.getBoundingClientRect();
    if(r.width < 2 || r.height < 2) return;
    let v = TX.view;
    const sec = el.closest('.view');
    if(sec && sec.id) v = sec.id.replace('view-', '');
    out.push({ id: el.id, view: v, el, label: (el.getAttribute('data-od-label') || el.textContent || '').trim().slice(0, 48) });
  });
  return out;
}

function resolvePointing(q){
  const n = norm(q);
  const bare = n.replace(POINTER_VERB, '').replace(/^(el|la|los|las|un|una|el.un|algo|eso|esta|este)/, ' ').replace(/\b(a|el|la|los|las|por|de|del|en|que|se|muy|todo|toda)\b/g, ' ');
  const tokens = bare.split(/\s+/).filter(w => w.length > 1 && w.length < 26);
  if(!tokens.length) return null;
  /* The full shape, declared rather than inferred. Inference took the first
     `push` in the function as the type of all the rest, so a candidate that
     carries `alt`, `intake` and `places` — which is how a target that only
     exists once a drawer is open gets its fallback — was typed as not
     having them, and every read of those three fields in the agent was a
     type error even though the value is always there at runtime. A lying
     annotation is not a cosmetic problem: it is the type checker
     reporting a defect that does not exist while a real one goes untyped. */
  /** @type {{s:number, targets:string[], label:string, view:string,
   *          note?:string, alt?:string[], intake?:boolean, places?:boolean}[]} */
  const cands = [];
  const T = tokens.map(stem);
  let catBest = 0;

  /* A · a category in the data — the most specific thing on the screen */
  if(AN) for(let i = 0; i < Math.min(8, AN.cats.length); i++){
    const c = AN.cats[i];
    const s = score(c.cat, tokens);
    if(s > catBest) catBest = s;
    if(s > 0) cands.push({ s: s + 60, targets: ['driver-' + i], label: c.cat, view: 'pulso',
      note: '<b>' + moneyC(c.v, AN.cur) + '</b> en ' + AN.days + ' días — <b>' + n1(c.share * 100) + '%</b> de todo lo que gastaste, en ' +
            AN.rows.filter(r => r.amt < 0 && r.cat === c.cat).length + ' movimientos. Clic en la fila para abrir el detalle.' });
  }
  /* B · a recurring charge. Asking for "Alquiler" wants the category; asking
     for "Alquiler Inmobiliaria Sur" wants the charge. The way to tell them
     apart is how much more of the name the charge matches — so the charge only
     takes the lead when it is genuinely the better answer, never merely
     because it exists. */
  (REC || []).slice(0, REC_TOP).forEach((r, i) => {
    const s = score(r.desc, tokens);
    if(s > 0) cands.push({ s: s + 40 + (s > catBest ? 30 : 0), targets: ['rec-' + i], label: r.desc.split(' ').slice(0, 2).join(' '), view: 'orbita',
      note: '<b>' + money(r.monthly, r.cur) + '</b> por mes. Próximo cobro el <b>' + DF_S.format(r.next) + '</b>.' });
  });
  /* C · declared places */
  PLACES.forEach(p => {
    const s = score(p._keys, tokens);
    /* `alt` has to travel with the candidate: a region that only exists once
       something is open (the drop zone, replaced by "Reemplazar" when a file
       is already loaded) can only be reached through the fallback list, and
       dropping it here is what made the agent fall through to the tour and
       encircle something that had nothing to do with the question. */
    if(s > 0) cands.push({ s, targets: p.targets, alt: p.alt, label: p.label, view: p.view, intake: p.intake, note: N(p), places: true });
  });
  /* D · whatever the live DOM marks, including ids like insight-2 */
  liveRegions().forEach(r => {
    const s = score(r.label, tokens);
    if(s > 6) cands.push({ s: s - 4, targets: [r.id], label: r.label || r.id, view: r.view,
      note: 'Te lo encuadro en <b>' + VLAB[r.view] + '</b>.' });
  });
  /* E · a screen by name */
  VIEWS.forEach(v => {
    const s = score(VLAB[v] + ' ' + v, tokens);
    if(s > 0) cands.push({ s: s + 2, targets: ['view-' + v], label: VLAB[v], view: v, note: 'Esta es la pantalla de <b>' + VLAB[v] + '</b>.' });
  });

  if(!cands.length) return null;
  cands.sort((a, b) => b.s - a.s);
  return cands[0];
}

/* ---------------------------------------------------------------
   17.3 · tours — the guided read
   Each step names a place and says why it matters with live figures.
   --------------------------------------------------------------- */
export { POINTER_VERB, liveRegions, resolvePointing, score, stem, tourTokens };
