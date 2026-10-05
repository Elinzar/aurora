import { $ } from '../util/dom.js';
import { log } from '../util/log.js';
import { get as readStore, put as writeStore } from '../util/store.js';
/* APP/CONSOLE — the agent's geometry
 * ================================================================
 * A column with a fixed width is a decision the user cannot argue
 * with, and this panel is the one surface whose size depends on the
 * person using it: a two-word answer wants 320px, a ledger question
 * with a file name in it wants 600. So the panel is theirs to size,
 * and to lift off the grid entirely.
 *
 * Two states, one record:
 *
 *   DOCKED  the third grid column, width dragged on its left edge.
 *   FLOAT   a window: dragged by its head, resized from its TOP-LEFT
 *           corner with the bottom-right corner pinned.
 *
 * And a third condition, which is not a state of the window but a
 * state of the room: MIN. The agent can fold itself into a pill in
 * the top bar, say in the pill what it is doing, and be dragged back
 * down. The rect it had is untouched while it is away — not "the
 * default size", the size it had, docked or floating exactly as it
 * was — so deploying it restores what the person was looking at
 * rather than something reasonable.
 *
 * Why the top-left corner and not the left edge: stretching from the
 * left edge moves the RIGHT edge with it, so the panel walks off the
 * screen while you are trying to make it bigger. Anchoring the
 * opposite corner is the only version of "stretch it" that does not
 * also move the window.
 *
 * Every gesture has a keyboard equivalent, because a resize handle
 * that only answers to a pointer is a resize handle half the product
 * cannot use. The grips are `role="separator"` with a live
 * aria-valuenow; the head is focusable while floating and the arrow
 * keys move it.
 *
 * This is layout, not personal data, so it lives in `localStorage`
 * under its own key rather than in the sealed vault — "borrar todos
 * los datos" must not take the window arrangement with it.
 * ================================================================ */

const KEY = 'av.console';

/** Below this the panel is a drawer, not a column: resizing is meaningless. */
const OVERLAY = '(max-width: 980px)';
const MIN_W = 320;
const MAX_W_FRAC = 0.62;
const MIN_H = 300;
const STEP = 16;
/** How far the pill must be dragged down before the agent comes back. */
const DEPLOY_D = 44;
/** Below this the gesture was a tap, not a pull. */
const TAP_D = 6;

/**
 * `null` means "never placed", which is not the same as zero.
 *
 * The first version clamped an unset coordinate and got 0, then asked
 * "has the user positioned this?" by comparing against 0 — so a float
 * opened in the top-left corner, on top of the rail, and could not be
 * dragged any further left. The question deserves its own answer.
 *
 * @type {{w:number, float:boolean, x:(number|null), y:(number|null), h:(number|null), min:boolean}}
 */
let G = { w: 380, float: false, x: null, y: null, h: null, min: false };

/**
 * What the pill says while the agent is away.
 *
 * A folded agent with no label is a notification you have to open to
 * read, which is the opposite of what folding it is for. So the pill
 * carries the current step in words, and a spinner that only turns
 * while there is genuinely work — a folded, idle agent must look idle,
 * or the spin becomes wallpaper.
 */
let busyLabel = '';

/**
 * Whose line is on the pill.
 *
 * A turn and a sequence both write here, and a turn ends by clearing the
 * label — which would wipe the step a sequence is halfway through. So the
 * writer says who it is, and an empty label from anyone but the current
 * owner is dropped. Without this, the first explanation that autoplays
 * loses its own caption the moment the model stops talking.
 *
 * @type {(string|null)}
 */
let busyOwner = null;

/**
 * Set the pill's line of text. `''` means idle.
 *
 * @param {string} label
 * @param {string} [owner] who is speaking; an idle signal from anyone else is ignored
 * @returns {boolean} whether the pill changed
 */
function busy(label, owner){
  const o = owner || null;
  if(!label && busyOwner && busyOwner !== o) return false;
  busyOwner = o;
  busyLabel = label ? String(label) : '';
  paintPill();
  return true;
}

const overlay = () => !!(window.matchMedia && window.matchMedia(OVERLAY).matches);
/** @param {any} v @param {any} d */
const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
/** @param {number} v @param {number} lo @param {number} hi */
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));
/** @param {any} n */
const r0 = (n) => Math.round(Number(n) || 0);

/** The widest this panel may be on this screen. */
function maxW(){
  return Math.max(MIN_W, Math.round(window.innerWidth * MAX_W_FRAC));
}

