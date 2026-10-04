import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

/**
 * 14 · LA PALANCA
 * ---------------------------------------------------------------
 * Es el único control del producto con dos direcciones, y era el único
 * control del producto que no hacía nada.
 *
 * El defecto era una línea: el tope se calculaba con el signo de `excess`
 * hacia arriba, `Math.max(1, Math.round(an.excess * 1.8))`. Cuando estabas
 * por debajo de tu equilibrio —que es tener plata, o sea el caso normal y el
 * del extracto de demostración— `excess` es negativo, el producto es
 * negativo y el tope daba 1. Un `max="1"` no se mueve. Medido en el
 * navegador: `max="1"` en las CUATRO ventanas, no en dos.
 *
 * Y arrastraba un segundo defecto: "5 M" pedía 150 días, repartía el gasto
 * entre 150 y dibujaba 150 columnas, cuando la ventana de calendario del 1º
 * de junio a hoy tiene 126. Veinticuatro columnas siempre vacías al final
 * del gráfico, y el gasto diario subestimado en un 16%.
 *
 * Los tests miden las dos cosas: que el control recorra las dos direcciones
 * y que la ventana que dice cinco meses diga cuántos días cubre de verdad.
 */

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** @param {import('@playwright/test').Page} page */
async function boot(page: import('@playwright/test').Page) {
  await page.goto('http://localhost:4321/index.html', { waitUntil: 'load' });
  await page.waitForFunction(() => !!(window as any).AV && (window as any).AV.TX?.loaded, null, { timeout: 30_000 });
}

const WINDOWS = [7, 30, 90, 150];

/** `money()` rounds to a whole peso and formats es-UY, so the output is an
 *  integer with `.` thousands separators and a leading sign — possibly the
 *  typographic minus `−`. A regex that stops at the `$` splits `-$1.188.448`
 *  into `"-"` and `"1.188.448"` and `Number("-")` is NaN, which is how a real
 *  assertion silently became a no-op. */
function num(s: string): number {
  const t = String(s).replace(/[−–—]/g, '-');
  const m = t.match(/-?[\d.,\s]+/);
  if (!m) return NaN;
  const neg = m[0].trim().startsWith('-');
  return (neg ? -1 : 1) * Number(m[0].replace(/[^\d]/g, ''));
}

