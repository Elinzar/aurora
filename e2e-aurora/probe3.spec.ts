import { test } from '@playwright/test';

/* Dibuja el mismo shader de segmentos a mano, sin pasar por Stage, para
   separar "el shader no rasteriza" de "Stage no lo configura". */
test('probe · stk crudo', async ({ page }) => {
  await page.addInitScript(() => {
    try { localStorage.clear(); }
    catch { /* sin almacenamiento */ }
  });
  await page.goto('http://localhost:4321/index.html', { waitUntil: 'load' });
  await page.waitForFunction(() => !!(window as any).AV, null, { timeout: 15000 });
  await page.waitForTimeout(600);

  const out = await page.evaluate(() => {
    const R: any = {};
    const cv = document.getElementById('stage-rings') as HTMLCanvasElement;
    const gl = cv.getContext('webgl2') as WebGL2RenderingContext;
    R.size = cv.width + 'x' + cv.height;

    const VS = `#version 300 es
in vec2 aQ; in vec2 aA; in vec2 aB; in vec4 aCol; in float aW;
uniform vec2 uRes;
out vec2 vP; flat out vec2 vA; flat out vec2 vB; flat out vec4 vCol; flat out float vW;
void main(){
  vec2 d = aB - aA;
  float len = max(length(d), 1e-4);
  vec2 dir = d / len;
  vec2 nrm = vec2(-dir.y, dir.x);
  float pad = aW * 0.5 + 2.0;
  vec2 p = aA + dir * (aQ.x * (len + pad * 2.0) - pad) + nrm * (aQ.y * 2.0 - 1.0) * pad;
  vP = p; vA = aA; vB = aB; vCol = aCol; vW = aW * 0.5;
  gl_Position = vec4(p.x / uRes.x * 2.0 - 1.0, 1.0 - p.y / uRes.y * 2.0, 0.0, 1.0);
}`;
    const FS = `#version 300 es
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
    const mk = (t: number, src: string) => {
      const s = gl.createShader(t)!;
      gl.shaderSource(s, src); gl.compileShader(s);
      R['compile' + t] = gl.getShaderParameter(s, gl.COMPILE_STATUS) ? 'ok' : gl.getShaderInfoLog(s);
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, mk(gl.VERTEX_SHADER, VS));
    gl.attachShader(p, mk(gl.FRAGMENT_SHADER, FS));
    ['aQ', 'aA', 'aB', 'aCol', 'aW'].forEach((n, i) => gl.bindAttribLocation(p, i, n));
    gl.linkProgram(p);
    R.link = gl.getProgramParameter(p, gl.LINK_STATUS) ? 'ok' : gl.getProgramInfoLog(p);
    if (R.link !== 'ok') return R;

    const W = cv.width, H = cv.height;
    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0,0, 1,0, 0,1, 1,1]), gl.STATIC_DRAW);
    const data = new Float32Array([
      /* x0 y0 x1 y1 rgba w */
      20, 40, 300, 40, 1, 0, 0, 1, 8,
      150, 80, 150, 200, 0, 1, 0, 1, 8,
    ]);
    const sb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, sb);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);

    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.BLEND);
    gl.useProgram(p);
    gl.uniform2f(gl.getUniformLocation(p, 'uRes'), W, H);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, sb);
    [[1, 2, 0], [2, 2, 8], [3, 4, 16], [4, 1, 32]].forEach(([loc, size, off]) => {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 36, off);
      gl.vertexAttribDivisor(loc, 1);
    });
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 2);
    R.err = gl.getError();

    const b = new Uint8Array(W * H * 4);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, b);
    let lit = 0, max = 0;
    for (let i = 0; i < b.length; i += 4) { const v = (b[i] + b[i + 1] + b[i + 2]) / 3; if (v > 4) lit++; if (v > max) max = v; }
    R.rawLit = lit + '/' + (W * H) + ' max=' + max;
    return R;
  });

  console.log('\n=== STK CRUDO ===');
  for (const k of Object.keys(out)) console.log(k.padEnd(10), JSON.stringify(out[k]));
  console.log('');
});
