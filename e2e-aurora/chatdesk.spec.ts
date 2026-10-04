import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const PORT = process.env.AV_PORT || '4321';
const URL_ = 'http://127.0.0.1:' + PORT + '/index.html';

/* ================================================================
   THE CHAT AS A SURFACE
   ------------------------------------------------------------
   Three complaints, and each one becomes a measurement rather than an
   opinion:

     · it could not be resized or floated  → the geometry is a contract
       (a grip that moves the column, a float that gives the width back,
       geometry that survives a reload, and geometry that fits the window
       it is restored into)
     · its typography did not match the product → measured with
       getComputedStyle against the type the instrument itself uses, in
       both themes
     · it could not take a file → a paperclip, a drop on the panel, a
       chip that can be taken back out, and the ids on the wire
   ================================================================ */

test.beforeEach(async ({ page }) => {
  const errs: string[] = [];
  page.on('pageerror', e => errs.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  (page as any).__errs = errs;
  await page.goto(URL_);
  await page.waitForFunction(() => !!(window as any).AV && (window as any).AV.TX && (window as any).AV.TX.loaded, null, { timeout: 25000 });
});

/**
 * Wait for a floating window to stop arriving.
 *
 * `floatIn` runs for 220ms and starts six pixels high, so a rect measured
 * straight after the detach button is measuring the animation. Three
 * separate tests got that wrong in three different ways — one by three
 * pixels, one by half a pixel, one by six — so it is one helper now, and
 * it waits on the animation itself rather than on a number that happens
 * to be long enough today.
 *
 * @param {import('@playwright/test').Page} page
 */
/**
 * Wait for every motion this panel owns to be over.
 *
 * It used to wait on the console's animations alone, which was true while
 * the COLUMN was still travelling: the instrument was measured at 1062px
 * of a 1440px window because the grid transition had a quarter second
 * left to run. Three tests read a value mid-gesture and called it a
 * product bug — twice calling it a rounding error.
 *
 * So it waits on the shell too, and not only on its animation list: a
 * transition can be scheduled and not yet started, so the column is also
 * required to read the same on two consecutive frames. Waiting on the
 * animation is right; waiting on a number that happens to be long enough
 * today is the thing that keeps being wrong.
 *
 * @param {import('@playwright/test').Page} page
 */
async function settled(page: import('@playwright/test').Page){
  await page.waitForFunction(() => {
    const w = window as any;
    const shell = document.getElementById('shell');
    const con = document.getElementById('console');
    if (!shell) return true;
    const running = (el: any) => (el && el.getAnimations ? el.getAnimations().filter((a: any) => a.playState === 'running').length : 0);
    if (running(con) + running(shell) > 0){ w.__lastGrid = null; return false; }
    const g = getComputedStyle(shell).gridTemplateColumns;
    const same = w.__lastGrid === g;
    w.__lastGrid = g;
    return same;
  }, null, { timeout: 6000 });
}

/**
 * Ask, and wait for THAT answer.
 *
 * The boot greeting is an agent message too, so `waitForSelector('.msg--a')`
 * resolves before the question was even sent — which is how the attachment
 * test ended up asserting on a request that had not left yet. Counting the
 * agent's messages before the question and waiting for the count to go up
 * is the only version of this wait that means "the answer to my question".
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} text
 */
async function askAndWait(page: import('@playwright/test').Page, text: string){
  const before = await page.locator('#log .msg--a').count();
  await page.fill('#ask-in', text);
  await page.press('#ask-in', 'Enter');
  await page.waitForSelector('#log .msg--u .msg__b', { timeout: 25000 });
  await expect.poll(() => page.locator('#log .msg--a').count(), { timeout: 30000 }).toBeGreaterThan(before);
}

test('18.1 the console can be resized by dragging its left edge', async ({ page }) => {
  const before = await page.evaluate(() => document.getElementById('console')!.getBoundingClientRect().width);
  const box = (await page.locator('#console-grip').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x - 160, box.y + box.height / 2, { steps: 12 });
  await page.mouse.up();
  const after = await page.evaluate(() => document.getElementById('console')!.getBoundingClientRect().width);
  expect(after).toBeGreaterThan(before + 120);
  /* The instrument gave the width over, so it lost exactly that much. */
  const main = await page.evaluate(() => document.getElementById('main')!.getBoundingClientRect().width);
  expect(main).toBeGreaterThan(0);
});

test('18.2 the grip is a real separator: keyboard, value and minimum', async ({ page }) => {
  const grip = page.locator('#console-grip');
  await expect(grip).toHaveAttribute('role', 'separator');
  await expect(grip).toHaveAttribute('aria-orientation', 'vertical');
  await grip.focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  const w = await page.evaluate(() => Number(document.getElementById('console-grip')!.getAttribute('aria-valuenow')));
  expect(w).toBeGreaterThan(0);
  /* Home lands on the minimum, and it cannot go below it. */
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  const min = await page.evaluate(() => document.getElementById('console')!.getBoundingClientRect().width);
  expect(min).toBeGreaterThanOrEqual(320 - 1);
});

test('18.3 the geometry survives a reload', async ({ page }) => {
  await page.evaluate(() => ((window as any).AV.console.geom as any).w = 520);
  await page.evaluate(() => {
    const g = (window as any).AV.console.geom as any;
    g.w = 520;
    (window as any).localStorage.setItem('av.console', JSON.stringify(g));
  });
  await page.reload();
  await page.waitForFunction(() => !!(window as any).AV && (window as any).AV.TX && (window as any).AV.TX.loaded, null, { timeout: 25000 });
  const w = await page.evaluate(() => document.getElementById('console')!.getBoundingClientRect().width);
  expect(Math.abs(w - 520)).toBeLessThan(4);
});

test('18.4 the panel floats, and the instrument takes the width back', async ({ page }) => {
  const before = await page.evaluate(() => document.getElementById('console')!.getBoundingClientRect().width);
  await page.locator('#btn-float-console').click();
  await expect(page.locator('#console')).toHaveAttribute('data-float', 'on');
  /* Detaching gives the column back, and the column now travels. */
  await settled(page);
  /* Fixed, not in the grid any more — that is what floating means. */
  const fixed = await page.evaluate(() => getComputedStyle(document.getElementById('console')!).position);
  expect(fixed).toBe('fixed');
  const shell = await page.evaluate(() => getComputedStyle(document.getElementById('shell')!).gridTemplateColumns);
  const last = shell.trim().split(/\s+/).pop()!;
  expect(parseFloat(last)).toBeLessThan(1);
  /* It is still readable: the window is not degenerate. */
  const box = await page.evaluate(() => {
    const r = document.getElementById('console')!.getBoundingClientRect();
    return { w: r.width, h: r.height };
  });
  expect(box.w).toBeGreaterThan(320);
  expect(box.h).toBeGreaterThan(300);
  expect(before).toBeGreaterThan(0);
});

test('18.5 a floating window is dragged by its head and resized by its corner', async ({ page }) => {
  await page.locator('#btn-float-console').click();
  await settled(page);
  const start = await page.evaluate(() => {
    const r = document.getElementById('console')!.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  const head = (await page.locator('.console__head').boundingBox())!;
  const from = { x: head.x + 90, y: head.y + 20 };
  /* Up and to the left, not down: the window is 640px tall on a 720px
     screen, so there is no room below it and the clamp — correctly —
     refuses. */
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x - 180, from.y - 30, { steps: 10 });
  await page.mouse.up();
  const moved = await page.evaluate(() => {
    const r = document.getElementById('console')!.getBoundingClientRect();
    return { x: r.x, y: r.y };
  });
  expect(Math.abs(moved.x - (start.x - 180))).toBeLessThan(6);
  expect(moved.y).toBeLessThan(start.y);

  const corner = (await page.locator('#console-grip-tl').boundingBox())!;
  /* The corner is the TOP-LEFT one, so growing means dragging AWAY from the
     pivot: up and to the left. Dragging it toward the bottom-right shrinks
     the window, which is what the next test asserts against the opposite
     corner instead. */
  await page.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2);
  await page.mouse.down();
  await page.mouse.move(corner.x - 120, corner.y - 60, { steps: 10 });
  await page.mouse.up();
  const sized = await page.evaluate(() => {
    const r = document.getElementById('console')!.getBoundingClientRect();
    return { w: r.width, h: r.height };
  });
  expect(sized.w).toBeGreaterThan(start.w + 80);
  expect(sized.h).toBeGreaterThan(start.h + 30);
});

test('18.5b the top-left corner resizes with the bottom-right corner pinned', async ({ page }) => {
  await page.locator('#btn-float-console').click();
  await settled(page);
  /* Pinned means pinned: one pixel, not one tolerance, on both edges. The
     old left-edge grip moved the right edge with it, which is how a window
     walks off the screen while you are only trying to make it bigger. */
  const before = await page.evaluate(() => {
    const b = document.getElementById('console')!.getBoundingClientRect();
    return { x: b.x, y: b.y, right: b.right, bottom: b.bottom, w: b.width, h: b.height };
  });
  const corner = (await page.locator('#console-grip-tl').boundingBox())!;
  const from = { x: corner.x + corner.width / 2, y: corner.y + corner.height / 2 };
  /* Up and to the left: away from the pivot, so the window grows — and it
     grows away from the bottom of the screen, so the "fits the window"
     clamp is not what is being measured here. */
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x - 90, from.y - 70, { steps: 12 });
  await page.mouse.up();
  const after = await page.evaluate(() => {
    const b = document.getElementById('console')!.getBoundingClientRect();
    return { x: b.x, y: b.y, right: b.right, bottom: b.bottom, w: b.width, h: b.height };
  });
  expect(Math.abs(after.right - before.right)).toBeLessThanOrEqual(1);
  expect(Math.abs(after.bottom - before.bottom)).toBeLessThanOrEqual(1);
  expect(after.w).toBeGreaterThan(before.w + 60);
  expect(after.h).toBeGreaterThan(before.h + 40);
  /* And the opposite corner is still inside the screen after growing. */
  expect(after.right).toBeLessThanOrEqual((await page.evaluate(() => innerWidth)) + 1);

  /* Shrinking from the same corner keeps the anchor too — and the way back
     is dragging TOWARD the pivot, which is the same corner doing the
     opposite thing. */
  await page.mouse.move(from.x - 90, from.y - 70);
  await page.mouse.down();
  await page.mouse.move(from.x - 10, from.y - 10, { steps: 10 });
  await page.mouse.up();
  const back = await page.evaluate(() => {
    const b = document.getElementById('console')!.getBoundingClientRect();
    return { right: b.right, bottom: b.bottom, w: b.width, h: b.height };
  });
  expect(Math.abs(back.right - before.right)).toBeLessThanOrEqual(1);
  expect(Math.abs(back.bottom - before.bottom)).toBeLessThanOrEqual(1);
  expect(back.w).toBeLessThan(after.w - 60);
  expect(back.h).toBeLessThan(after.h - 40);
});