test.describe('14 · la palanca', () => {
  test('14.1 el control recorre las dos direcciones en las cuatro ventanas', async ({ page }) => {
    await boot(page);
    for (const days of WINDOWS) {
      const w = await page.evaluate((d) => {
        const AV = (window as any).AV;
        AV.TX.days = d; AV.go('pulso', { top: true });
        const r = document.querySelector('#lever-range') as HTMLInputElement;
        return { min: +r.min, max: +r.max, step: +r.step };
      }, days);
      /* El caso que fallaba: un tope de 1. Y el otro que fallaba: `min=0`,
         que hace la mitad izquierda del control inalcanzable. */
      expect(w.min, `${days}d · debe poder gastar MÁS por día`).toBeLessThan(0);
      expect(w.max, `${days}d · debe poder bajar gasto`).toBeGreaterThan(1000);
      expect(w.step, `${days}d · el paso tiene que ser fino`).toBeLessThanOrEqual(Math.round(w.max / 300));
      /* La posición "no cambio nada" tiene que ser alcanzable con los pasos
         que el propio control declara; si no, el centro no es un centro. */
      expect((-w.min) % w.step, `${days}d · el 0 debe caer en un paso`).toBe(0);
    }
  });

  test('14.2 la proyección se mueve para los dos lados y nombra la dirección', async ({ page }) => {
    await boot(page);
    for (const days of WINDOWS) {
      const r = await page.evaluate((d) => {
        const AV = (window as any).AV;
        AV.TX.days = d; AV.go('pulso', { top: true });
        const el = document.querySelector('#lever-range') as HTMLInputElement;
        const net = AV.AN.net, span = AV.AN.span || AV.AN.days;
        const read = (v: number) => {
          el.value = String(v);
          el.dispatchEvent(new Event('input', { bubbles: true }));
          return {
            amt: document.querySelector('#lever-amt')!.textContent || '',
            dir: document.querySelector('#lever-dir')!.textContent || '',
            proj: document.querySelector('#lever-proj')!.textContent || '',
            aria: el.getAttribute('aria-valuetext') || ''
          };
        };
        return { net, span, min: read(+el.min), zero: read(0), max: read(+el.max) };
      }, days);

      /* El centro no cambia nada: es la referencia contra la que se lee el
         resto, y si no fuera el neto, todo lo demás sería relativo a nada. */
      expect(Math.abs(num(r.zero.proj) - Math.abs(r.net)), `${days}d · en el centro la proyección es el neto`).toBeLessThan(2);
      expect(r.zero.dir, `${days}d · el centro se anuncia`).toContain('sin cambios');
      expect(r.zero.amt, `${days}d · el centro vale cero`).toContain('$0');

      /* Derecha: bajar gasto mejora el resultado. Izquierda: gastarlo más lo empeora. */
      expect(num(r.max.proj), `${days}d · bajar gasto tiene que subir la proyección`).toBeGreaterThan(r.net);
      expect(num(r.min.proj), `${days}d · gastar más tiene que bajar la proyección`).toBeLessThan(r.net);
      expect(r.max.amt, `${days}d · a la derecha se anuncia una bajada`).toContain('−');
      expect(r.min.amt, `${days}d · a la izquierda se anuncia un aumento`).toContain('+');
      expect(r.max.dir, `${days}d · la derecha dice "bajás"`).toContain('bajás');
      expect(r.min.dir, `${days}d · la izquierda dice "gastás"`).toContain('gastás');
      /* El lector de pantalla tiene que decir lo mismo que el número, o la
         cifra sola no dice hacia dónde moves la palanca. */
      expect(r.max.aria, `${days}d · aria dice la dirección`).toContain('bajás');
      expect(r.min.aria, `${days}d · aria dice la dirección`).toContain('gastás');
    }
  });

  test('14.3 la palanca no se mueve sola al cambiar de ventana', async ({ page }) => {
    await boot(page);
    const out = await page.evaluate(() => {
      const AV = (window as any).AV;
      const el = document.querySelector('#lever-range') as HTMLInputElement;
      AV.TX.days = 30; AV.go('pulso', { top: true });
      el.value = el.max; el.dispatchEvent(new Event('input', { bubbles: true }));
      const moved = document.querySelector('#lever-amt')!.textContent;
      AV.TX.days = 150; AV.go('pulso', { top: true });
      return { moved, after: document.querySelector('#lever-amt')!.textContent };
    });
    /* Un tope nuevo con el valor viejo colgando es un control que dice una
       cosa y hace otra: la proyección se movería sola al cambiar de ventana. */
    expect(out.after).toContain('$0');
    expect(out.moved).not.toBe(out.after);
  });

  test('14.4 "5 M" es una ventana de calendario y dice cuántos días cubre', async ({ page }) => {
    await boot(page);
    const w = await page.evaluate(() => {
      const AV = (window as any).AV;
      AV.TX.days = 150; AV.go('pulso', { top: true });
      const an = AV.AN;
      const span = (an.last.getTime() - an.first.getTime()) / 864e5 + 1;
      return {
        days: an.days, span: an.span, byDay: an.byDay.length,
        emptyTail: an.byDay.filter((x: any) => x.n === 0).length,
        calcSpan: Math.round(span),
        burn: an.burn, spend: an.spend, income: an.income
      };
    });
    /* El botón dice cinco meses, y cinco meses calendario no son 150 días:
       siete de los doce meses tienen 31. Lo que la app tiene que reportar es
       el largo real. */
    expect(w.days, 'la etiqueta de la ventana sigue siendo 5 M').toBe(150);
    expect(w.span, 'el largo real es el de la ventana de calendario').toBe(w.calcSpan);
    expect(w.span, 'cinco meses de calendario no son 150 días').toBeLessThan(150);
    /* Las columnas vacías del final eran el síntoma visible: el gráfico
       reservaba días que todavía no pasaron. */
    expect(w.byDay, 'un día por cada día de la ventana').toBe(w.span);
    expect(w.emptyTail, 'ninguna columna reservada para el futuro').toBe(0);
    /* Y la división tiene que usar el largo real, no el pedido. La última
       línea de este test es la que importa: `spend / 150` es lo que la app
       mostraba antes, y tiene que ser un número DISTINTO del que muestra
       ahora — si coincidieran, el cambio no habría movido nada. */
    expect(Math.abs(w.burn - w.spend / w.span)).toBeLessThan(0.01);
    const before = w.spend / 150;
    expect(Math.abs(w.burn - before), 'el gasto diario cambió al usar el largo real').toBeGreaterThan(before * 0.1);
  });

  test('14.5 la ventana de un día se multiplica por el largo real, no por el pedido', async ({ page }) => {
    await boot(page);
    const out = await page.evaluate(() => {
      const AV = (window as any).AV;
      AV.TX.days = 150; AV.go('pulso', { top: true });
      const an = AV.AN;
      const el = document.querySelector('#lever-range') as HTMLInputElement;
      el.value = '1000';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      /* El navegador ajusta al paso más cercano, así que el valor real no es
         el que se escribió: la aserción tiene que leerlo de vuelta, o estar
         midiendo el redondeo del control en vez de la fórmula. */
      const actual = +el.value;
      const proj = document.querySelector('#lever-proj')!.textContent || '';
      return { span: an.span, net: an.net, proj, actual };
    });
    /* $1.000 por día durante la ventana real. Con 150 en vez de 126 el
       número sería 19% más grande: es la diferencia entre una proyección
       defendible y una inflada. */
    expect(Math.abs(num(out.proj) - (out.net + out.actual * out.span))).toBeLessThan(2);
    expect(Math.abs(num(out.proj) - (out.net + out.actual * 150)), 'con 150 días sería distinto').toBeGreaterThan(1000);
  });

  test('14.6 sin ingresos la palanca se desactiva y lo dice', async ({ page }) => {
    await boot(page);
    const out = await page.evaluate(() => {
      const AV = (window as any).AV;
      /* Un extracto de dos semanas sin un solo ingreso: sin punto de
         equilibrio no hay decisión que tomar con esta palanca. */
      AV.TX.txns = AV.TX.txns.filter((t: any) => t.amt < 0).slice(-40);
      AV.TX.loaded = true;
      AV.go('pulso', { top: true });
      return { say: document.querySelector('#lever-say')!.textContent || '' };
    });
    expect(out.say).toContain('equilibrio');
    expect(out.say.toLowerCase()).not.toContain('nan');
    expect(out.say.toLowerCase()).not.toContain('infinity');
  });

  test('14.7 el origen de la escala está marcado en el control', async () => {
    const css = await import('node:fs/promises').then(fs => fs.readFile(ROOT + 'src/styles/views.css', 'utf8'));
    const block = css.slice(css.indexOf('#lever-range{'), css.indexOf('#lever-range{') + 700);
    /* Un control bipolar sin su origen marcado es una escala de dos
       direcciones que se lee como una sola. */
    expect(block).toMatch(/background-position:\s*center/);
    expect(block).toMatch(/var\(--accent\)/);
    expect(block).toMatch(/var\(--neg\)/);
  });
});
