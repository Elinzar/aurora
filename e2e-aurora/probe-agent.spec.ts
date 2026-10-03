import { test } from '@playwright/test';

/* Sonda del agente contra sus propias herramientas. Imprime; no afirma.
   npx playwright test -c playwright.aurora.config.ts probe-agent.spec.ts

   Existe porque "registró 25 herramientas" y "las 25 responden" son
   afirmaciones distintas, y la segunda es la que importa. Corre cada
   herramienta nueva contra el extracto de demostración real y vuelca
   lo que devuelven, para que un `ok:true` no tapara un `{}` vacío. */
test('probe · análisis, contenido y borrado acotado', async ({ page }) => {
  const errs: string[] = [];
  page.on('pageerror', e => errs.push('PAGEERROR ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await page.addInitScript(() => {
    try { localStorage.clear(); } catch { /* sin almacenamiento */ }
  });
  await page.goto('http://localhost:4321/index.html', { waitUntil: 'load' });
  await page.waitForFunction(() => !!(window as any).AV, null, { timeout: 15000 });
  await page.waitForTimeout(1200);

  const out = await page.evaluate(async () => {
    const AV = (window as any).AV;
    const S = AV.sdk;
    const R: any = {};
    const run = (n: string, a: any) => S.tool(n).run(a);

    R.registry = S.TOOLS.length;
    R.groups = S.GROUPS.map((g: any) => g[0] + ':' + S.TOOLS.filter((t: any) => t.group === g[0]).length).join(' ');
    R.dead = S.TOOLS.filter((t: any) => typeof t.run !== 'function' || !t.params || !t.desc).map((t: any) => t.name);

    /* --- analyze: ¿trae los mismos números que el panel? --- */
    const an = await run('analyze', {});
    R.analyzeOk = an.ok;
    const v = (an.results || [])[0] || {};
    R.verdictNet = v.verdict && v.verdict.net;
    R.verdictSpend = v.verdict && v.verdict.spend;
    R.ringsPareto = v.concentration && v.concentration.pareto;
    R.ringsTop = v.concentration && v.concentration.top;
    R.ringsCut = v.concentration && v.concentration.cut;
    R.trendMonths = v.trend && v.trend.months && v.trend.months.length;
    R.flowPoints = v.flow && v.flow.balance && v.flow.balance.length;

    /* ¿Coincide con lo que la app ya tenía calculado? */
    R.analysisSameAsPanel = AV.AN && (AV.AN.net === v.verdict?.net);

    /* --- analyze: una moneda que no existe --- */
    R.badCur = await run('analyze', { currency:'ARS' });

    /* --- query: la pregunta que el agente no podía responder --- */
    const q = await run('query', { by:'cat', limit:5 });
    R.queryOk = q.ok;
    R.queryTop = (q.results?.[0]?.groups || []).map((g: any) => g.key + '=' + Math.round(g.spend) + ' (' + Math.round(g.share * 100) + '%)');
    const qa = await run('query', { by:'acct' });
    R.byAccount = (qa.results?.[0]?.groups || []).map((g: any) => g.key);
    const qm = await run('query', { by:'month' });
    R.byMonth = (qm.results?.[0]?.groups || []).map((g: any) => g.key);

    /* --- explain_category --- */
    const firstCat = (q.results?.[0]?.groups || [])[0];
    R.explain = firstCat ? await run('explain_category', { cat:firstCat.key }) : null;
    R.explainFields = R.explain && Object.keys(R.explain).join(',');

    /* --- describe_target: ¿el agente ve el CONTENIDO? --- */
    for(const id of ['pulso-rings','pulso-verdict','pulso-stage','orbita-trend','reg-tbl','topbar','btn-settings']){
      const d = await run('describe_target', { id });
      R['desc:' + id] = d.ok
        ? (d.content ? 'content→' + Object.keys(d.content).join('/') : 'text→' + String(d.text).slice(0, 40))
        : 'ERR ' + d.reason_es;
    }

    /* --- find_targets: las etiquetas que el usuario dijo que faltaban --- */
    const ft = await run('find_targets', { query:'anillos' });
    R.findAnillos = (ft.regions || []).slice(0, 3).map((x: any) => x.id + '[' + (x.label || '') + ']');
    R.findRings = (await run('find_targets', { query:'rings' })).regions?.length;
    R.findTodo = (await run('find_targets', {})).total;

    /* --- forget: acotado --- */
    R.before = AV.TX.txns.length;
    const dry = await run('forget', { contains:'NETFLIX', dryRun:true });
    R.forgetDry = { ok:dry.ok, matches:dry.matches, deleted:dry.deleted };
    R.forgetSample = (dry.sample || []).map((s: any) => s.id + ' ' + s.desc);
    const one = await run('forget', { row_ids:[dry.sample[0].id] });
    R.forgetNoConfirmOne = { ok:one.ok, reason:one.reason };
    const done = await run('forget', { row_ids:[dry.sample[0].id], confirmed:true });
    R.forgetOne = { ok:done.ok, deleted:done.deleted, remaining:done.remaining, reason:done.reason_es };
    const noConfirm = await run('forget', { contains:'NETFLIX', confirmed:false });
    R.forgetNoConfirm = { ok:noConfirm.ok, reason:noConfirm.reason, matches:noConfirm.matches };
    R.badId = await run('forget', { row_ids:['mv-nosuch'], confirmed:true });
    R.after = AV.TX.txns.length;
    R.analyseAfter = (await run('analyze', {})).results?.[0]?.verdict?.spend;

    /* --- los defectos que reportó una revisión a mano --- */
    R.fixImportPaths = await run('import_paths', { paths:['/no/existe.pdf'] });
    R.fixWrongFile = [
      await run('parse_workbook', { file_id:'no-such-file' }),
      await run('ocr_pdf', { file_id:'no-such-file' })
    ].map((r: any) => (r.reason_es || '').slice(0, 60));
    const pt = await run('profile_table', { extract_id: run });
    R.fixNoProfile = pt.ok ? 'ok' : pt.reason_es;
    const hi = await run('highlight', { ids:[] });
    R.fixHighlight = { ok:hi.ok, reason:hi.reason, reason_es:(hi.reason_es || '').slice(0, 40) };
    const r5 = await run('set_range', { range:'5m' });
    R.fixRange = { days:r5.days, from:r5.from, to:r5.to, span:r5.spanDays };
    const fv = await run('find_targets', { query:'anillos', view:'orbita' });
    R.fixViewField = { view:fv.view, filtered:fv.filtered, n:fv.regions.length };

    return R;
  });

  console.log('\n' + JSON.stringify(out, null, 1));
  console.log('ERRORES: ' + (errs.length ? errs.join(' | ') : 'ninguno'));
});