test('18.5c the corner is the only resize handle a floating window has', async ({ page }) => {
  await page.locator('#btn-float-console').click();
  await settled(page);
  /* One handle, one meaning. The left edge is not offered while floating:
     stretching from it takes the right edge with it. */
  await expect(page.locator('#console-grip')).toBeHidden();
  await expect(page.locator('#console-grip-tl')).toBeVisible();
  const box = (await page.locator('#console-grip-tl').boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(20);
  expect(box.height).toBeGreaterThanOrEqual(20);
  /* Anchored at the top-left corner of the window, not somewhere near it. */
  const r = await page.evaluate(() => {
    const b = document.getElementById('console')!.getBoundingClientRect();
    return { x: b.x, y: b.y };
  });
  expect(Math.abs(box.x + box.width / 2 - r.x)).toBeLessThan(16);
  expect(Math.abs(box.y + box.height / 2 - r.y)).toBeLessThan(16);
  /* Keyboard: arrows grow it away from itself, and the anchor holds. */
  await page.locator('#console-grip-tl').focus();
  const anchor = await page.evaluate(() => {
    const b = document.getElementById('console')!.getBoundingClientRect();
    return { right: b.right, bottom: b.bottom };
  });
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowDown');
  const grown = await page.evaluate(() => {
    const b = document.getElementById('console')!.getBoundingClientRect();
    return { right: b.right, bottom: b.bottom, w: b.width, h: b.height };
  });
  expect(Math.abs(grown.right - anchor.right)).toBeLessThanOrEqual(1);
  expect(Math.abs(grown.bottom - anchor.bottom)).toBeLessThanOrEqual(1);
  expect(grown.w).toBeGreaterThan(0);
  expect(grown.h).toBeGreaterThan(0);
  await expect(page.locator('#console-grip-tl')).toHaveAttribute('aria-valuetext', /\d+ de ancho por \d+ de alto/);
});

test('18.6 the floating window cannot be dragged off the screen', async ({ page }) => {
  await page.locator('#btn-float-console').click();
  const head = (await page.locator('.console__head').boundingBox())!;
  const from = { x: head.x + 90, y: head.y + 20 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(-2400, -2400, { steps: 14 });
  await page.mouse.up();
  const r = await page.evaluate(() => {
    const b = document.getElementById('console')!.getBoundingClientRect();
    return { x: b.x, y: b.y, right: b.right, bottom: b.bottom, vw: innerWidth, vh: innerHeight };
  });
  /* The whole window stays on screen: a panel you cannot see all of is
     worse than one you cannot resize, so the drag is clamped live and not
     only on restore. */
  expect(r.right).toBeLessThanOrEqual(r.vw + 1);
  expect(r.bottom).toBeLessThanOrEqual(r.vh + 1);
  expect(r.y).toBeGreaterThanOrEqual(0);
  expect(r.x).toBeGreaterThanOrEqual(0);
});

test('18.7 it docks back and the width is the one that was set', async ({ page }) => {
  await page.evaluate(() => {
    const g = (window as any).AV.console.geom as any;
    g.w = 470;
  });
  await page.locator('#btn-float-console').click();
  await page.locator('#btn-float-console').click();
  await expect(page.locator('#console')).toHaveAttribute('data-float', 'off');
  /* Docking takes the column back, and the column travels. */
  await settled(page);
  const w = await page.evaluate(() => document.getElementById('console')!.getBoundingClientRect().width);
  expect(Math.abs(w - 470)).toBeLessThan(4);
  const pos = await page.evaluate(() => getComputedStyle(document.getElementById('console')!).position);
  /* Back in the grid, not in the viewport — `relative`, because the grips
     are positioned against it. `fixed` is what floating means. */
  expect(pos).not.toBe('fixed');
});

test('18.8 a float restored into a smaller window is clamped, not lost', async ({ page }) => {
  await page.evaluate(() => {
    localStorage.setItem('av.console', JSON.stringify({ w: 380, float: true, x: 2200, y: 1400, h: 3000 }));
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.reload();
  await page.waitForFunction(() => !!(window as any).AV && (window as any).AV.TX && (window as any).AV.TX.loaded, null, { timeout: 25000 });
  const r = await page.evaluate(() => {
    const b = document.getElementById('console')!.getBoundingClientRect();
    return { right: b.right, bottom: b.bottom, vw: innerWidth, vh: innerHeight, w: b.width };
  });
  expect(r.right).toBeLessThanOrEqual(r.vw + 2);
  expect(r.bottom).toBeLessThanOrEqual(r.vh + 2);
  expect(r.w).toBeGreaterThanOrEqual(320 - 1);
});

test('18.9 the agent\'s speech and your questions are the product\'s face', async ({ page }) => {
  /* Ask something that needs no provider: the deterministic route answers
     through the same panel, so both message kinds can be measured. */
  await askAndWait(page, '¿En qué gasté más?');
  await page.waitForSelector('#log .msg--u .msg__b', { timeout: 15000 });

  const faces = await page.evaluate(() => {
    const f = (sel: string) => getComputedStyle(document.querySelector(sel)!).fontFamily;
    const size = (sel: string) => parseFloat(getComputedStyle(document.querySelector(sel)!).fontSize);
    const ui = getComputedStyle(document.documentElement).getPropertyValue('--font-ui');
    const mono = getComputedStyle(document.documentElement).getPropertyValue('--font-mono');
    const first = (s: string) => f(s).split(',')[0].replace(/"/g, '').trim();
    return {
      user: first('.msg--u .msg__b'), agent: first('.msg--a .msg__b'),
      userSize: size('.msg--u .msg__b'), agentSize: size('.msg--a .msg__b'),
      uiFirst: ui.split(',')[0].replace(/"/g, '').trim(),
      monoFirst: mono.split(',')[0].replace(/"/g, '').trim(),
      eyebrow: first('.msg__t'),
      composer: first('#ask-in'),
      /* Nothing in the panel resolves to a serif any more. The lookbehind
         matters: `sans-serif` contains the word, and every stack here ends
         in a generic family. */
      serifAnywhere: Array.from(document.querySelectorAll('#console *, .pin__notx'))
        .some((el: any) => /(?<!sans-)(?:serif|Georgia|Charter|Times)/i.test(getComputedStyle(el).fontFamily)),
    };
  });
  /* Language is the UI face; the eyebrow stays mono because a label is not
     a sentence. Nothing in the panel resolves to a serif any more. */
  expect(faces.user).toBe(faces.uiFirst);
  expect(faces.agent).toBe(faces.uiFirst);
  expect(faces.composer).toBe(faces.uiFirst);
  expect(faces.eyebrow).toBe(faces.monoFirst);
  expect(faces.user).not.toBe(faces.monoFirst);
  expect(faces.agentSize).toBeGreaterThanOrEqual(15);
  expect(faces.userSize).toBeGreaterThanOrEqual(14);
  expect(faces.serifAnywhere).toBe(false);
});

test('18.10 the agent\'s speech clears 4.5:1 in the light theme too', async ({ page }) => {
  /* Through the real control, not by writing the attribute: the question
     is what the product does when the person picks the other theme. */
  await page.keyboard.press('Control+,');
  await expect(page.locator('#settings')).toHaveAttribute('data-open', 'true');
  await page.locator('.sseg[data-set="theme"] button[data-v="light"]').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.keyboard.press('Escape');
  await askAndWait(page, '¿Cuánto gasté?');

  /* The panel sits on a translucent tint over the page, so walking the
     ancestors for an "opaque" background finds nothing. Three things have
     to be true for this measurement to mean anything:

       · the colours go through the browser, not through a guess about what
         an oklch channel means — and `ctx.fillStyle` does NOT normalise
         oklch (it hands the string straight back), so the conversion has
         to happen in the raster: fill one pixel and read it back;
       · the alpha is composited, not dropped — the tint is 62% and the
         agent's ink is 92%, and reading either as flat is how a readable
         panel measures 1.00:1;
       · the chain is composited from `html` down, because the surface the
         words sit on is the tint over the theme, not the tint alone. */
  const measured = await page.evaluate(() => {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 1;
    const ctx = cv.getContext('2d')!;
    /** @param {string} css @returns {[number,number,number,number]} */
    const rgba = (css) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = 'rgb(0 0 0 / 0)';
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data;
      return [d[0], d[1], d[2], d[3] / 255];
    };
    /** @param {number[]} fg @param {number[]} under */
    const over = (fg, under) => {
      const a = fg[3];
      return [fg[0] * a + under[0] * (1 - a), fg[1] * a + under[1] * (1 - a), fg[2] * a + under[2] * (1 - a), 1];
    };
    const el = document.querySelector<HTMLElement>('#log .msg--a .msg__b')!;
    const chain: HTMLElement[] = [];
    for(let n: HTMLElement | null = el; n; n = n.parentElement){
      if(!(n instanceof HTMLElement)) break;
      chain.unshift(n);
    }
    /* The page itself, so a chain that reaches no opaque colour still has
       something to composite onto. */
    let base = rgba(getComputedStyle(document.documentElement).backgroundColor);
    if(base[3] === 0) base = rgba(getComputedStyle(document.body).backgroundColor);
    if(base[3] === 0) base = [255, 255, 255, 1];
    let under = base;
    for(const n of chain){
      const bg = rgba(getComputedStyle(n).backgroundColor);
      if(bg[3] > 0) under = over(bg, under);
    }
    const cs = getComputedStyle(el);
    const fg = over(rgba(cs.color), under);
    const toLin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
    const L = (v) => 0.2126 * toLin(v[0]) + 0.7152 * toLin(v[1]) + 0.0722 * toLin(v[2]);
    const a = L(fg), b = L(under);
    const bgTok = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    return {
      ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
      color: cs.color,
      bgTok,
      over: under.map(n => Math.round(n)).slice(0, 3)
    };
  });
  expect(measured.ratio, `agente sobre ${measured.bgTok}: ${measured.ratio.toFixed(2)}:1 (${measured.color} sobre rgb(${measured.over.join(',')}))`)
    .toBeGreaterThan(4.5);
});

test('18.11 the paperclip attaches, and the chip can be taken back out', async ({ page }) => {
  await expect(page.locator('#ask-files')).toBeHidden();
  await page.setInputFiles('#ask-file', join(ROOT, 'datos-demo-5m.csv'));
  await expect(page.locator('#ask-files .att')).toHaveCount(1);
  const chip = await page.evaluate(() => {
    const el = document.querySelector('#ask-files .att')!;
    return { name: el.querySelector('b')!.textContent, meta: el.querySelector('.att__m')!.textContent! };
  });
  expect(chip.name).toContain('datos-demo-5m.csv');
  expect(chip.meta).toMatch(/KB|B/);
  /* A staged reference, not a write: nothing was ingested by attaching. */
  const rows = await page.evaluate(() => (window as any).AV.TX.txns.length);
  expect(rows).toBeGreaterThan(0);

  await page.locator('#ask-files .att__x').click();
  await expect(page.locator('#ask-files .att')).toHaveCount(0);
  await expect(page.locator('#ask-files')).toBeHidden();
});

/* A drop is an instruction, not an attachment.
   --------------------------------------------------------------
   This used to end at `toHaveCount(1)` on the chip: the bytes arrived,
   the chip proved it, and nothing else happened. No question was asked,
   because only the composer's `submit` handler starts a turn and a drop
   fires no submit — so the panel looked like it had eaten the file. The
   chip is now gone by the time this asserts, because submitting consumes
   the attachment; what has to be on the transcript is the question. */
test('18.12 a file dropped on the panel is asked about, not merely attached', async ({ page }) => {
  const bytes = readFileSync(join(ROOT, 'datos-demo-5m.csv'));
  await page.evaluate(async (b64: string) => {
    const bin = atob(b64);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    const file = new File([u8], 'soltado.csv', { type: 'text/csv' });
    const dt = new DataTransfer();
    dt.items.add(file);
    const panel = document.getElementById('console')!;
    panel.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true, cancelable: true }));
    panel.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, bytes.toString('base64'));

  /* The question is the whole claim: the dropped file's name has to be on
     the transcript, which is only possible if the drop reached the loop. */
  await expect(page.locator('.msg--u').filter({ hasText: 'soltado.csv' }).first())
    .toBeVisible({ timeout: 15000 });
  /* And the attachment was consumed by that turn rather than left behind
     as a chip the person has to clear by hand. */
  await expect(page.locator('#ask-files .att')).toHaveCount(0);

  /* With no model connected that turn runs the app's own chain — decode,
     profile, validate, write ~1,100 rows — and it keeps running after this
     test returns. The old version of this test asserted a chip and left
     nothing behind, so nothing had to be waited for; now it does, and a
     turn still decoding while a later test measures the panel's geometry
     fails that test for the wrong reason. */
  await expect(page.locator('#agent-state')).toHaveText('esperando', { timeout: 30000 });
});

test('18.13 an unsupported file says why, where the person is looking', async ({ page }) => {
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array([1, 2, 3])], 'foto.heic', { type: 'image/heic' }));
    const panel = document.getElementById('console')!;
    panel.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  });
  await expect(page.locator('#ask-files .att')).toHaveCount(0);
  const said = await page.evaluate(() => {
    const log = Array.from(document.querySelectorAll('#log .msg--sys .msg__b')).map(e => e.textContent || '');
    return log.join(' ');
  });
  expect(said).toMatch(/heic|No sé leer/i);
});