/**
 * Where the panel IS, in viewport pixels, whether it is docked or
 * floating. Two arithmetic answers rather than a measurement, because
 * the folded panel is already `position: fixed` with a stored rect —
 * measuring it would read the stored rect back and confirm itself.
 *
 * Docked it is the last column, so its right edge is the window's
 * right edge; floating it is exactly the rect that was placed.
 */
function rect(){
  if(G.float) return { x: r0(G.x), y: r0(G.y), w: r0(G.w), h: r0(G.h) };
  return { x: Math.max(0, window.innerWidth - r0(G.w)), y: 0, w: r0(G.w), h: window.innerHeight };
}

/**
 * Geometry that fits the window it is in.
 *
 * A saved float that was sized on a 2560px desktop is not a float on a
 * 1280 laptop — it hangs off both edges with its send button out of
 * reach. So every restore runs through here rather than trusting the
 * record, and the same clamp runs on resize while the window is being
 * dragged around by the user.
 *
 * The panel is at most 62% of the screen, so it can always sit fully
 * inside it — and a floating window you cannot see all of is worse than
 * one you cannot resize. The earlier clamp only pinned the LEFT edge,
 * which let a 380px window hang 240px off the right.
 */
function fit(){
  const vw = window.innerWidth, vh = window.innerHeight;
  const max = maxW();
  G.w = clamp(num(G.w, 380), Math.min(MIN_W, max), max);
  /* Height before position, because the position is bounded by the height:
     clamp them the other way round and a window whose top is already low
     keeps a full-height panel underneath it, off the bottom of the screen.
     Clamping them separately is exactly how a restored 3000px float ended
     up with 752px of panel below the fold. */
  G.h = G.h === null
    /* A window with no room to move in feels stuck: on a 720px screen a
       640px panel leaves 56px below it, so the drag people try first —
       nudge it down — is refused by the clamp. The default leaves a hand's
       width of slack instead. */
    ? clamp(vh - 144, Math.min(MIN_H, vh - 48), Math.max(MIN_H, vh - 48))
    : clamp(G.h, Math.min(MIN_H, vh - 48), Math.max(MIN_H, vh - 48));
  G.y = clamp(G.y === null ? 72 : G.y, 0, Math.max(0, vh - 24 - G.h));
  /* Never placed: the right edge, inset, below the top bar — so detaching
     is something you can see happen. */
  G.x = G.x === null
    ? Math.max(24, vw - G.w - 48)
    : clamp(G.x, 24, Math.max(24, vw - G.w - 24));
  return G;
}

/**
 * Paint the geometry. The only place that writes these values.
 *
 * Every call ends in one coalesced `av:geom` on the next frame, because
 * `--console` is the width the whole instrument is laid out against:
 * a dragged edge that resizes the column but never redraws the charts
 * leaves the donut in a wider panel than the one it is drawn for — it
 * squashes instead of growing, and nothing else in the app moves.
 *
 * @param {boolean} [geom] false when only the labels changed
 */
