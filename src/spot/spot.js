import { layoutNote } from '../agent/message-layout.js';
import { openIntake } from '../app/intake.js';
import { go } from '../app/nav.js';
import { P } from '../app/prefs.js';
import { redrawAll } from '../app/redraw.js';
import { elementOf, find as surfaceFind, gatesFor, reveal } from '../agent/sdk/surface.js';

import { TX } from '../data/state.js';
import { esc, set } from '../dom/writer.js';
import { Halo } from '../gl/halo.js';
import { $, CALM, clamp } from '../util/dom.js';
import { AN } from '../views/pulso.js';
/* SPOT/SPOT */

/* ================================================================
   16 · SPOTLIGHT — encircles real elements, never covers them
   ================================================================ */
const Spot = (function(){
  const pin = $('#pin'), bar = $('#spotbar'), main = $('#main');
  let steps = [], idx = 0, raf = 0, live = false, waited = 0, revealing = false;
  /* La transición entre un paso y el siguiente. El halo viaja del rectángulo
     viejo al nuevo en vez de saltar, y corre igual cuando el paso lo cambia el
     reloj (modo automático) que cuando lo cambia un clic en «Siguiente»: el
     que anima no es el que avanza. */
  const TRANS = 340;
  const anim = { sig: '', from: [], to: [], at: 0 };
  const built = { sig: null };

  /* A target counts only when it is genuinely on screen: rendered, sized, and
     inside the reading area. Anything else would halo empty space. */
  function boxOf(sel){
    const el = typeof sel === 'string' ? elementOf(sel) : sel;
    if(!el) return null;
    const r = el.getBoundingClientRect();
    if(r.width < 2 || r.height < 2) return null;
    const cs = getComputedStyle(el);
    if(cs.display === 'none' || cs.visibility === 'hidden') return null;
    return r;
  }
  /* A target counts when a real piece of it is on screen. Requiring the whole
     rect to fit was too strict twice over: a block taller than the reading
     column could never be encircled, and a control sitting under the sticky
     topbar was rejected as "off screen" when it is simply occluded. A partial
     target is a normal thing to point at. */
  const EDGE_T = 44, EDGE_B = 44, MIN_VIS = 34;
  function rectOf(sel){
    const el = typeof sel === 'string' ? elementOf(sel) : sel;
    const r = boxOf(el);
    if(!r) return null;
    const vw = window.innerWidth, vh = window.innerHeight;
    /* Los bordes de la ventana existen para no encerrar contenido que la
       barra fija está tapando. Esa regla es para la COLUMNA QUE SCROLLEA, no
       para el cromo de la app: un control del rail es una columna fija que va
       de borde a borde, y el inferior —agente y ajustes— queda pegado al
       borde de abajo por diseño. Con la guarda general, "señalamé los ajustes"
       recortaba 18 de sus 46 píxeles, daba menos del mínimo, y el halo se
       negaba a encender: el objetivo era una región de la propia pantalla.

       El cajón y el diálogo van en la misma lista: son superficies que ocupan
       su propio espacio y llegan hasta el borde de arriba. El botón de cerrar
       de la ingesta vive ahí, y con el margen de la columna el halo lo daba
       por tapado. */
    const chrome = el.closest && el.closest('#topbar, .rail, .console, #intake, #settings');
    const edgeT = chrome ? 2 : EDGE_T;
    const edgeB = chrome ? 2 : EDGE_B;
    const visH = Math.min(r.bottom, vh - edgeB) - Math.max(r.top, edgeT);
    const visW = Math.min(r.right, vw - (chrome ? 2 : 8)) - Math.max(r.left, (chrome ? 2 : 8));
    if(visH < Math.min(MIN_VIS, r.height) || visW < Math.min(MIN_VIS, r.width)) return null;
    return r;
  }
  const uniq = rs => {
    const o = [];
    rs.forEach(r => { if(!o.some(p => Math.abs(p.left - r.left) < 2 && Math.abs(p.top - r.top) < 2 && Math.abs(p.right - r.right) < 2 && Math.abs(p.bottom - r.bottom) < 2)) o.push(r); });
    return o;
  };
  const uni = rs => ({ left: Math.min.apply(null, rs.map(r => r.left)), top: Math.min.apply(null, rs.map(r => r.top)),
                       right: Math.max.apply(null, rs.map(r => r.right)), bottom: Math.max.apply(null, rs.map(r => r.bottom)) });
  const cur = () => steps[idx] || null;
  const shown = () => (cur() || { targets: [] }).targets || [];

  /* Scroll the reading column by hand — scrollIntoView breaks embedded previews. */
  function ensureVisible(sel){
    const el = typeof sel === 'string' ? elementOf(sel) : sel;
    if(!el) return;
    const r = el.getBoundingClientRect(), mr = main.getBoundingClientRect();
    const head = 54;
    const smooth = CALM ? 'auto' : 'smooth';
    /* A block taller than the column is not a reason to give up: the halo can
       encircle a partially visible block, so the only question is whether its
       top edge is on screen. Refusing to scroll here is what left anything in
       the lower half of a long screen permanently unpointable. */
    const tooTall = r.height > mr.height - head - 40;
    if(tooTall){
      if(r.top > mr.top + head + 8) main.scrollBy({ top: r.top - mr.top - head - 16, behavior: smooth });
      else if(r.bottom < mr.bottom - 12) main.scrollBy({ top: r.bottom - mr.bottom + 20, behavior: smooth });
      return;
    }
    if(r.top < mr.top + head + 8) main.scrollBy({ top: r.top - mr.top - head - 16, behavior: smooth });
    else if(r.bottom > mr.bottom - 12) main.scrollBy({ top: r.bottom - mr.bottom + 20, behavior: smooth });
  }

  /* The annotation always lands outside the halo: it never sits on the thing it
     describes, and it never crosses the viewport edge. */
  function placeNote(el, lead, r){
    const vw = window.innerWidth, vh = window.innerHeight, M = 14, G = 26;
    layoutNote(el.querySelector('.pin__notx'));
    const w = el.offsetWidth, h = el.offsetHeight;
    const fits = (x, y) => x >= M && y >= M && x + w <= vw - M && y + h <= vh - M;
    const cands = [
      { x: r.right + G, y: r.top,  side: 'r' },
      { x: r.left - G - w, y: r.top, side: 'l' },
      { x: r.left, y: r.bottom + G, side: 'b' },
      { x: r.left, y: r.top - G - h, side: 'a' }
    ];
    let pick = cands.find(c => fits(c.x, c.y));
    if(!pick){
      pick = cands.map(c => ({ c, a: Math.max(0, Math.min(vw - M, c.x + w) - Math.max(M, c.x)) * Math.max(0, Math.min(vh - M, c.y + h) - Math.max(M, c.y)) }))
        .sort((p, q) => q.a - p.a)[0].c;
      pick = { x: clamp(pick.x, M, Math.max(M, vw - w - M)), y: clamp(pick.y, M, Math.max(M, vh - h - M)), side: pick.side };
    }
    el.style.left = pick.x + 'px';
    el.style.top  = pick.y + 'px';
    /* a 1px leader from the annotation's inner edge to the halo */
    let lx, ly, lw, lh;
    if(pick.side === 'r'){ lx = r.right; ly = clamp(pick.y + 16, r.top, r.bottom); lw = G; lh = 1; }
    else if(pick.side === 'l'){ lx = pick.x + w; ly = clamp(pick.y + 16, r.top, r.bottom); lw = G; lh = 1; }
    else if(pick.side === 'b'){ ly = r.bottom; lx = clamp(pick.x + 16, r.left, r.right); lw = 1; lh = G; }
    else { ly = pick.y + h; lx = clamp(pick.x + 16, r.left, r.right); lw = 1; lh = G; }
    lead.style.cssText = 'left:' + lx + 'px;top:' + ly + 'px;width:' + Math.max(1, lw) + 'px;height:' + Math.max(1, lh) + 'px;';
  }

  function paint(){
    const step = cur();
    if(!step){ API.stop(); return; }
    /* Build the pin the moment the moment changes, not the moment the target
       arrives. Doing it after the geometry check meant that while the view was
       still scrolling to a target the chip kept showing the PREVIOUS step —
       its number, its text, its title — and a caller reading the DOM in the
       same tick saw an empty pin. Function notes were never evaluated at all:
       `(step.note || '')` stringified the arrow function, so the tour printed
       its own source where the explanation should be. */
    const noteText = typeof step.note === 'function' ? (step.note(AN) || '') : (step.note || '');
    /* La anotación es texto del agente pegado a la pantalla: se apaga con el
       movimiento Y con la preferencia del usuario. El halo queda igual. */
    const showNote = noteText && P.notes && !CALM;
    const sig = idx + '|' + shown().join(',') + '|' + steps.length + '|' + noteText.length;
    if(sig !== built.sig){
      built.sig = sig;
      const title = step.title || step.label || '';
      const tour = steps.length > 1;
      set(pin, '<div class="pin__box"><span data-lbl>' + esc(title) + '</span>' +
        (tour ? '<span class="pin__nav">' +
          '<button type="button" data-pin="prev" aria-label="Anterior"' + (idx === 0 ? ' disabled' : '') + '>‹</button>' +
          '<span class="pin__ix num">' + (idx + 1) + '/' + steps.length + '</span>' +
          '<button type="button" data-pin="next" aria-label="Siguiente"' + (idx >= steps.length - 1 ? ' disabled' : '') + '>›</button></span>' : '') +
        '<button class="pin__close" type="button" data-pin="close" aria-label="Terminar la guía">×</button></div>' +
        '<div class="pin__lead" data-leada></div><div class="pin__lead" data-leadb></div>' +
        '<div class="pin__note" data-note' + (showNote ? '' : ' hidden') + '><div class="pin__notehd"><span class="pin__no num">' + String(idx + 1).padStart(2, '0') + '</span>' +
        '<span class="pin__nott">' + esc(step.label || title) + '</span></div><div class="pin__notx">' + noteText + '</div></div>' +
        '<div class="pin__lead" data-leadn></div>');
      pin.dataset.on = 'true';
      bar.dataset.on = 'true';
    }
    const rs = uniq(shown().map(rectOf).filter(Boolean));
    if(!rs.length){
      /* Not a failure yet. Arriving at a target means scrolling to it, and the
         scroll is smooth: for a few hundred milliseconds the thing we are
         about to encircle is legitimately below the fold. Killing the spot the
         instant that happens is why the agent "did nothing" whenever you asked
         it about anything further down the page. Hold the guide, dim the halo,
         and only give up if the target never actually arrives. The chip stays
         lit: it is the only thing telling the user which step they are on. */
      if(++waited > 110){ API.stop(); return; }
      Halo.hide();
      return;
    }
    waited = 0;
    const multi = rs.length > 1;
    /* El halo recibe los rectángulos animados; el pin y la anotación usan los
       definitivos, así el texto no se mueve mientras el anillo viaja. */
    const drawn = animated(rs);
    anim.drawn = drawn;
    const u = uni(rs);
    Halo.show(drawn, multi, multi ? uni(drawn) : null);

    if(!pin.firstChild){ API.stop(); return; }

    const box = pin.querySelector('.pin__box');
    const bw = box.offsetWidth, bh = box.offsetHeight;
    const below = u.bottom + 30 + bh + 10 < window.innerHeight;
    const top = below ? u.bottom + 30 : Math.max(10, u.top - 30 - bh);
    const left = clamp(u.left, 12, Math.max(12, window.innerWidth - bw - 12));
    box.style.left = left + 'px'; box.style.top = top + 'px';
    const a = pin.querySelector('[data-leada]'), b = pin.querySelector('[data-leadb]');
    a.style.cssText = 'left:' + (left + 14) + 'px;top:' + Math.min(top, u.bottom) + 'px;width:1px;height:' + Math.max(2, Math.abs(top - u.bottom)) + 'px;';
    b.style.cssText = 'left:' + Math.min(left + 14, u.right - 16) + 'px;top:' + (below ? u.bottom : u.top) + 'px;width:16px;height:1px;';

    const note = pin.querySelector('[data-note]');
    if(showNote) placeNote(note, pin.querySelector('[data-leadn]'), multi ? u : rs[0]);
  }
  /* Del rectángulo anterior al nuevo, con la curva del resto del producto. */
  function animated(rs){
    const sig = shown().join(',') + '|' + rs.length;
    const now = performance.now();
    if(sig !== anim.sig){
      anim.sig = sig;
      anim.from = anim.to.length ? anim.to : rs;
      anim.at = now;
    }
    anim.to = rs;
    if(CALM) return rs;
    const t = Math.min(1, (now - anim.at) / TRANS);
    if(t >= 1 || !anim.from.length) return rs;
    const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    return rs.map((r, i) => {
      const f = anim.from[Math.min(i, anim.from.length - 1)];
      return {
        left: f.left + (r.left - f.left) * e,
        top: f.top + (r.top - f.top) * e,
        right: f.right + (r.right - f.right) * e,
        bottom: f.bottom + (r.bottom - f.bottom) * e
      };
    });
  }
  /** ¿El halo se está moviendo hacia su objetivo? */
  function moving(){ return live && performance.now() - anim.at < TRANS; }

  function loop(){ if(!live) return; paint(); raf = requestAnimationFrame(loop); }

  /* `targets` is one moment with one or many holes around it; `steps` is a
     sequence of moments. The distinction decides group halo vs. guided tour.
     `alt` is the honest fallback: a region that only exists once something is
     open has to point at the thing that opens it, never at empty space.

     Resolution asks "does this exist and have a box?", never "is it in the
     viewport?". Asking the viewport question here was the bug that made the
     agent refuse to point at anything below the fold: the scroll that brings
     a target into view has not happened yet at this point, so everything the
     user asked for was filtered out and the agent gave up. */
  function resolve(o){
    const onScreen = list => (list || []).filter(id => !!rectOf(id));
    const has = list => (list || []).filter(id => !!boxOf(id));
    /* Existe y hay una puerta que lo trae: es lo que permite señalar algo que
       está detrás de un cajón, de un diálogo o de otra vista. La caja llega
       cuando el halo abre la puerta, unos fotogramas después.

       Sólo con puerta. Una región que existe y no tiene forma de aparecer
       —un detalle que depende de tocar una fila— no se incluye: encender un
       halo que se apaga solo 1,8 s más tarde es la falla silenciosa que este
       producto no se permite. */
    const gated = list => (list || []).filter(id => {
      if(!elementOf(id)) return false;
      const entry = surfaceFind(id);
      return gatesFor(id).length > 0 && (!entry || entry.state !== 'conditional');
    });
    const step = (list, label, note) => list.length ? [{ targets: list, label: label || '', note: note || '' }] : null;
    if(o.steps){
      /* Un paso cuya vista todavía no se visitation no puede medirse: sus
         elementos están en display:none y no tienen caja. Filtrarlos por
         visibilidad dejaba el recorrido entero dentro de la primera pantalla,
         porque los pasos que iban a otra vista desaparecían antes de poder
         navegar hasta ella. Sólo se exige que existan. */
      return o.steps.filter(s => (s.targets || []).some(id => !!elementOf(id)))
                    .map(s => {
                      const t = has(s.targets), alt = has(s.alt);
                      const targets = t.length ? t : (alt.length ? alt
                        : (s.targets || []).filter(id => !!elementOf(id)));
                      return Object.assign({}, s, { targets: targets });
                    })
                    .filter(s => s.targets && s.targets.length);
    }
    /* Prefer what is already framed. Failing that, what exists and can be
       scrolled to. Only then the fallback, which is usually a control that
       lives under the sticky bar: encircling the bar beats encircling a
       sliver of it that the bar is covering. */
    return step(onScreen(o.targets), o.label, o.note)
        || step(onScreen(o.alt), o.label, o.note)
        || step(has(o.targets), o.label, o.note)
        || step(has(o.alt), o.label, o.note)
        || step(gated(o.targets), o.label, o.note)
        || step(gated(o.alt), o.label, o.note)
        || [];
  }

  /**
   * Llegar al paso, aunque el paso esté detrás de algo.
   *
   * El catálogo sabe en qué superficie vive cada región y qué hay que abrir
   * para verla. Se le pregunta a él y no a una lista escrita acá: una región
   * nueva, o un cajón nuevo, quedan alcanzables sin tocar el halo.
   */
  async function arrive(){
    const wanted = shown();
    /** @type {any[]} */
    const gates = [];
    for(const id of wanted){
      for(const gate of gatesFor(id)){
        if(!gates.some(known => known.surface === gate.surface && known.kind === gate.kind)) gates.push(gate);
      }
    }
    if(!gates.length) return;
    revealing = true;
    try {
      for(const id of wanted) await reveal(id);
    } finally { revealing = false; }
    API.sync();
  }

  const API = {
    reveal(sel){ ensureVisible(sel); },
    start(o){
      o = o || {};
      if(o.intake) openIntake();
      if(o.view && TX.view !== o.view) go(o.view, { silent: true });
      const st = resolve(o);
      if(!st.length) return false;
      steps = st.filter(s => s.targets && s.targets.length);
      if(!steps.length) return false;
      idx = clamp(o.from || 0, 0, steps.length - 1);
      built.sig = null; waited = 0;
      bar.dataset.label = o.bar || (steps.length > 1 ? steps.length + ' pasos' : (steps[0].label || ''));
      set($('#spotbar-txt'), bar.dataset.label);
      const t0 = steps[idx].targets[0];
      if(t0) ensureVisible(t0);
      litAt = performance.now();
      if(!live){ live = true; loop(); }
      paint();
      /* Y si el objetivo está detrás de algo —el cajón de la ingesta, los
         ajustes, otra vista—, se abre: el agente señala en cualquier pantalla
         sin pedirle a la persona que navegue primero. */
      void arrive();
      return true;
    },
    goStep(n){
      const i = clamp(n, 0, steps.length - 1);
      if(i === idx) return;
      idx = i; waited = 0; built.sig = null;
      /* El avance manual arranca la transición en el mismo gesto: si esperara
         al próximo fotograma, un clic en «Siguiente» se vería como un salto. */
      anim.sig = ''; anim.at = performance.now();
      const s = steps[idx];
      if(s.view && TX.view !== s.view) go(s.view, { silent: true });
      if(s.targets[0]) ensureVisible(s.targets[0]);
      paint();
      /* Cada paso puede vivir en otra pantalla o detrás de otro cajón. */
      void arrive();
    },
    next(){ API.goStep(idx + 1); },
    prev(){ API.goStep(idx - 1); },
    stop(){ live = false; cancelAnimationFrame(raf); built.sig = null; pin.dataset.on = 'false'; bar.dataset.on = 'false'; Halo.hide(); },
    /**
     * Espera a que el paso esté encuadrado y quieto.
     *
     * Es lo que deja contar el ritmo desde la lectura y no desde el pedido: el
     * reloj del recorrido automático arranca acá.
     */
    settle(){
      return new Promise(resolve => {
        const t0 = performance.now();
        const tick = () => {
          const framed = shown().some(id => !!rectOf(id));
          const done = !moving() && framed;
          if(done || performance.now() - t0 > 1800) resolve({ framed, moving: moving() });
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
    },
    sync(){ if(live) paint(); },
    /* is at least one thing the halo currently owns still on screen? */
    anyVisible(){ return shown().some(id => !!rectOf(id)); },
    hits(el){ return shown().some(id => { const t = elementOf(id); return t && (t === el || t.contains(el) || el.contains(t)); }); },
    get live(){ return live; },
    get steps(){ return steps; },
    get index(){ return idx; },
    /* Un halo que todavía está llegando a su destino no está apuntando al
       vacío. Sin esta marca, abrir el cajón o viajar de vista para llegar al
       objetivo apagaba el halo que se acababa de encender. */
    get revealing(){ return revealing; },
    /* Los rectángulos que el halo está dibujando ahora mismo, y si está en
       plena transición. Una prueba puede medir la animación sin mirar píxeles:
       a mitad del viaje, el borde está estrictamente entre el origen y el
       destino. */
    get rects(){ return (anim.drawn || anim.to).map(r => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom })); },
    get moving(){ return moving(); },
    get transitionMs(){ return TRANS; }
  };

  pin.addEventListener('click', e => {
    const b = e.target.closest('[data-pin]'); if(!b) return;
    if(b.dataset.pin === 'next') API.next();
    else if(b.dataset.pin === 'prev') API.prev();
    else API.stop();
  });
  bar.addEventListener('click', e => {
    if(e.target.closest('#spot-stop')) API.stop();
    if(e.target.closest('#spot-next')) API.goStep((idx + 1) % steps.length);
  });
  window.addEventListener('keydown', e => {
    if(!live) return;
    if(e.key === 'Escape'){ API.stop(); return; }
    if(steps.length < 2) return;
    if(e.key === 'ArrowRight'){ e.preventDefault(); API.next(); }
    if(e.key === 'ArrowLeft'){ e.preventDefault(); API.prev(); }
  });
  /* Clicking the pointed-at thing keeps the guide; clicking away ends it.
     El clic que ENCENDIÓ la guía no puede ser el que la apaga: sin esta
     guarda, tocar cualquier botón "señalar" dentro de la columna encendía el
     halo en el mismo gesto y lo apagaba en el mismo gesto. */
  let litAt = 0;
  $('#main').addEventListener('click', e => {
    if(!live) return;
    if(performance.now() - litAt < 120) return;
    if(!API.hits(e.target) && !e.target.closest('[data-od-id="reg-drill"]')) API.stop();
  }, true);
  window.addEventListener('resize', () => { API.sync(); redrawAll(); });
  $('#main').addEventListener('scroll', () => { if(live) API.sync(); }, { passive: true });
  return API;
})();
export { Spot };