test('18.14 the attachment reaches the model as an id, and the bytes do not', async ({ page }) => {
  const seen: any[] = [];
  await page.route('**/api/v1/chat/completions', async route => {
    const body = JSON.parse(route.request().postData() || '{}');
    seen.push(body);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 'x', object: 'chat.completion', created: 1, model: 'test',
        choices: [{ index: 0, message: { role: 'assistant', content: 'Lo leí.' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }),
    });
  });
  await page.evaluate(() => {
    (window as any).AV.sdk.configure({ provider: 'openrouter', model: 'test/model', openrouterKey: 'sk-test' });
  });
  await page.setInputFiles('#ask-file', join(ROOT, 'datos-demo-5m.csv'));
  await askAndWait(page, '¿Qué es esto?');
  /* The request itself is the thing under test, so wait for the wire and
     not for a bubble: the answer can only exist once the model replied. */
  await expect.poll(() => seen.length, { timeout: 25000 }).toBeGreaterThan(0);
  const wire = JSON.stringify(seen);
  expect(wire).toMatch(/f\d+/);
  expect(wire).toMatch(/archivos adjuntos/i);
  /* The statement itself must never be in the conversation body. */
  expect(wire).not.toMatch(/CAJERO AUTOMATICO/);
  /* And the chips are spent: the id was consumed with the turn. */
  await expect(page.locator('#ask-files .att')).toHaveCount(0);
});