function paint(geom){
  const root = document.documentElement;
  root.style.setProperty('--console', r0(G.w) + 'px');
  const r = rect();
  /* A detached window no longer owns a grid column, but it still covers
     part of the reading surface. Give the view the larger clear lane and
     keep the decision in CSS geometry so every dashboard view reflows as
     the window moves. The middle case uses the roomier side as its lane. */
  const main = $('#main');
  if(G.float && !G.min && !overlay() && main){
    const mainLeft = main.getBoundingClientRect().left;
    const gap = 32;
    const leftRoom = Math.max(0, r.x - mainLeft);
    const rightRoom = Math.max(0, window.innerWidth - (r.x + r.w));
    if(leftRoom > rightRoom){
      root.style.setProperty('--console-safe-left', '0px');
      root.style.setProperty('--console-safe-right', Math.ceil(window.innerWidth - r.x + gap) + 'px');
    } else {
      root.style.setProperty('--console-safe-left', Math.ceil(r.x + r.w + gap - mainLeft) + 'px');
      root.style.setProperty('--console-safe-right', '0px');
    }
  } else {
    root.style.setProperty('--console-safe-left', '0px');
    root.style.setProperty('--console-safe-right', '0px');
  }
  if(G.float || G.min){
    root.style.setProperty('--cf-x', r.x + 'px');
    root.style.setProperty('--cf-y', r.y + 'px');
    root.style.setProperty('--cf-w', r.w + 'px');
    root.style.setProperty('--cf-h', r.h + 'px');
  }
  const con = $('#console');
  if(con){
    con.dataset.float = G.float ? 'on' : 'off';
    /* `min` is separate from `float` on purpose: a docked panel folds to
       the pill too, and a folded panel keeps the format it had. */
    con.dataset.min = G.min ? 'on' : 'off';
  }
  const shell = $('#shell');
  if(shell){
    shell.dataset.float = G.float ? 'on' : 'off';
    shell.dataset.min = G.min ? 'on' : 'off';
  }
  paintPill();
  const btn = $('#btn-float-console');
  if(btn){
    const on = G.float;
    btn.setAttribute('aria-pressed', String(on));
    btn.title = on ? 'Acoplar el agente a la ventana' : 'Sacar el agente de la ventana';
    btn.setAttribute('aria-label', btn.title);
  }
  const grip = $('#console-grip');
  if(grip){
    grip.setAttribute('aria-valuenow', String(r0(G.w)));
    grip.setAttribute('aria-valuemin', String(MIN_W));
    grip.setAttribute('aria-valuemax', String(maxW()));
    grip.setAttribute('aria-valuetext', r0(G.w) + ' píxeles de ancho');
  }
  /* The corner is the only handle a floating window has, so its value is
     the pair. A separator that says "640" for a window that is also 480
     wide is describing half of itself. */
  const tl = $('#console-grip-tl');
  if(tl){
    tl.setAttribute('aria-valuenow', String(r0(G.w)));
    tl.setAttribute('aria-valuemin', String(MIN_W));
    tl.setAttribute('aria-valuemax', String(maxW()));
    tl.setAttribute('aria-valuetext', r0(G.w) + ' de ancho por ' + r0(G.h) + ' de alto');
  }
  const minBtn = $('#btn-min-console');
  if(minBtn){
    minBtn.setAttribute('aria-pressed', String(G.min));
    minBtn.title = G.min ? 'Bajar el agente a la barra superior' : 'Achicar el agente en la barra superior';
    minBtn.setAttribute('aria-label', minBtn.title);
  }
  const head = $('.console__head');
  if(head){
    /* The head is the drag handle, so it becomes a keyboard target with
       it — a floating window you can only move with a mouse is half a
       window. */
    if(G.float && !G.min && !head.hasAttribute('tabindex')) head.setAttribute('tabindex', '0');
    head.setAttribute('aria-label', G.float ? 'Agente · ventana flotante, flechas para mover' : 'Agente');
  }
  if(geom !== false) announce();
}

/** One `av:geom` per frame however many times the geometry changed. */
let announced = 0;
function announce(){
  if(announced) return;
  announced = requestAnimationFrame(() => {
    announced = 0;
    document.dispatchEvent(new CustomEvent('av:geom'));
  });
}

/* ---------------------------------------------------------------
   The pump · the instrument has to be re-laid-out on every frame of
   a motion it did not start
   ---------------------------------------------------------------
   `av:geom` is coalesced to one per frame, which is enough when the
   person is dragging the edge — `paint()` runs per pointer move and
   the charts are told each frame. The column transition is not that:
   nothing in this file is running during it, so a single event at its
   start redraws every chart for the width the column HAD, and the
   column then keeps growing under them. That is the donut measured in
   18.27 — stretched by a column one third wider than the one it was
   drawn for — arriving one motion later, in a gesture nobody made.
   So the transition itself pumps, and the pump stops when it ends. */
let pumping = 0;
function pumpGeom(){
  if(pumping) return;
  const step = () => {
    document.dispatchEvent(new CustomEvent('av:geom'));
    pumping = requestAnimationFrame(step);
  };
  pumping = requestAnimationFrame(step);
}
function stopGeomPump(){
  if(!pumping) return;
  cancelAnimationFrame(pumping);
  pumping = 0;
}

/* ---------------------------------------------------------------
   The pill · the agent folded into the top bar
   --------------------------------------------------------------- */
function paintPill(){
  const pill = $('#console-dock');
  if(!pill) return;
  pill.hidden = !G.min;
  pill.dataset.busy = busyLabel ? 'true' : 'false';
  const lbl = $('#console-dock-lbl');
  if(lbl) lbl.textContent = busyLabel || 'Agente';
  pill.setAttribute('aria-label', G.min
    ? (busyLabel ? 'El agente está trabajando: ' + busyLabel + '. Bajá para abrirlo.' : 'El agente está en la barra superior. Bajá para abrirlo.')
    : '');
  pill.setAttribute('aria-expanded', String(!G.min));
}

