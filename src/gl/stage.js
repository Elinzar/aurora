/* The stage cache `S` from anim.js is NOT imported here, and the reason is
   worth keeping: `drawRects` and `drawSegs` both declare a local
   `const S = 9 * 4` for the instance stride, which shadows the import. The
   import was dead, and a name that means "the float stride" in one scope and
   "the stage registry" in another is a trap. */
import { DPR, fitCanvas, mkProg, ask2D } from './core.js';
import { log } from '../util/log.js';
import { $ } from '../util/dom.js';
/* GL/STAGE */




/* ================================================================
   4 · STAGE — instanced rounded-rect + capsule-stroke batchers
   ================================================================ */
const RECT_VS = `#version 300 es
in vec2 aQ; in vec4 aRect; in vec4 aCol; in float aRad;
uniform vec2 uRes;
out vec2 vL; flat out vec4 vCol; flat out vec2 vHalf; flat out float vRad;
void main(){
  vec2 hs = aRect.zw * 0.5;
  vec2 c = aRect.xy + hs;
  vec2 pad = hs + 2.0;
  vec2 q = aQ * 2.0 - 1.0;
  vec2 p = c + q * pad;
  vL = q * pad; vHalf = hs; vCol = aCol; vRad = aRad;
  gl_Position = vec4(p.x / uRes.x * 2.0 - 1.0, 1.0 - p.y / uRes.y * 2.0, 0.0, 1.0);
}`;
const RECT_FS = `#version 300 es
precision highp float;
in vec2 vL; flat in vec4 vCol; flat in vec2 vHalf; flat in float vRad;
out vec4 frag;
float sdBox(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r; }
void main(){
  float r = min(vRad, min(vHalf.x, vHalf.y));
  float d = sdBox(vL, vHalf, r);
  frag = vec4(vCol.rgb, vCol.a * (1.0 - smoothstep(-0.75, 0.75, d)));
}`;
/* El quad del trazo sale de gl_VertexID, no de un atributo. Compartir el
   atributo de geometría con el pase de rectángulos significa depender de que
   el divisor de la ranura 0 vuelva a cero en el momento justo; cuando no lo
   hace, los segmentos no rasterizan sin un solo error de WebGL. Derivar la
   esquina del id del vértice elimina la posibilidad. */
const STK_VS = `#version 300 es
in vec2 aA; in vec2 aB; in vec4 aCol; in float aW;
uniform vec2 uRes;
out vec2 vP; flat out vec2 vA; flat out vec2 vB; flat out vec4 vCol; flat out float vW;
void main(){
  float qx = float(gl_VertexID == 1 || gl_VertexID == 3);
  float qy = float(gl_VertexID >= 2);
  vec2 d = aB - aA;
  float len = max(length(d), 1e-4);
  vec2 dir = d / len;
  vec2 nrm = vec2(-dir.y, dir.x);
  float pad = aW * 0.5 + 2.0;
  vec2 p = aA + dir * (qx * (len + pad * 2.0) - pad) + nrm * (qy * 2.0 - 1.0) * pad;
  vP = p; vA = aA; vB = aB; vCol = aCol; vW = aW * 0.5;
  gl_Position = vec4(p.x / uRes.x * 2.0 - 1.0, 1.0 - p.y / uRes.y * 2.0, 0.0, 1.0);
}`;
const STK_FS = `#version 300 es
precision highp float;
in vec2 vP; flat in vec2 vA; flat in vec2 vB; flat in vec4 vCol; flat in float vW;
out vec4 frag;
float sdSeg(vec2 p, vec2 a, vec2 b){
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-4), 0.0, 1.0);
  return length(pa - ba * h);
}
void main(){
  frag = vec4(vCol.rgb, vCol.a * (1.0 - smoothstep(-0.75, 0.75, sdSeg(vP, vA, vB) - vW)));
}`;