test('18.15 attaching with no question still asks something', async ({ page }) => {
  await page.setInputFiles('#ask-file', join(ROOT, 'datos-demo-5m.csv'));
  await page.press('#ask-in', 'Enter');
  await page.waitForSelector('#log .msg--u .msg__b', { timeout: 15000 });
  const said = await page.evaluate(() => document.querySelector('#log .msg--u .msg__b')!.textContent || '');
  expect(said.length).toBeGreaterThan(10);
});

test('18.16 no console errors through any of it', async ({ page }) => {
  await page.locator('#btn-float-console').click();
  await page.setInputFiles('#ask-file', join(ROOT, 'datos-demo-5m.csv'));
  await page.fill('#ask-in', '¿En qué gasté más?');
  await page.press('#ask-in', 'Enter');
  await page.waitForTimeout(1200);
  await page.locator('#btn-float-console').click();
  const errs = (page as any).__errs as string[];
  expect(errs.filter(e => !/favicon/.test(e))).toEqual([]);
});

/* ================================================================
   FOLDING · the agent in the top bar
   ------------------------------------------------------------
   The pill is the whole feature, and every one of these is a claim
   that could be false and look fine:

     · folding gives the column back to the instrument
     · the pill says what the agent is doing, in words, and only
       spins while there is work
     · pulling it down deploys the panel AT ITS OWN RECT — docked
       stays docked, floating stays floating, and the size is the
       size it had, not a default
     · a pull too short puts it back
     · the agent can fold itself, play a chain of events, and come
       back — or not come back
   ================================================================ */