/**
 * Fold, or unfold with the animation that says it is unfolding.
 *
 * The rect is never rewritten while the agent is away — that is the
 * whole point. A float that was 620×540 in the bottom right comes back
 * 620×540 in the bottom right, docked or floating exactly as it was,
 * because `min` is the only thing that changed.
 *
 * Both directions are animated, and neither was. Folding had no
 * transition at all — the clipped resting state was simply the state
 * the panel snapped to, one frame after the click, so the agent
 * disappeared rather than went away — and deploying ran an animation
 * whose selector required `data-min="on"`, an attribute this function
 * clears in the same tick. Measured: `animation-name` stayed `none`
 * for the whole 385ms of the deploy.
 *
 * @param {boolean} on
 * @param {{label?: string, silent?: boolean, owner?: string}} [o]
 * @returns {boolean} whether it is folded now
 */
function setMin(on, o){
  o = o || {};
  const next = !!on;
  if(next === G.min) return G.min;
  if(next) fit();
  G.min = next;
  // Folding is a geometry change; only an explicit label changes work state.
  if(Object.hasOwn(o, 'label')) busy(o.label || '', o.owner);
  /* Unfolding from the bar, rather than appearing where it sat: the
     person pulled it down, so it comes down. Folding is the same move
     played backwards — the panel retracts up into the edge it left. */
  const con = $('#console');
  if(con && !o.silent){
    const attr = next ? 'fold' : 'deploy';
    con.dataset[attr] = 'run';
    const done = () => {
      if(con.dataset[attr] !== 'run') return;
      delete con.dataset[attr];
      con.removeEventListener('animationend', done);
      paint();
    };
    con.addEventListener('animationend', done);
    /* Without an animation to end — reduced motion, a hidden tab — the
       attribute would stay and every later frame would replay it. */
    setTimeout(() => { if(con.dataset[attr] === 'run') done(); }, 420);
  }
  fit(); paint(); save();
  log('console', next ? 'plegado a la barra' : 'desplegado' + (G.float ? ' flotante ' + r0(G.w) + '×' + r0(G.h) : ' acoplado ' + r0(G.w)));
  return G.min;
}

/** Persist at the end of a gesture, never per frame. */
function save(){
  writeStore(KEY, G);
}

function load(){
  const raw = readStore(KEY, null);
  if(raw && typeof raw === 'object') G = Object.assign(G, {
    w: num(raw.w, G.w), h: num(raw.h, G.h),
    x: typeof raw.x === 'number' ? raw.x : null,
    y: typeof raw.y === 'number' ? raw.y : null,
    float: raw.float === true,
    min: raw.min === true
  });
  /* A float saved on a wide screen is meaningless on a narrow one, where
     the panel is already a drawer covering the right edge. Folding still
     works there: the pill is the only door to it. */
  if(overlay()) G.float = false;
  fit();
  paint();
}

/* ---------------------------------------------------------------
   One gesture, three edges
   --------------------------------------------------------------- */
/** @type {{edge:string, x:number, y:number, w:(number|null), h:(number|null), ox:number, oy:number}|null} */
let drag = null;

/**
 * @param {PointerEvent} e
 * @param {string} edge `w` left edge · `tl` top-left corner · `move` head · `drop` pill
 */
function begin(e, edge){
  const grip = /** @type {any} */ (e.currentTarget);
  /* The window's own origin at the start of the gesture, not the
     pointer's: pinning a corner is arithmetic on the rect. Deriving it
     from the pointer means a window that was never placed cannot be
     pinned to, and it jumps. */
  drag = { edge, x: e.clientX, y: e.clientY, w: G.w, h: G.h,
    ox: r0(G.x), oy: r0(G.y) };
  if(grip.setPointerCapture) grip.setPointerCapture(e.pointerId);
  document.body.dataset.resizing = edge === 'move' ? 'move' : (edge === 'drop' ? 'drop' : 'edge');
  e.preventDefault();
}

