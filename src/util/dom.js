/* UTIL/DOM */
/* ================================================================
   0 · UTIL
   ================================================================ */
const $  = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const RM = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
/* The operating system's motion preference is a floor, not a switch: settings
   can raise it to "calm" but never below what the OS already asked for. A live
   binding, because every layer that animates reads it on each frame.
   The write goes through setMotion() instead of assigning the binding from the
   outside: mutating another module's import is fragile, and putting the floor
   rule here means it is stated once. */
function setMotion(mode){ CALM = RM || mode === 'calm'; }
let CALM = RM;

function oklch(L, C, H){
  const h = H * Math.PI / 180, a = C * Math.cos(h), b = C * Math.sin(h);
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const l = l_*l_*l_, m = m_*m_*m_, s = s_*s_*s_;
  const g = x => { x = x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(Math.max(x, 0), 1/2.4) - 0.055; return clamp(x, 0, 1); };
  return [ g(4.0767416621*l - 3.3077115913*m + 0.2309699292*s),
           g(-1.2684380046*l + 2.6097574011*m - 0.3413193965*s),
           g(-0.0041960863*l - 0.7034186147*m + 1.7076147010*s) ];
}
function cssTok(name){
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const m = v.match(/oklch\(\s*([\d.]+)%?\s+([\d.]+)\s+([\d.]+)/);
  return m ? oklch(+m[1]/100, +m[2], +m[3]) : [.5,.5,.5];
}
function cssNum(name, dflt){
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const n = parseFloat(v);
  return isFinite(n) ? n : dflt;
}
const T = {};
function readTokens(){
  T.bg = cssTok('--bg'); T.fg = cssTok('--fg'); T.muted = cssTok('--muted');
  T.border = cssTok('--border'); T.accent = cssTok('--accent');
  T.pos = cssTok('--pos'); T.neg = cssTok('--neg'); T.out = cssTok('--out'); T.surface = cssTok('--surface');
  /* The substrate carries its own slot so the veil is themed by the same
     contract as everything else instead of hardcoding a night sky. */
  T.veilDeep = cssTok('--veil-deep'); T.veilCool = cssTok('--veil-cool');
  T.veilWarm = cssTok('--veil-warm'); T.veilLift = cssTok('--veil-lift');
  T.veilMode = cssNum('--veil-mode', 0);
}
/* El cache se llena al cargar el módulo, no cuando alguien se acuerde de
   llamar a readTokens(). El velo pinta su primer fotograma durante la
   evaluación del módulo, y para entonces T ya tiene que tener el sustrato: sin
   esto, el primer draw() lee undefined y el arranque se cae entero. Los
   cambios de tema y de acento vuelven a llamar a esta misma función. */
readTokens();
const A = (c, a) => [c[0], c[1], c[2], a === undefined ? 1 : a];
function mulberry(seed){ return function(){ seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
export { $, $$, A, CALM, RM, T, clamp, cssNum, cssTok, lerp, mulberry, oklch, readTokens, setMotion };