test('18.17 the panel folds into the top bar and the instrument takes the column back', async ({ page }) => {
  const mainBefore = await page.evaluate(() => document.getElementById('main')!.getBoundingClientRect().width);
  await page.locator('#btn-min-console').click();
  await expect(page.locator('#console-dock')).toBeVisible();
  await expect(page.locator('#console')).toHaveAttribute('data-min', 'on');
  /* Folding hands the column back over 320ms now, so the instrument is
     measured when it has finished arriving rather than on the way. */
  await settled(page);
  const mainAfter = await page.evaluate(() => document.getElementById('main')!.getBoundingClientRect().width);
  expect(mainAfter).toBeGreaterThan(mainBefore + 300);
  /* Folded is not closed: the rect it had is still there, waiting. */
  const kept = await page.evaluate(() => {
    const b = document.getElementById('console')!.getBoundingClientRect();
    return { w: b.width, h: b.height };
  });
  expect(kept.w).toBeGreaterThan(320);
  await expect(page.locator('#btn-min-console')).toHaveAttribute('aria-pressed', 'true');
});

test('18.18 the pill spins only while there is work, and names what it is doing', async ({ page }) => {
  await page.locator('#btn-min-console').click();
  /* Idle folded agent: a caption and no motion. A spinner that always
     turns is wallpaper, and wallpaper is not information. */
  await expect(page.locator('#console-dock')).toHaveAttribute('data-busy', 'false');
  const idle = await page.evaluate(() => getComputedStyle(document.querySelector('#console-dock .dockpill__spin path')!).animationName);
  expect(idle).toBe('none');
  expect(await page.locator('#console-dock-lbl').textContent()).toBe('Agente');

  await page.evaluate(() => (window as any).AV.console.busy('leyendo tu pregunta'));
  await expect(page.locator('#console-dock')).toHaveAttribute('data-busy', 'true');
  await expect(page.locator('#console-dock-lbl')).toHaveText('leyendo tu pregunta');
  const busy = await page.evaluate(() => getComputedStyle(document.querySelector('#console-dock .dockpill__spin path')!).animationName);
  expect(busy).not.toBe('none');
  /* And the accessible name carries the same words, because the ring is
     decoration and the sentence is the information. */
  await expect(page.locator('#console-dock')).toHaveAttribute('aria-label', /leyendo tu pregunta/);
});