/** @param {PointerEvent} e */
function move(e){
  if(!drag) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if(drag.edge === 'w'){
    G.w = Math.min(Math.max(MIN_W, drag.w - dx), maxW());
  } else if(drag.edge === 'move'){
    /* The same clamp the restore uses, applied during the drag: a window
       that can be pushed off the screen is a window that can be lost. */
    G.x = Math.min(Math.max(G.x + dx, 24), Math.max(24, window.innerWidth - G.w - 24));
    G.y = Math.min(Math.max(G.y + dy, 0), Math.max(0, window.innerHeight - 96));
    /* The reference has to move with the pointer or the window drifts:
       without this, every frame adds the same delta again. */
    drag.x = e.clientX; drag.y = e.clientY;
  } else if(drag.edge === 'tl'){
    /* The top-left corner, and the bottom-right corner does not move.
       Dragging the left edge outward moved the RIGHT edge with it, which
       is how a window ends up half off the screen while you are only
       trying to make it bigger. Anchoring the opposite corner is the
       only version of "stretch it" that does not also move the window.
       Growing means dragging AWAY from the anchor — up and to the left —
       because the corner is the handle and the far corner is the pivot. */
    const right = drag.ox + drag.w, bottom = drag.oy + drag.h;
    const nx = clamp(drag.ox + dx, 24, right - MIN_W);
    const ny = clamp(drag.oy + dy, 0, Math.max(0, bottom - MIN_H));
    /* Integer rects, so "pinned" means pinned: the painted corner is the
       rounded arithmetic corner, not a rounded sum of two rounded halves,
       which drifts a pixel and a half per gesture. */
    const ix = Math.round(nx), iy = Math.round(ny);
    G.x = ix; G.y = iy;
    G.w = right - ix;
    G.h = Math.max(MIN_H, bottom - iy);
  } else if(drag.edge === 'drop'){
    /* The pill dragged down: the panel comes down out of the bar at its
       own rect, and the threshold decides whether it stays or comes
       back. */
    const d = clamp(dy, 0, rect().h || 300);
    const con = $('#console');
    if(con) con.dataset.deploy = 'probe';
    const root = document.documentElement;
    root.style.setProperty('--dock-y', r0(d) + 'px');
    const pill = /** @type {any} */ (e.currentTarget);
    if(pill) pill.style.transform = 'translateY(' + r0(d * 0.22) + 'px)';
    return;
  }
  paint();
}

function end(){
  if(!drag) return;
  const edge = drag.edge;
  drag = null;
  delete document.body.dataset.resizing;
  if(edge === 'drop'){
    /* How far it was actually pulled, read from the value the gesture
       wrote rather than from the last pointer event, which on a touch
       screen arrives after the finger is already up. */
    const d = Number.parseFloat(document.documentElement.style.getPropertyValue('--dock-y')) || 0;
    clearDrop();
    /* Three gestures, three meanings: a tap opens it (it is a button), a
       real pull deploys it, and a pull too short to mean either puts it
       back. Treating every short pull as "open" is how a window opens
       itself while you are only trying to feel how far it goes. */
    if(d >= DEPLOY_D || d < TAP_D) setMin(false);
    else { paint(); save(); }
    return;
  }
  fit(); paint(); save();
}

/** Put away everything the deploy gesture left behind. */
function clearDrop(){
  const root = document.documentElement;
  root.style.removeProperty('--dock-y');
  const con = $('#console');
  if(con) con.dataset.deploy = 'off';
  const pill = $('#console-dock');
  if(pill) pill.style.transform = '';
}

/**
 * Keyboard sizing, because a handle that only answers to a pointer is a
 * handle half the product cannot use. Arrows step; Home and End go to
 * the limits; on the floating head the same arrows move the window
 * instead.
 *
 * @param {KeyboardEvent} e
 * @param {string} edge
 */
