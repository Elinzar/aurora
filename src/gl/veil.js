
import { VS_QUAD, fitCanvas, mkProg, ask2D } from './core.js';
import { $, CALM, T, clamp, lerp } from '../util/dom.js';
import { log } from '../util/log.js';
/* GL/VEIL */

/* ================================================================
   2 · THE SUBSTRATE — a slow volumetric veil behind everything
   ------------------------------------------------------------
   The palette arrives as uniforms, never as constants in here.
   A theme switch therefore repaints the field in the same frame as
   the DOM, and there is exactly one place in the product where a
   colour is defined: the token sheet.
   ================================================================ */
const Veil = (function(){
  const cv = $('#veil');
  /* `ask2D` says what came back. The previous `if(!gl) return stub` turned
     "this engine cannot draw the substrate" into a page that looks styled
     and has no background, with nothing said anywhere. */
  const gl = ask2D(cv, { alpha:false, antialias:false, depth:false }, 'veil');
  if(!gl) return { render(){}, resize(){}, theme(){}, energy(){}, pointer(){}, stop(){}, ok:false };
  const pr = mkProg(gl, VS_QUAD, `#version 300 es
precision highp float;
uniform vec2 uRes; uniform float uTime; uniform vec2 uMouse; uniform float uEnergy, uMode;
uniform vec3 uDeep, uCoolA, uCoolB, uLift;
out vec4 frag;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p); vec2 u = f*f*(3.0-2.0*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), u.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), u.x), u.y);
}
float fbm(vec2 p){ float s=0.0, a=0.5; for(int i=0;i<5;i++){ s += a*noise(p); p *= 2.04; a *= 0.5; } return s; }
void main(){
  vec2 uv = gl_FragCoord.xy / uRes;
  float asp = uRes.x / max(uRes.y, 1.0);
  vec2 p = vec2(uv.x * asp, uv.y);
  float t = uTime * 0.026;
  float n1 = fbm(p * vec2(1.5, 2.2) + vec2(t * 0.55, -t * 0.22));
  float n2 = fbm(p * vec2(3.0, 1.3) + vec2(-t * 0.38, t * 0.3) + n1 * 0.55);
  float band = smoothstep(0.34, 0.80, n1 * 0.74 + n2 * 0.50);
  vec2 m = uMouse / max(uRes.y, 1.0); m.x *= asp;
  float lx = exp(-length(p - m) * 2.4) * 0.55;
  float hz = exp(-pow((uv.y - 0.16) * 2.4, 2.0)) * 0.85;
  vec3 tint = mix(uCoolA, uCoolB, n2 * n2);
  /* A night field can carry a strong aurora. Paper cannot: the same band at
     the same weight reads as a stain. uMode restates the weighting, not the
     colour — the colour was already chosen by the token sheet. */
  float w    = mix(0.85 + 0.75 * uEnergy, 0.15 + 0.09 * uEnergy, uMode);
  float wl   = mix(0.55, 0.26, uMode);
  float wh   = mix(0.90, 0.20, uMode);
  vec3 c = uDeep + tint * band * w + uLift * lx * wl + uLift * hz * wh;
  c *= mix(1.0, 0.50, smoothstep(0.10, 0.98, uv.y));
  /* On paper the falloff runs the other way: the bottom edge deepens so body
     copy at the foot of a long screen keeps its contrast. */
  c = mix(c, c * 0.955, uMode * smoothstep(0.30, 1.02, uv.y));
  c += (hash(gl_FragCoord.xy + fract(uTime)) - 0.5) * mix(0.011, 0.006, uMode);
  frag = vec4(c, 1.0);
}`);
  const st = { t0: CALM ? 12 : 0, mx:0, my:0, tx:0, ty:0, en:0, ten:0, raf:0 };
  function draw(){
    const f = fitCanvas(cv);
    gl.viewport(0, 0, cv.width, cv.height);
    gl.useProgram(pr.p);
    st.t0 += CALM ? 0 : 0.0166;
    st.mx = lerp(st.mx, st.tx, .07); st.my = lerp(st.my, st.ty, .07);
    st.en = lerp(st.en, st.ten, .05);
    gl.uniform2f(pr.loc('uRes'), cv.width, cv.height);
    gl.uniform1f(pr.loc('uTime'), st.t0);
    gl.uniform2f(pr.loc('uMouse'), st.tx * f.d, (1 - st.ty) * f.h * f.d);
    gl.uniform1f(pr.loc('uEnergy'), st.en);
    gl.uniform1f(pr.loc('uMode'), T.veilMode || 0);
    gl.uniform3f(pr.loc('uDeep'), T.veilDeep[0], T.veilDeep[1], T.veilDeep[2]);
    gl.uniform3f(pr.loc('uCoolA'), T.veilCool[0], T.veilCool[1], T.veilCool[2]);
    gl.uniform3f(pr.loc('uCoolB'), T.veilWarm[0], T.veilWarm[1], T.veilWarm[2]);
    gl.uniform3f(pr.loc('uLift'), T.veilLift[0], T.veilLift[1], T.veilLift[2]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  /* A fullscreen fragment shader over every pixel, on a software renderer,
     is the most expensive thing in the product. If it is over budget the
     whole window stutters, and "the window flickers" is the symptom the
     user sees — so the cost is measured, not guessed at. */
  let last = 0, worst = 0, over = 0, frames = 0;
  function frame(now){
    if(last){
      const dt = now - last;
      if(dt > worst) worst = dt;
      if(dt > 34) over++;
      if(++frames % 120 === 0){
        log('veil', 'fps=' + Math.round(1000 / Math.max(worst, 1)) + ' worst=' + worst.toFixed(1) +
          'ms over33=' + over + ' size=' + cv.width + 'x' + cv.height);
        worst = 0; over = 0;
      }
    }
    last = now || 0;
    draw();
    st.raf = requestAnimationFrame(frame);
  }
  frame();
  return {
    /* Pinta un fotograma ahora, sin esperar al bucle. Lo usan el redimensionado
       —para que el campo no quede con la escala anterior—, el cambio de tema y
       las pruebas, que de otro modo leerían un buffer que el compositor ya se
       llevó. */
    render(){ draw(); },
    /* Re-lee el substrato y repinta: es lo único que hay que hacer para que un
       cambio de tema o de acento llegue al campo. */
    theme(){ draw(); },
    energy(v){ st.ten = clamp(v, 0, 1); },
    pointer(cx, cy){
      const f = fitCanvas(cv);
      st.tx = cx; st.ty = 1 - (cy / Math.max(f.h, 1));
    },
    stop(){ cancelAnimationFrame(st.raf); },
    ok: true
  };
})();
export { Veil };