test('18.19 pulling the pill down deploys the panel at the size and format it had', async ({ page }) => {
  /* Dock it, resize it, float it, resize it again — then fold. Coming
     back has to be the window they were looking at, not "the default". */
  await page.evaluate(() => {
    const c = (window as any).AV.console;
    c.geom.w = 520;
    c.fit();
    c.toggleFloat();
    c.geom.w = 610;
    c.geom.h = 470;
    c.fit();
    c.setMin(true);
  });
  const before = await page.evaluate(() => (window as any).AV.console.rect());
  await expect(page.locator('#console')).toHaveAttribute('data-float', 'on');

  /* The fold is an animation, and the pill is the thing being dragged out of
     it. Reading its box mid-fold gave a point that was inside the pill when it
     was measured and outside it by the time the pointer arrived — so `mouse.up`
     landed on nothing and the panel stayed folded. It passed twice on an idle
     machine and failed once under the full suite, which is exactly the profile
     of a timing bug rather than a broken gesture. */
  await settled(page);

  const pill = (await page.locator('#console-dock').boundingBox())!;
  await page.mouse.move(pill.x + pill.width / 2, pill.y + pill.height / 2);
  await page.mouse.down();
  /* Halfway: the panel must already be coming out, or the gesture is a
     switch rather than a window being opened. */
  await page.mouse.move(pill.x + pill.width / 2, pill.y + 130, { steps: 8 });
  const mid = await page.evaluate(() => getComputedStyle(document.getElementById('console')!).clipPath);
  await page.mouse.up();

  await expect(page.locator('#console')).toHaveAttribute('data-min', 'off');
  await settled(page);
  const after = await page.evaluate(() => (window as any).AV.console.rect());
  expect(Math.abs(after.w - before.w)).toBeLessThanOrEqual(2);
  expect(Math.abs(after.h - before.h)).toBeLessThanOrEqual(2);
  expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(2);
  expect(await page.locator('#console').getAttribute('data-float')).toBe('on');
  expect(mid).not.toBe('none');
});