function Stage(canvasId){
  const cv = $(canvasId);
  if(!cv){ log('gl-fail', 'stage ' + canvasId + ': no such canvas'); return null; }
  const gl = ask2D(cv, { alpha:true, antialias:true, premultipliedAlpha:false }, 'stage:' + canvasId);
  if(!gl) return null;
  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0,0, 1,0, 0,1, 1,1]), gl.STATIC_DRAW);
  const RP = mkProg(gl, RECT_VS, RECT_FS, ['aQ','aRect','aCol','aRad']);
  const SP = mkProg(gl, STK_VS, STK_FS, ['aA','aB','aCol','aW']);
  const rBuf = gl.createBuffer(), sBuf = gl.createBuffer();
  let rects = [], segs = [];
  let last = null;

  /* El divisor del 0 tiene que volver a cero aquí. Los pases instanciados
     dejan los suyos en 1, y si el 0 se queda en 1 el quad —que es la geometría
     real del trazo— se convierte en un punto por instancia y no rasteriza
     nada: segmentos invisibles sin un solo error de WebGL. */
  function bindQuad(){
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(0, 0);
  }
  function drawRects(){
    if(!rects.length) return;
    const data = new Float32Array(rects);
    gl.useProgram(RP.p);
    gl.uniform2f(RP.loc('uRes'), cv.width / DPR(), cv.height / DPR());
    bindQuad();
    gl.bindBuffer(gl.ARRAY_BUFFER, rBuf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    const S = 9 * 4;
    [[RP.attr('aRect'), 1, 4, 0], [RP.attr('aCol'), 1, 4, 16], [RP.attr('aRad'), 1, 1, 32]].forEach(a => {
      if(a[0] < 0) return;
      gl.enableVertexAttribArray(a[0]);
      gl.vertexAttribPointer(a[0], a[2], gl.FLOAT, false, S, a[3]);
      gl.vertexAttribDivisor(a[0], 1);
    });
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, rects.length / 9);
  }
  function drawSegs(){
    if(!segs.length) return;
    gl.useProgram(SP.p);
    gl.uniform2f(SP.loc('uRes'), cv.width / DPR(), cv.height / DPR());
    bindQuad();
    gl.bindBuffer(gl.ARRAY_BUFFER, sBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(segs), gl.DYNAMIC_DRAW);
    /* 9 flotantes por segmento: x0 y0 x1 y1 rgba ancho. El stride tiene que
       coincidir con eso o la instancia n lee los datos de la instancia n-1. */
    /* Las tuplas son [ubicación, tamaño, offset]: el offset va en a[2]. Leerlo
       de a[3] hacia que los cuatro atributos lean desde el byte 0 —aB recibía
       aA, aW recibía la coordenada x— y cada segmento se dibujara como una
       cápsula de longitud cero. Invisible, y sin un solo error de WebGL. */
    const S = 9 * 4;
    [[SP.attr('aA'), 2, 0], [SP.attr('aB'), 2, 8], [SP.attr('aCol'), 4, 16], [SP.attr('aW'), 1, 32]].forEach(a => {
      if(a[0] < 0) return;
      gl.enableVertexAttribArray(a[0]);
      gl.vertexAttribPointer(a[0], a[1], gl.FLOAT, false, S, a[2]);
      gl.vertexAttribDivisor(a[0], 1);
    });
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, segs.length / 9);
  }
  return {
    canvas: cv,
    /* One rect is 9 floats (x,y,w,h,r,g,b,a,radius) and one segment is 9
       (x0,y0,x1,y1,r,g,b,a,w). Both strides are 9; reading 8 makes the
       segment count fractional, which is how a wrong stride announces
       itself instead of hiding. */
    begin(){ fitCanvas(cv); rects = []; segs = []; return this; },
    rect(x, y, w, h, c, r){ if(w > 0.02 && h > 0.02) rects.push(x, y, w, h, c[0], c[1], c[2], c[3], r || 0); return this; },
    line(x0, y0, x1, y1, c, w){ segs.push(x0, y0, x1, y1, c[0], c[1], c[2], c[3], w || 1); return this; },
    arc(cx, cy, r, a0, a1, c, w){
      const n = Math.max(2, Math.ceil(Math.abs(a1 - a0) / 0.09));
      for(let i = 0; i < n; i++){
        const t0 = a0 + (a1 - a0) * i / n, t1 = a0 + (a1 - a0) * (i + 1) / n;
        segs.push(cx + Math.cos(t0) * r, cy + Math.sin(t0) * r, cx + Math.cos(t1) * r, cy + Math.sin(t1) * r, c[0], c[1], c[2], c[3], w || 1);
      }
      return this;
    },
    end(){
      gl.viewport(0, 0, cv.width, cv.height);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      drawRects(); drawSegs();
      last = { rects: rects.length / 9, segs: segs.length / 9, err: gl.getError() };
      return this;
    },
    /* How much geometry the last `end()` actually submitted. A chart that
       draws nothing and a chart that draws off-screen look identical from
       the outside, and this is the only number that tells them apart. */
    count(){ return last ? last.rects + 'r/' + last.segs + 's' + (last.err ? ' GL_ERROR=' + last.err : '') : 'never drawn'; }
  };
}
export { RECT_FS, RECT_VS, STK_FS, STK_VS, Stage };
