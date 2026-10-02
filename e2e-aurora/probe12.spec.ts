import { test } from '@playwright/test';

/* Sonda: la balanza entre el readout y el anillo, medida en cada ratio.
   Imprime, no afirma. Pregunta tres cosas que a ojo no se distinguen:
     1. ¿de cuánto es el anillo en cada ratio?  (si no cambia, el texto no
        debería cambiar con el viewport, sino con el anillo)
     2. ¿cuánto vacío hay entre la última letra y el borde exterior del anillo?
        ese hueco es lo que hace que el texto se lea chico aunque no lo sea
     3. ¿el nombre mide parecido a un paso de anillo a anillo? ese es el módulo
        visual con el que el ojo lee el disco. */
const RATIOS: [string, number, number][] = [
  ['desktop-1920', 1920, 1080],
  ['desktop-1600', 1600, 1000],
  ['desktop-1440', 1440, 900],
  ['desktop-1280', 1280, 800],
  ['laptop-1180', 1180, 820],
  ['tablet-1024', 1024, 768],
  ['tablet-900', 900, 1200],
  ['tablet-820', 820, 1180],
];

test('probe: balance readout/anillo por ratio', async ({ page }) => {
  for (const [label, w, h] of RATIOS) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto('http://localhost:4321/index.html', { waitUntil: 'load' });
    await page.waitForFunction(() => (window as any).AV && (window as any).AV.TX, null, { timeout: 30_000 });
    await page.waitForTimeout(900);
    await page.evaluate(() => (window as any).AV.go('pulso'));
    await page.waitForTimeout(2200);

    const m = await page.evaluate(() => {
      const AV = (window as any).AV;
      const cv = document.querySelector('#stage-rings') as HTMLCanvasElement;
      const core = document.querySelector('.ring-core') as HTMLElement;
      const g = AV.ringGeom({ width: cv.clientWidth, height: cv.clientHeight });
      const cr = core.getBoundingClientRect();
      const vr = cv.getBoundingClientRect();

      /* una caja sin texto al lado de la real: el ancho que el texto ocupa
         de verdad, sin que la línea break estire el padre */
      const lines = (sel: string) => {
        const el = core.querySelector(sel) as HTMLElement;
        if (!el) return null;
        const cs = getComputedStyle(el);
        const probe = document.createElement('span');
        probe.style.cssText =
          'position:absolute;visibility:hidden;white-space:nowrap;left:-9999px;top:0;';
        probe.style.font = cs.font || (cs.fontSize + ' ' + cs.fontFamily);
        probe.style.letterSpacing = cs.letterSpacing;
        probe.style.textTransform = cs.textTransform;
        probe.textContent = el.textContent || '';
        document.body.appendChild(probe);
        const natural = probe.getBoundingClientRect().width;
        probe.remove();
        const box = el.getBoundingClientRect();
        return {
          fs: +parseFloat(cs.fontSize).toFixed(1),
          boxW: +box.width.toFixed(1),
          boxH: +box.height.toFixed(1),
          naturalW: +natural.toFixed(1),
          /* >1.35 = la línea se partió en dos */
          wrapped: box.height > parseFloat(cs.lineHeight) * 1.35,
        };
      };

      const n = lines('.ring-core__n');
      const s = lines('.ring-core__s');
      /* La misma línea, medida dentro del DOM vivo en vez de en el clon: si
         difieren, el clon no está midiendo lo que se dibuja. */
      const live = document.createElement('span');
      live.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap;left:-9999px;top:0;';
      const nel = core.querySelector('.ring-core__n') as HTMLElement;
      if (nel) {
        const cs = getComputedStyle(nel);
        live.style.font = cs.font || (cs.fontSize + ' ' + cs.fontFamily);
        live.style.letterSpacing = cs.letterSpacing;
        live.textContent = nel.textContent || '';
        core.appendChild(live);
      }
      const liveW = live.getBoundingClientRect().width;
      live.remove();
      return {
        canvas: { w: cv.clientWidth, h: cv.clientHeight },
        geom: {
          R: +g.R.toFixed(1),
          TH: g.TH,
          step: +g.step.toFixed(1),
          textW: +g.textW.toFixed(1),
          gut: +g.gut.toFixed(1),
          cx: +g.cx.toFixed(1),
        },
        donutLeft: +(g.cx - g.R).toFixed(1),
        marginL: +g.x0.toFixed(1),
        marginR: +(cv.clientWidth - (g.cx + g.R)).toFixed(1),
        coreRight: +(cr.right - vr.left).toFixed(1),
        coreBox: { w: +cr.width.toFixed(1), h: +cr.height.toFixed(1) },
        n,
        s,
        liveNameW: +liveW.toFixed(1),
        coreClientW: core.clientWidth,
        nameText: nel ? (nel.textContent || '').trim() : '',
        /* la altura de bloque del readout contra el diámetro del anillo */
        blockVsDiameter: +(cr.height / (g.R * 2)).toFixed(2),
        /* vacío horizontal real entre la última letra y el anillo */
        void: +((vr.left + g.cx - g.R) - cr.right).toFixed(1),
        /* nombre vs. el módulo del disco (un paso de anillo) */
        nameVsStep: n ? +(n.fs / g.step).toFixed(2) : null,
        subVsStep: s ? +(s.fs / g.step).toFixed(2) : null,
        text: (core.textContent || '').replace(/\s+/g, ' ').trim(),
      };
    });

    console.log(
      'RATIO ' +
        label.padEnd(14) +
        ' | canvas ' + String(m.canvas.w).padStart(4) + '×' + m.canvas.h +
        ' | R ' + String(m.geom.R).padStart(5) +
        ' step ' + String(m.geom.step).padStart(4) +
        ' textW ' + String(m.geom.textW).padStart(5) +
        ' | name ' + String(m.n && m.n.fs).padStart(4) + 'px = ' + m.nameVsStep + '×step' +
        ' sub ' + String(m.s && m.s.fs).padStart(4) + 'px = ' + m.subVsStep + '×step' +
        ' | blockH ' + String(m.coreBox.h).padStart(5) + ' (' + m.blockVsDiameter + '×Ø)' +
        ' | void ' + String(m.void).padStart(6) +
        ' (margen L ' + String(m.marginL).padStart(5) + ' R ' + String(m.marginR).padStart(5) + ')' +
        ' | nombre ' + m.liveNameW + '/' + m.coreClientW + ' "' + m.nameText + '"' +
        ' | wrap ' + (m.n && m.n.wrapped ? 'NAME' : '-') + (m.s && m.s.wrapped ? '/SUB' : '')
    );
  }
});