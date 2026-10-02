import { test } from '@playwright/test';

/* Aísla si el canvas de anillos falla por el Stage/webgl o por drawRings. */
test('probe · stage de anillos', async ({ page }) => {
  await page.addInitScript(() => {
    try { localStorage.clear(); }
    catch { /* sin almacenamiento */ }
  });
  await page.goto('http://localhost:4321/index.html', { waitUntil: 'load' });
  await page.waitForFunction(() => !!(window as any).AV, null, { timeout: 15000 });
  await page.waitForTimeout(900);

  const out = await page.evaluate(() => {
    const AV = (window as any).AV;
    const R: any = {};
    const cv = document.getElementById('stage-rings') as HTMLCanvasElement;
    const gl = cv.getContext('webgl2') as WebGL2RenderingContext;
    const read = () => {
      const b = new Uint8Array(cv.width * cv.height * 4);
      gl.readPixels(0, 0, cv.width, cv.height, gl.RGBA, gl.UNSIGNED_BYTE, b);
      let lit = 0, max = 0;
      for (let i = 0; i < b.length; i += 4) { const v = (b[i] + b[i + 1] + b[i + 2]) / 3; if (v > 4) lit++; if (v > max) max = v; }
      return lit + '/' + (cv.width * cv.height) + ' max=' + max;
    };

    R.dpr = window.devicePixelRatio;
    R.glError = gl.getError();

    /* 1 · un rectángulo a mano en el stage de anillos */
    const st = AV.stage('#stage-rings');
    R.hasStage = !!st;
    st.begin();
    st.rect(10, 10, 80, 40, [1, 1, 1, 1], 0);
    st.end();
    R.manualRect = read();
    R.errAfterRect = gl.getError();

    /* 2 · una línea y un arco a mano */
    st.begin();
    st.line(10, 80, 200, 80, [1, 0, 0, 1], 6);
    st.arc(150, 150, 60, 0, 4, [0, 1, 0, 1], 9);
    st.end();
    R.manualLineArc = read();
    R.errAfterSeg = gl.getError();
    R.caps = {
      maxAttribs: gl.getParameter(gl.MAX_VERTEX_ATTRIBS),
      instanced: !!gl.vertexAttribDivisor,
      drawInstanced: !!gl.drawArraysInstanced,
    };

    /* 3 · ahora el dibujado real */
    AV.redrawAll();
    R.afterRedrawAll = read();

    /* 4 · tokens GL */
    R.coreHTML = document.getElementById('pulso-rings')?.innerHTML?.slice(0, 160);
    return R;
  });

  console.log('\n=== STAGE ANILLOS ===');
  for (const k of Object.keys(out)) console.log(k.padEnd(15), JSON.stringify(out[k]));
  console.log('');
});
