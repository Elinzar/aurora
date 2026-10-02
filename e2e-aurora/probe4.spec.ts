import { test } from '@playwright/test';

/**
 * Imprime qué eligió el resolvedor para un texto dado, sin afirmar nada.
 * Es la sonda que usa el agente: no dice "funciona", dice "eligió ESTO".
 */
const URL_APP = 'http://localhost:4321/index.html';

test('probe · a dónde apunta el agente', async ({ page }) => {
  const errs: string[] = [];
  page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', e => errs.push(String(e)));
  await page.goto(URL_APP, { waitUntil: 'load' });
  await page.evaluate(() => localStorage.removeItem('av.v1'));
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => !!(window as any).AV, null, { timeout: 20000 });
  await page.waitForTimeout(1800);

  const QUERIES = [
    'señalamé dónde cargo el archivo',
    'ubicate en los filtros',
    'señalamé la palanca',
    'recorremé la app',
  ];

  for (const q of QUERIES) {
    await page.evaluate(() => { (window as any).AV.Spot.stop(); document.getElementById('intake')!.dataset.open = 'false'; });
    await page.waitForTimeout(250);
    await page.evaluate(s => (window as any).AV.answer(s), q);
    await page.waitForTimeout(1500);
    const st = await page.evaluate(() => {
      const AV = (window as any).AV;
      const steps = AV.Spot.steps || [];
      const cur = steps[AV.Spot.index] || null;
      const last = document.querySelectorAll('#log .msg--a');
      const said = last.length ? last[last.length - 1].textContent!.replace(/\s+/g, ' ').slice(0, 90) : '';
      return {
        live: AV.Spot.live,
        drawer: document.getElementById('intake')!.dataset.open,
        nSteps: steps.length,
        targets: (cur && cur.targets) || [],
        label: (cur && (cur.label || cur.title)) || '',
        note: ((cur && typeof cur.note === 'function' ? '' : (cur && cur.note)) || '').replace(/<[^>]+>/g, '').slice(0, 70),
        said,
      };
    });
    console.log(`\n▶ ${q}\n  drawer=${st.drawer} live=${st.live} pasos=${st.nSteps}\n  objetivos=${JSON.stringify(st.targets)}  "${st.label}"\n  nota="${st.note}"\n  agente="${st.said}"`);
  }
  console.log('\nerrores de consola:', errs);
});
