/* LOG
   ================================================================
   The instrument's voice when something goes wrong.

   WHY THIS EXISTS. Three of the four bugs that reached the installed
   app were invisible there and obvious here: a local decoder blocked
   by CSP, roots pointing at the wrong directory, and a window that
   reloaded itself 153 times. In a browser a console exists. In a
   `deno desktop` window there is nothing — no devtools wired to a
   terminal, no console anyone reads — so a thrown error renders an
   app that looks alive and is dead.

   So the page keeps its own log and the host drains it. Two rules
   make that honest:

     1. The log is never an inline <script>. CSP is `script-src
        'self'` with no 'unsafe-inline', so an inline script is
        blocked before it runs and the logger logs nothing — which is
        what the first version did, silently. This is a module.

     2. Nothing is swallowed to make a symptom go away. A context
        loss, a shader that fails to compile, a frame over budget and
        a tool that answers in the wrong voice are all recorded with
        the value that caused them.
   ================================================================ */

/* The ring is deliberately small. A diagnostic buffer that grows
   forever is a memory leak wearing a helpful hat; the failure this
   exists for happens in the first seconds after boot. */
const CAP = 400;
/** @type {{t:string, k:string, m:string}[]} */
const ring = [];

const T0 = (globalThis.performance && performance.now) ? performance.now() : Date.now();

function stamp(){
  return ((((globalThis.performance && performance.now) ? performance.now() : Date.now()) - T0) / 1000).toFixed(3);
}

function push(k, m){
  /* Frame-level veil telemetry is still written to the console, but the
     in-app ring keeps only its latest sample so it cannot evict the provider
     and agent events needed to explain a long request. */
  if(k==='veil'){
    const previous=ring.findIndex(entry=>entry.k==='veil');
    if(previous>=0)ring.splice(previous,1);
  }
  if(ring.length >= CAP){
    const lowValue=ring.findIndex(entry=>entry.k==='veil');
    ring.splice(lowValue>=0?lowValue:0,1);
  }
  ring.push({ t: stamp(), k, m: String(m).slice(0, 1400) });
}

/* One line per record, because the host prints to a terminal that
   nobody is reading in real time and a wall of JSON is harder to
   scan than a grep. */
function render(e){
  const where = e.m.includes('\n') ? ' ' + JSON.stringify(e.m) : ' ' + e.m;
  return '[av ' + e.t + ' ' + e.k + ']' + where;
}

/** @param {string} k @param {string} m */
function log(k, m){
  push(k, m);
  /* The console is kept because the browser is the place where the
     log is most readable, and because a developer opening devtools
     on the dev server should not see an app that has gone quiet. */
  try { console.log('[av ' + stamp() + ' ' + k + ']', m); } catch { /* no console */ }
}

/* ------------------------------------------------------- errors ---
   Installed by the module itself, so an exception thrown while the
   module graph is still loading is caught. A listener attached at
   the end of boot is attached too late to hear about boot. */
addEventListener('error', function(ev){
  const target = /** @type {any} */ (ev.target);
  if(target && target !== window && target.src){
    push('res-fail', target.src + (target.href ? '' : ''));
    return;
  }
  push('error', (ev.message || 'error') + ' @ ' + (ev.filename || '?') + ':' + ev.lineno + ':' + ev.colno);
}, true);

addEventListener('unhandledrejection', function(ev){
  const r = /** @type {any} */ (ev.reason);
  push('rejection', (r && (r.stack || r.message)) || String(r));
});

/* --------------------------------------------------------- GL ---
   What the engine actually is. Every GL bug that reached this file
   came from assuming an engine: `drawArraysInstanced` existing,
   derivatives being available in a fragment shader, a context
   surviving a resize. Those are facts about the machine, so they
   are measured and logged rather than assumed. */
