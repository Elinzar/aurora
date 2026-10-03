import { log } from '../util/log.js';

/* GL/CORE */
/* ================================================================
   1 · GL CORE
   ================================================================ */
const VS_QUAD = `#version 300 es
void main(){ vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;

function sh(gl, type, src){
  const s = gl.createShader(type);
  gl.shaderSource(s, src); gl.compileShader(s);
  if(!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) + '\n' + src);
  return s;
}
function mkProg(gl, vs, fs, attrs){
  const p = gl.createProgram();
  gl.attachShader(p, sh(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, sh(gl, gl.FRAGMENT_SHADER, fs));
  /* Fijar las posiciones de los atributos ANTES de enlazar no es opcional.
     El driver las reparte como quiere, y si aA y aQ caen en la misma ranura,
     el puntero del quad queda pisado por el de la instancia: los segmentos
     dejan de rasterizar sin ningún error visible. Los rectángulos sobrevivían
     sólo porque su shader tiene menos atributos y el driver los repartió bien. */
  if(attrs) attrs.forEach((name, i) => gl.bindAttribLocation(p, i, name));
  gl.linkProgram(p);
  if(!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const o = { p:p, u:{}, a:{} };
  o.loc = n => (n in o.u) ? o.u[n] : (o.u[n] = gl.getUniformLocation(p, n));
  o.attr = n => (n in o.a) ? o.a[n] : (o.a[n] = gl.getAttribLocation(p, n));
  return o;
}
const DPR = () => Math.min(window.devicePixelRatio || 1, 2);
function fitCanvas(cv){
  const d = DPR();
  const r = cv.getBoundingClientRect();
  const w = Math.max(1, Math.round(r.width * d)), h = Math.max(1, Math.round(r.height * d));
  if(cv.width !== w || cv.height !== h){ cv.width = w; cv.height = h; }
  return { w:r.width, h:r.height, d };
}

/* ------------------------------------------------------- context ---
   A lost context is the failure that looks like a styling bug: the
   canvas stops updating, the DOM around it is perfect, and nothing
   throws. Without `preventDefault()` the browser will not restore
   it, so the instrument stays blank until the window is closed.

   The veil is a continuous loop over a fullscreen fragment shader —
   expensive under a software renderer — which makes it the first
   thing to lose its context when the machine is loaded. That is why
   it happened here and never in Chromium. */
function watchContext(cv, gl, label){
  /* The flag is a claim the test can check. A canvas whose listeners were
     never attached looks identical to one whose are, from the outside. */
  /** @type {any} */ (cv).__watched = true;
  cv.addEventListener('webglcontextlost', function(ev){
    /* preventDefault is what allows a restore at all. Omitting it makes
       the loss permanent, and the product's fix would be to restart it. */
    ev.preventDefault();
    log('gl-lost', label + ' lost · ' + cv.id + ' · ' + (cv.width + 'x' + cv.height) +
      ' · renderer=' + safeRenderer(gl));
  }, false);
  cv.addEventListener('webglcontextrestored', function(ev){
    log('gl-restored', label + ' restored · ' + cv.id);
    /* Program objects die with the context, so every shader has to be
       rebuilt. `onRestore` is where the app registers that. */
    restoreAll();
    ev.preventDefault();
  }, false);
  return gl;
}

let rebuild = function(){};
/** Register how to bring every context back after a loss. */
function onRestore(fn){ rebuild = fn; }
function restoreAll(){ try { rebuild(); } catch(e){ log('gl', 'restore failed: ' + (e && e.message)); } }

function safeRenderer(gl){
  try {
    const d = gl.getExtension('WEBGL_debug_renderer_info');
    return String(d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)).slice(0, 60);
  } catch { return '?'; }
}

/* Ask for a context, and say out loud what came back. The three
   callers used to `return null` on failure, which turns "this engine
   cannot draw the product" into a blank screen and no message. */
function ask2D(cv, opts, label){
  let gl = null;
  try { gl = cv.getContext('webgl2', opts); } catch(e){ log('gl', label + ' getContext threw: ' + (e && e.message)); }
  if(!gl){
    log('gl-fail', label + ' (' + cv.id + '): no webgl2 on this engine — this surface cannot draw');
    return null;
  }
  watchContext(cv, gl, label);
  return gl;
}
export { DPR, VS_QUAD, fitCanvas, mkProg, sh, ask2D, onRestore, restoreAll, safeRenderer };