function key(e, edge){
  const horizontal = e.key === 'ArrowLeft' || e.key === 'ArrowRight';
  const vertical = e.key === 'ArrowUp' || e.key === 'ArrowDown';
  if(!horizontal && !vertical && e.key !== 'Home' && e.key !== 'End') return;
  const sign = (e.key === 'ArrowRight' || e.key === 'ArrowDown') ? 1 : -1;
  const big = e.shiftKey ? STEP * 4 : STEP;

  if(edge === 'move'){
    if(e.key === 'Home'){ G.x = 24; G.y = 24; }
    else if(e.key === 'End'){ fit(); G.x = Math.max(24, window.innerWidth - G.w - 24); G.y = 24; }
    else {
      if(horizontal) G.x += sign * big;
      if(vertical) G.y += sign * big;
    }
  } else if(edge === 'tl'){
    /* The same pinning the pointer does: the corner grows the window
       away from itself, and the bottom-right stays exactly where it
       was. Left/right is width, up/down is height, and up is up.
       Integer rects, for the same reason as the pointer path: two
       rounded halves of a sum do not make the sum. */
    const right = r0(G.x) + r0(G.w), bottom = r0(G.y) + r0(G.h);
    const maxX = right - MIN_W, maxY = Math.max(0, bottom - MIN_H);
    let nx = r0(G.x), ny = r0(G.y);
    if(e.key === 'Home'){ nx = MIN_W; ny = 0; }
    else if(e.key === 'End'){ nx = 24; ny = maxY; }
    else {
      if(horizontal) nx = clamp(nx - sign * big, 24, maxX);
      if(vertical) ny = clamp(ny - sign * big, 0, maxY);
    }
    const ix = Math.round(nx), iy = Math.round(ny);
    G.x = ix; G.y = iy;
    G.w = right - ix;
    G.h = Math.max(MIN_H, bottom - iy);
  } else {
    if(e.key === 'Home') G.w = MIN_W;
    else if(e.key === 'End') G.w = maxW();
    else G.w -= sign * big;
  }
  e.preventDefault();
  fit(); paint(); save();
}

function toggleFloat(){
  if(overlay()){
    /* Nothing to float: at this width the panel already floats over the
       content. Say so instead of doing something that looks broken. */
    log('console', 'no se puede desacoplar en este ancho');
    return false;
  }
  G.float = !G.float;
  fit(); paint(); save();
  log('console', G.float ? 'flotante ' + r0(G.w) + '×' + r0(G.h) : 'acoplado ' + r0(G.w));
  return G.float;
}

function wire(){
  const bind = (/** @type {string} */ sel, /** @type {string} */ edge) => {
    const el = $(sel);
    if(!el) return;
    el.addEventListener('pointerdown', e => begin(e, edge));
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('keydown', e => key(e, edge));
  };
  bind('#console-grip', 'w');
  bind('#console-grip-tl', 'tl');

  const head = $('.console__head');
  if(head){
    head.addEventListener('pointerdown', e => {
      /* Only from the head itself: the buttons inside it keep working. */
      if(!G.float || G.min || e.target.closest('button')) return;
      begin(e, 'move');
    });
    head.addEventListener('pointermove', move);
    head.addEventListener('pointerup', end);
    head.addEventListener('pointercancel', end);
    head.addEventListener('keydown', e => key(e, 'move'));
  }

  /* The pill is a button and a drag handle at once: pull it down far
     enough and the panel comes down with the pull; tap it and it opens.
     A `click` handler would fight the drag, so the gesture decides and
     the click only covers the keyboard. */
  const pill = $('#console-dock');
  if(pill){
    pill.addEventListener('pointerdown', e => {
      if(G.min) begin(e, 'drop');
    });
    pill.addEventListener('pointermove', move);
    pill.addEventListener('pointerup', end);
    pill.addEventListener('pointercancel', end);
    pill.addEventListener('click', e => {
      if(e.detail === 0) setMin(false); /* keyboard activation has no pointer */
    });
  }

  const fbtn = $('#btn-float-console');
  if(fbtn) fbtn.addEventListener('click', () => toggleFloat());
  const mbtn = $('#btn-min-console');
  if(mbtn) mbtn.addEventListener('click', () => setMin(!G.min));

  /* The column motion is the one gesture this file does not drive, so it
     has to drive the instrument itself. Armed after the first layout: a
     panel that was already folded when the app opened would otherwise
     animate the column closed on the way in, which is the jump cut this
     is here to remove, in the other direction. */
  const shell = $('#shell');
  if(shell){
    shell.addEventListener('transitionrun', e => {
      if(e.propertyName === 'grid-template-columns') pumpGeom();
    });
    shell.addEventListener('transitionend', e => {
      if(e.propertyName === 'grid-template-columns') stopGeomPump();
    });
    shell.addEventListener('transitioncancel', stopGeomPump);
    requestAnimationFrame(() => { shell.dataset.geom = 'on'; });
  }

  window.addEventListener('resize', () => { fit(); paint(); });
}

export { G, busy, clearDrop, fit, load, paint, rect, save, setMin, toggleFloat, wire };