function glReport(){
  const out = { ua: navigator.userAgent, webgl2: false, webgl1: false, renderer: null, vendor: null,
    instanced: false, maxTex: 0, maxVaryings: 0, derivatives: false, float: false, loseContext: false,
    antialias: false, dpr: devicePixelRatio || 1, cores: (navigator.hardwareConcurrency || 0) };
  let g = null;
  try { g = document.createElement('canvas').getContext('webgl2'); } catch { g = null; }
  if(g){
    out.webgl2 = true;
    const dbg = g.getExtension('WEBGL_debug_renderer_info');
    out.renderer = String(dbg ? g.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER));
    out.vendor = String(dbg ? g.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : g.getParameter(g.VENDOR));
    out.maxTex = Number(g.getParameter(g.MAX_TEXTURE_SIZE));
    out.maxVaryings = Number(g.getParameter(g.MAX_VARYING_VECTORS));
    out.instanced = typeof g.drawArraysInstanced === 'function';
    out.derivatives = true; /* core in GLSL ES 3.00 */
    out.float = !!g.getExtension('EXT_color_buffer_float');
    out.loseContext = !!g.getExtension('WEBGL_lose_context');
  } else {
    try { out.webgl1 = !!document.createElement('canvas').getContext('webgl'); } catch { out.webgl1 = false; }
  }
  return out;
}

function logGL(){
  const r = glReport();
  if(!r.webgl2){
    log('gl', 'NO WEBGL2' + (r.webgl1 ? ' (webgl1 only)' : ' at all') +
      ' · the instrument draws with instanced SDF batchers, so it cannot run on this engine');
  } else {
    log('gl', 'webgl2 ok · ' + r.renderer + ' · vendor=' + r.vendor +
      ' · instanced=' + r.instanced + ' · maxTex=' + r.maxTex +
      ' · varyings=' + r.maxVaryings + ' · float=' + r.float +
      ' · dpr=' + r.dpr + ' · cores=' + r.cores);
  }
  /* Every canvas in the document, before anything is drawn on it: a
     zero-sized canvas is the single most common cause of "the chart
     is empty" and it is invisible without this line. */
  const zero = [];
  document.querySelectorAll('canvas').forEach(function(c){
    if(!c.width || !c.height) zero.push(c.id || '(anon)');
  });
  if(zero.length) log('gl', 'zero-sized canvases at boot: ' + zero.join(', '));
}

/* --------------------------------------------------------- API ---
   Drained by the host over `executeJs`. Returns and clears, so a
   page that never crashes still drains and a page that crashes hard
   loses nothing that was already recorded. */
function drain(){
  const out = ring.splice(0, ring.length);
  return out;
}

function dump(){
  return ring.slice();
}

/* -------------------------------------------------------- report ---
   A periodic snapshot of the instrument's state, printed once after
   boot settles. This is the line that answers "is it actually working"
   without a screenshot: a window can be visually plausible while the
   extract never arrived, so the numbers that decide it are read here
   rather than inferred from pixels. */
function report(){
  const AV = /** @type {any} */ (globalThis).AV || {};
  const TX = AV.TX || {};
  const canvases = [];
  document.querySelectorAll('canvas').forEach(function(c){
    const r = c.getBoundingClientRect();
    /* `offsetParent` is null for a `position:fixed` element, and the veil is
       fixed and fullscreen — reading it as "hidden" reports the one canvas
       that is certainly on screen as absent. A computed box is the fact. */
    const shown = getComputedStyle(c).display !== 'none' && r.width > 0 && r.height > 0;    canvases.push(c.id + ':' + c.width + 'x' + c.height + '@' + Math.round(r.width) + 'x' + Math.round(r.height) +
      (shown ? '' : ' off'));
  });
  const view = [...document.querySelectorAll('[data-od-view], .view')]
    .filter(function(v){ return /** @type {any} */ (v).offsetParent !== null; })
    .map(function(v){ return v.id || v.getAttribute('data-od-view'); });
  return {
    at: stamp(),
    view: view.join(',') || '?',
    txns: TX.txns ? TX.txns.length : 'no TX',
    loaded: !!TX.loaded, demo: !!TX.demo, source: TX.source || '-',
    regions: document.querySelectorAll('[data-od-id]').length,
    canvases,
    halo: AV.Halo ? (AV.Halo.active() ? true : false) : 'n/a',
    agentTurns: (() => {
      try { return JSON.parse(localStorage.getItem('av.agent.thread') || '[]').length; } catch { return '?'; }
    })(),
  };
}

export { drain, dump, glReport, log, logGL, render, report, stamp };
