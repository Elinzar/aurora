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
export { DPR, VS_QUAD, fitCanvas, mkProg, sh };
