import { VS_QUAD, fitCanvas, mkProg, ask2D } from './core.js';
import { $, CALM, T, lerp } from '../util/dom.js';
import { log } from '../util/log.js';
/* GL/HALO */



/* ================================================================
   3 · THE HALO — a true mask hole per target, drawn in one pass
   ================================================================ */
const Halo = (function(){
  const cv = $('#fx');
  const gl = ask2D(cv, { alpha:true, antialias:true, premultipliedAlpha:false }, 'halo');
  if(!gl) return { show(){}, hide(){}, active(){ return false; }, ok:false };
  const pr = mkProg(gl, VS_QUAD, `#version 300 es
precision highp float;
uniform vec2  uRes; uniform float uDpr, uTime, uAlpha, uGroup;
uniform int   uCount; uniform vec4 uRect[8]; uniform vec4 uUnion;
uniform vec3  uAcc, uBg;
out vec4 frag;
float sdBox(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r; }
float sdSeg(vec2 p, vec2 a, vec2 b){
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-4), 0.0, 1.0);
  return length(pa - ba * h);
}
void main(){
  vec2 p = vec2(gl_FragCoord.x / uDpr, uRes.y - gl_FragCoord.y / uDpr);
  float d = 1e9; vec2 bc = vec2(0.0), bh = vec2(4.0);
  for(int i = 0; i < 8; i++){
    if(i >= uCount) break;
    vec4 R = uRect[i];
    vec2 c = (R.xy + R.zw) * 0.5;
    vec2 h = max((R.zw - R.xy) * 0.5 - 5.0, vec2(3.0));
    float di = sdBox(p - c, h, 4.0);
    if(di < d){ d = di; bc = c; bh = h; }
  }
  float aVeil = smoothstep(0.0, 34.0, max(d, 0.0)) * 0.84 * uAlpha;
  vec2 lp = (p - bc) / max(bh, vec2(1.0));
  float ang = atan(lp.y, lp.x);
  float corner = step(0.68, abs(lp.x)) * step(0.68, abs(lp.y));
  float rim = exp(-pow(abs(d) / (1.5 + 2.1 * corner), 1.5));
  rim *= 0.55 + 0.9 * (0.5 + 0.5 * cos(ang * 2.0 - uTime * 1.7));
  float glow = exp(-abs(d) / 16.0) * 0.26;
  float lift = (d < 0.0) ? exp(d / 9.0) * 0.05 : 0.0;
  float t = 0.0;
  t += exp(-pow(sdSeg(p, bc + vec2(-22.0, -bh.y - 11.0), bc + vec2(22.0, -bh.y - 11.0)) / 1.3, 2.0));
  t += exp(-pow(sdSeg(p, bc + vec2(-22.0,  bh.y + 11.0), bc + vec2(22.0,  bh.y + 11.0)) / 1.3, 2.0));
  t += exp(-pow(sdSeg(p, bc + vec2(-bh.x - 11.0, -22.0), bc + vec2(-bh.x - 11.0, 22.0)) / 1.3, 2.0));
  t += exp(-pow(sdSeg(p, bc + vec2( bh.x + 11.0, -22.0), bc + vec2( bh.x + 11.0, 22.0)) / 1.3, 2.0));
  t *= step(d, 110.0);
  float e = rim * 0.95 + glow + lift + t * 0.85;
  if(uGroup > 0.5){
    vec2 uc = (uUnion.xy + uUnion.zw) * 0.5;
    vec2 uh = max((uUnion.zw - uUnion.xy) * 0.5 + 21.0, vec2(8.0));
    float du = sdBox(p - uc, uh, 3.0);
    vec2 upl = (p - uc) / uh;
    float dash = step(0.40, fract(atan(upl.y, upl.x) * 3.4 + uTime * 0.05));
    e += exp(-pow(abs(du) / 1.35, 1.5)) * (0.20 + 0.60 * dash);
  }
  e *= uAlpha;
  float aOut = clamp(e, 0.0, 1.0);
  float a = aVeil + aOut * (1.0 - aVeil);
  vec3 c = (uBg * 0.26 * aVeil + uAcc * aOut * (1.0 - aVeil)) / max(a, 1e-4);
  frag = vec4(c, a);
}`);
  const st = { on:false, rects:[], union:null, group:false, alpha:0, want:0, raf:0, t:0 };
  const buf = new Float32Array(8 * 4);
  function loop(){
    const f = fitCanvas(cv);
    gl.viewport(0, 0, cv.width, cv.height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    st.alpha = lerp(st.alpha, st.want, .12);
    if(st.alpha < 0.004 && st.want === 0){ st.on = false; cv.dataset.on = 'false'; return; }
    st.on = true; cv.dataset.on = 'true';
    st.t += CALM ? 0 : 0.0166;
    gl.useProgram(pr.p);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    buf.fill(0);
    st.rects.slice(0, 8).forEach((r, i) => { buf[i*4] = r.left; buf[i*4+1] = r.top; buf[i*4+2] = r.right; buf[i*4+3] = r.bottom; });
    const u = st.union || st.rects[0] || { left:0, top:0, right:0, bottom:0 };
    gl.uniform2f(pr.loc('uRes'), f.w, f.h);
    gl.uniform1f(pr.loc('uDpr'), f.d);
    gl.uniform1f(pr.loc('uTime'), st.t);
    gl.uniform1f(pr.loc('uAlpha'), st.alpha);
    gl.uniform1f(pr.loc('uGroup'), st.group ? 1 : 0);
    gl.uniform1i(pr.loc('uCount'), Math.min(8, st.rects.length));
    gl.uniform4fv(pr.loc('uRect[0]'), buf);
    gl.uniform4f(pr.loc('uUnion'), u.left, u.top, u.right, u.bottom);
    gl.uniform3f(pr.loc('uAcc'), T.accent[0], T.accent[1], T.accent[2]);
    gl.uniform3f(pr.loc('uBg'), T.bg[0], T.bg[1], T.bg[2]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    st.raf = requestAnimationFrame(loop);
  }
  return {
    show(rects, group, union){
      st.rects = rects; st.group = !!group; st.union = union || null;
      if(!st.on){ st.on = true; st.alpha = 0; loop(); } else st.want = 1;
      st.want = 1;
    },
    hide(){ st.want = 0; if(!st.on) loop(); },
    active(){ return st.want === 1; }
  };
})();
export { Halo };