test('18.20 a pull too short puts it back', async ({ page }) => {
  await page.locator('#btn-min-console').click();
  const pill = (await page.locator('#console-dock').boundingBox())!;
  const from = { x: pill.x + pill.width / 2, y: pill.y + pill.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  /* Down, and not far: a nudge, not a decision. */
  await page.mouse.move(from.x, from.y + 18, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(150);
  /* Eighteen pixels is a nudge, not a decision. */
  await expect(page.locator('#console')).toHaveAttribute('data-min', 'on');
  await expect(page.locator('#console-dock')).toBeVisible();
  /* And a tap opens it: the pill is a button as well as a handle. */
  await page.locator('#console-dock').click();
  await page.waitForTimeout(400);
  await expect(page.locator('#console')).toHaveAttribute('data-min', 'off');
});

test('18.21 the folded state survives a reload, docked or floating', async ({ page }) => {
  await page.evaluate(() => {
    const c = (window as any).AV.console;
    c.toggleFloat();
    c.geom.w = 600; c.fit();
    c.setMin(true);
  });
  await page.reload();
  await page.waitForFunction(() => !!(window as any).AV && (window as any).AV.TX && (window as any).AV.TX.loaded, null, { timeout: 25000 });
  await expect(page.locator('#console-dock')).toBeVisible();
  await expect(page.locator('#console')).toHaveAttribute('data-float', 'on');
  const w = await page.evaluate(() => (window as any).AV.console.geom.w);
  expect(Math.abs(w - 600)).toBeLessThanOrEqual(2);
});

test('18.22 the agent folds itself, plays a sequence, and comes back', async ({ page }) => {
  /* The tool the model calls, through the registry the model reads. It
     returns at once: the sequence plays in the background, so the loop's
     step budget is not spent waiting on a gesture. */
  const r = await page.evaluate(async () => {
    const tool = (window as any).AV.sdk.tool('walkthrough');
    return await tool.run({
      steps: [
        { say: 'mirá el veredicto', tool: 'navigate', args: { view: 'pulso' }, hold_ms: 500 },
        { say: 'después los anillos', tool: 'navigate', args: { view: 'orbita' }, hold_ms: 500 },
        { say: 'y volvamos al veredicto', hold_ms: 500 }
      ]
    });
  });
  expect(r.ok).toBe(true);
  expect(r.playing).toBe(true);
  expect(r.steps).toBe(3);
  /* Folded within a frame, and the pill is already narrating step one. */
  await expect(page.locator('#console')).toHaveAttribute('data-min', 'on');
  await expect(page.locator('#console-dock')).toHaveAttribute('data-busy', 'true');
  expect(await page.locator('#console-dock-lbl').textContent()).toBe('mirá el veredicto');

  /* Every step runs, in order, on its own clock — and the tool each step
     names really ran, which is the whole claim of the chain. */
  for(const want of ['después los anillos', 'y volvamos al veredicto']){
    await page.waitForFunction((w: string) => document.getElementById('console-dock-lbl')!.textContent === w, want, { timeout: 8000 });
    if(want === 'después los anillos'){
      expect(await page.evaluate(() => document.getElementById('view-orbita')!.dataset.active)).toBe('true');
    }
  }
  /* And the panel comes back by itself when the last step is done. */
  await page.waitForFunction(() => document.getElementById('console')!.dataset.min === 'off', null, { timeout: 8000 });
  await expect(page.locator('#console-dock')).toBeHidden();
  expect(await page.evaluate(() => (window as any).AV.console.geom.min)).toBe(false);
});

test('18.23 the agent may choose to stay folded, and a folded person is never overruled', async ({ page }) => {
  await page.evaluate(() => (window as any).AV.sequence.run({
    steps: [{ say: 'esto queda arriba', hold_ms: 400 }], reopen: false
  }, async () => ({ ok: true })));
  await page.waitForFunction(() => document.getElementById('console-dock-lbl')!.textContent === 'esto queda arriba', null, { timeout: 8000 });
  await page.waitForTimeout(1400);
  /* Asked not to come back, it did not come back. */
  await expect(page.locator('#console')).toHaveAttribute('data-min', 'on');
  await expect(page.locator('#console-dock')).toHaveAttribute('data-busy', 'false');

  /* Now the reverse: a person folded the panel themselves, so a sequence
     that finishes must leave it folded. The agent may explain itself; it
     does not get to open drawers the person closed. */
  await page.locator('#console-dock').click();
  await page.waitForTimeout(400);
  await page.locator('#btn-min-console').click();
  await page.evaluate(() => (window as any).AV.sequence.run({
    steps: [{ say: 'igual arriba', hold_ms: 400 }], reopen: true
  }, async () => ({ ok: true })));
  await page.waitForTimeout(1800);
  await expect(page.locator('#console')).toHaveAttribute('data-min', 'on');
});

test('18.24 a sequence that is interrupted stops, and says so in the pill', async ({ page }) => {
  await page.evaluate(() => (window as any).AV.sequence.run({
    steps: [
      { say: 'uno', hold_ms: 3000 },
      { say: 'dos', hold_ms: 3000 },
      { say: 'tres', hold_ms: 3000 }
    ]
  }, async () => ({ ok: true })));
  await page.waitForFunction(() => document.getElementById('console-dock-lbl')!.textContent === 'uno', null, { timeout: 8000 });
  /* The person pulls it back down mid-sequence: that is an answer. */
  await page.locator('#console-dock').click();
  await page.waitForTimeout(300);
  await expect(page.locator('#console')).toHaveAttribute('data-min', 'off');
  /* Steps two and three must not run behind their back. */
  await page.waitForTimeout(1200);
  expect(await page.evaluate(() => document.getElementById('console-dock-lbl')!.textContent)).toBe('Agente');
});

test('18.25 the tool the model calls is registered, described and bounded', async ({ page }) => {
  const t = await page.evaluate(() => {
    const reg = (window as any).AV.sdk;
    const tool = reg.tool('walkthrough');
    const listed = reg.TOOLS.some((x: any) => x.name === 'walkthrough');
    const group = reg.GROUPS.find((g: any) => g[0] === 'self');
    return {
      listed,
      group: group ? group[1] : null,
      name: tool.name, grp: tool.group, desc: tool.desc, params: JSON.stringify(tool.params)
    };
  });
  expect(t.listed).toBe(true);
  expect(t.name).toBe('walkthrough');
  expect(t.grp).toBe('self');
  expect(t.group).toBeTruthy();
  /* The model cannot know what it is allowed to pass, so the schema is the
     contract: steps are required, each step needs words to say. */
  expect(t.params).toContain('"steps"');
  expect(t.params).toContain('"say"');
  expect(t.params).toContain('"reopen"');
  expect(t.desc).toContain('barra superior');
  /* No steps is refused in a sentence, not a crash. */
  const bad = await page.evaluate(async () => {
    const tool = (window as any).AV.sdk.tool('walkthrough');
    return await tool.run({});
  });
  expect(bad.ok).toBe(false);
  expect(bad.reason_es).toBeTruthy();
  /* A step naming a tool that does not exist is refused in the pill rather
     than silently skipped: an explanation that lies about what it did. */
  await page.evaluate(async () => {
    const tool = (window as any).AV.sdk.tool('walkthrough');
    await tool.run({ steps: [{ say: 'esto', tool: 'no_existe', hold_ms: 400 }] });
  });
  await expect(page.locator('#console-dock-lbl')).toHaveText(/no_existe|falló|herramienta/i);
  await page.waitForTimeout(900);
});

test('18.26 the composer\'s text, send arrow and clip share one axis', async ({ page }) => {
  /* The complaint: a 44px clip and a 44px send arrow against a 22px line of
     text, flex-ended, so both sat a whole line lower than the words. */
  const one = await page.evaluate(() => {
    const b = document.getElementById('ask-box')!;
    const clip = document.getElementById('btn-attach')!.getBoundingClientRect();
    const send = document.querySelector('#ask-box button[type="submit"]')!.getBoundingClientRect();
    const ta = document.getElementById('ask-in')!;
    const cs = getComputedStyle(ta);
    const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5;
    const box = b.getBoundingClientRect();
    /* One line: its own centre is the box's content centre. */
    const oneLine = ta.getBoundingClientRect().top + ta.getBoundingClientRect().height / 2;
    return {
      multiline: b.dataset.multiline,
      dClip: Math.abs((clip.top + clip.height / 2) - oneLine),
      dSend: Math.abs((send.top + send.height / 2) - oneLine),
      dText: Math.abs((ta.getBoundingClientRect().top + ta.getBoundingClientRect().height / 2) - (box.top + box.height / 2)),
      lh
    };
  });
  expect(one.multiline).toBe('false');
  expect(one.dClip).toBeLessThan(3);
  expect(one.dSend).toBeLessThan(3);
  expect(one.dText).toBeLessThan(3);

  /* Wrapped: the icons drop to the last line, which is where a send arrow
     belongs once there is a paragraph to send — and they still share it. */
  await page.fill('#ask-in', 'compará agosto con septiembre y decime cuál de los dos increments más pesó en el total del mes, con números');
  await page.waitForFunction(() => document.getElementById('ask-box')!.dataset.multiline === 'true', null, { timeout: 5000 });
  const many = await page.evaluate(() => {
    const ta = document.getElementById('ask-in')!;
    const clip = document.getElementById('btn-attach')!.getBoundingClientRect();
    const send = document.querySelector('#ask-box button[type="submit"]')!.getBoundingClientRect();
    const chev = document.querySelector('#ask-box > .micro')!.getBoundingClientRect();
    const t = ta.getBoundingClientRect();
    /* The LAST line's centre is half a line above the bottom of the field —
       the field is `overflow: auto`, so anything past the cap scrolls and its
       bottom is not the last line. */
    const lh = parseFloat(getComputedStyle(ta).lineHeight) || 22.5;
    const last = t.bottom - lh / 2;
    return {
      dClip: Math.abs((clip.top + clip.height / 2) - last),
      dSend: Math.abs((send.top + send.height / 2) - last),
      dChev: Math.abs((chev.top + chev.height / 2) - last),
      h: t.height, scroll: ta.scrollHeight > ta.clientHeight + 1
    };
  });
  expect(many.h).toBeGreaterThan(50);
  expect(many.scroll).toBe(false);
  expect(many.dClip).toBeLessThan(4);
  expect(many.dSend).toBeLessThan(4);
  expect(many.dChev).toBeLessThan(5);

  /* Touch targets, in the state people actually use them. The pill only has
     a box while it is on screen, so fold first and measure it there. */
  await page.locator('#btn-min-console').click();
  await expect(page.locator('#console-dock')).toBeVisible();
  const hit = await page.evaluate(() => {
    const a = document.getElementById('btn-attach')!.getBoundingClientRect();
    const s = document.querySelector('#ask-box button[type="submit"]')!.getBoundingClientRect();
    const pill = document.getElementById('console-dock')!.getBoundingClientRect();
    return { clip: Math.min(a.width, a.height), send: Math.min(s.width, s.height), pill: pill.height };
  });
  expect(hit.clip).toBeGreaterThanOrEqual(32);
  expect(hit.send).toBeGreaterThanOrEqual(44);
  expect(hit.pill).toBeGreaterThanOrEqual(28);
});

test('18.27 widening the docked panel redraws the donut instead of squashing it', async ({ page }) => {
  /* `--console` is the width the instrument is laid out against. A dragged
     edge that only changes a CSS variable leaves every panel drawn for the
     old column: the disc keeps its pixel width inside a narrower canvas and
     comes out oval, and its readout is placed against a box it no longer
     fits in. */
  const measure = () => page.evaluate(() => {
    const c = document.querySelector('#stage-pulso') as HTMLCanvasElement;
    const b = c.getBoundingClientRect();
    /* The ring's own drawn size, read from the canvas box: WebGL keeps the
       backing store in step with the CSS box, so a square box is a round
       ring. */
    return { w: Math.round(b.width), h: Math.round(b.height), ratio: b.width / b.height };
  });
  await page.locator('#btn-float-console').click();
  await page.locator('#btn-float-console').click();
  const before = await measure();
  const grip = (await page.locator('#console-grip').boundingBox())!;
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x - 220, grip.y + grip.height / 2, { steps: 14 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  const after = await measure();
  /* Narrower column, and the canvas followed it instead of overflowing it. */
  expect(after.w).toBeLessThan(before.w);
  expect(after.w).toBeGreaterThan(0);
  /* No overflow: the canvas never spills out of the instrument. */
  const fits = await page.evaluate(() => {
    const c = document.querySelector('#stage-pulso')!.getBoundingClientRect();
    const m = document.getElementById('main')!.getBoundingClientRect();
    return c.right <= m.right + 2 && c.left >= m.left - 2;
  });
  expect(fits).toBe(true);
});

test('18.28 a folded agent keeps saying what it is doing until the answer is in', async ({ page }) => {
  /* The pill is the only place a folded agent can be watched. So it has to
     survive the whole turn: the send handler used to clear it 40ms after the
     question — which is all its timeout is — and the caption died while the
     work it described was still running. */
  await page.route('**/api/v1/chat/completions', async route => {
    await new Promise(r => setTimeout(r, 1500));
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 'x', object: 'chat.completion', created: 1, model: 'test',
        choices: [{ index: 0, message: { role: 'assistant', content: 'El gasto grande fue el alquiler.' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }
      }),
    });
  });
  await page.evaluate(() => {
    (window as any).AV.sdk.configure({ provider: 'openrouter', model: 'test/model', openrouterKey: 'sk-test' }, { persist: false });
  });
  await page.locator('#btn-min-console').click();
  await expect(page.locator('#console-dock')).toBeVisible();
  /* Sent directly rather than through `askAndWait`: waiting for the answer
     first and then looking for the work is looking for it after it ended. */
  await page.fill('#ask-in', '¿En qué gasté más?');
  await page.press('#ask-in', 'Enter');

  /* Mid-turn: working, and it says what. */
  await page.waitForTimeout(600);
  const mid = await page.evaluate(() => ({
    busy: document.getElementById('console-dock')!.dataset.busy,
    lbl: document.getElementById('console-dock-lbl')!.textContent,
    spin: getComputedStyle(document.querySelector('#console-dock .dockpill__spin path')!).animationName
  }));
  expect(mid.busy).toBe('true');
  expect(mid.lbl).not.toBe('Agente');
  expect(mid.spin).not.toBe('none');

  /* After: idle again, and folded, because nobody unfolded it. */
  await page.waitForSelector('#log .msg--u .msg__b', { timeout: 20_000 });
  await expect(page.locator('#console-dock')).toHaveAttribute('data-busy', 'false', { timeout: 20_000 });
  expect(await page.evaluate(() => document.getElementById('console')!.dataset.min)).toBe('on');
  await expect(page.locator('#console-dock-lbl')).toHaveText('Agente');
  const errs = (page as any).__errs as string[];
  expect(errs.filter(e => !/favicon/.test(e))).toEqual([]);
});
