'use strict';
// The app screen (what opens when you tap the widget), driven in a real
// browser: Scriptable's WebView is backed by a Playwright page, the rest by
// the simulator. Skipped when Playwright isn't installed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { run } = require('./scriptable-sim.js');

let chromium = null;
try { ({ chromium } = require('playwright')); } catch (e) { /* optional */ }

const BG = "const app = importModule('openintake-app')\nScript.setShortcutOutput(await app.shortcutText(args.shortcutParameter))";
const say = (root, text) => run({ root, code: BG, config: { runsInApp: false }, args: { shortcutParameter: text } }).then(r => r.output);
const dbAt = root => JSON.parse(fs.readFileSync(path.join(root, 'OpenIntake', 'db.json'), 'utf8'));
const SHOTS = process.env.OI_SHOTS;   // folder for screenshots, if set

// Opens the app screen; returns { page, close, done }.
async function openApp(browser, root, scheme) {
  const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: SHOTS ? 3 : 1, colorScheme: scheme || 'light', hasTouch: true });
  let page, closeIt;
  const ready = new Promise(res => { page = null; closeIt = res; });
  let gotPage;
  const pageP = new Promise(res => { gotPage = res; });
  const done = run({ root, code: "const app = importModule('openintake-app')\nawait app.appView()", newPage: () => ctx.newPage(), onWebView: p => gotPage(p), webViewClosed: ready });
  page = await pageP;
  await page.waitForSelector('.ring');
  return { page, close: async () => { closeIt(); await done; await ctx.close(); } };
}
const shot = async (page, name) => { if (SHOTS) await page.waitForTimeout(350), await page.screenshot({ path: path.join(SHOTS, name + '.png') }); };
const toast = page => page.waitForSelector('.toast.on').then(t => t.innerText());
const idle = page => page.waitForSelector('#busy:not(.on)', { state: 'attached' });

test('app screen: log, undo, edit, delete, goals, foods, history', { skip: !chromium }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oi-'));
  await say(root, 'two eggs and a banana for breakfast');
  await say(root, 'a burrito, about 700 calories');
  const browser = await chromium.launch();
  try {
    const { page, close } = await openApp(browser, root);
    const body = await page.innerText('#view');
    assert.match(body, /Today/);
    assert.match(body, /948/);                       // 143 + 105 + 700 in the ring
    assert.match(body, /Breakfast/i);
    assert.match(body, /Egg \(whole, raw\)/);
    await shot(page, '1-today');

    // Type a food: logged, toast with Undo, then undo it.
    await page.fill('#cmd', 'a banana');
    await page.press('#cmd', 'Enter');
    assert.match(await toast(page), /^1 medium Banana · 105 kcal/);
    assert.equal(dbAt(root).entries.filter(e => !e.deleted).length, 4);
    await page.click('.toast [data-act=undo]');
    assert.match(await toast(page), /^Removed 1 medium Banana/);
    assert.equal(dbAt(root).entries.filter(e => !e.deleted).length, 3);

    // Tap the eggs: change the amount to 3.
    const eggId = dbAt(root).entries.find(e => /Egg/.test(e.name)).id;
    await page.click(`[data-entry="${eggId}"]`);
    await page.waitForSelector('.sheet.on #amt');
    await shot(page, '2-entry');
    await page.click('[data-step="1"]');
    assert.equal(await page.inputValue('#amt'), '3');
    await page.click('[data-act=edit]');
    await idle(page);
    assert.equal(dbAt(root).entries.find(e => e.id === eggId).amount, 3);

    // Delete the burrito; it stays listed, struck through, and can be restored.
    const burrito = dbAt(root).entries.find(e => /Burrito/.test(e.name)).id;
    await page.click(`[data-entry="${burrito}"]`);
    await page.click('.sheet.on [data-act=del]');
    await idle(page);
    assert.ok(dbAt(root).entries.find(e => e.id === burrito).deleted);
    await page.click('[data-toggle=deleted]');
    assert.ok(await page.$(`.row.dead[data-entry="${burrito}"]`));

    // Goals.
    await page.click('[data-tab=settings]');
    await page.fill('#gk', '2200');
    await page.press('#gk', 'Tab');            // goals save as you leave the field, like iOS Settings
    await idle(page);
    await page.fill('#gp', '150');
    await page.press('#gp', 'Tab');
    await idle(page);
    assert.deepEqual(dbAt(root).settings.goals, { kcal: 2200, protein: 150 });
    await page.click('[data-accent=orange]');
    await idle(page);
    assert.equal(dbAt(root).settings.accent, 'orange');
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()), '#ff9500');
    await page.click('[data-accent=blue]');
    await idle(page);
    await shot(page, '5-settings');
    await page.click('[data-tab=today]');
    assert.match(await page.innerText('.ring'), /of 2,200 kcal/);
    await page.waitForTimeout(4200);   // let toasts go away
    await shot(page, '1b-today-goals');

    // Foods: search a generic food, log it from its sheet.
    await page.click('[data-tab=foods]');
    await page.fill('#search', 'apple');
    await page.waitForSelector('[data-food]');
    const before = dbAt(root).entries.length;
    await page.click('[data-food]');
    await page.waitForSelector('.sheet.on [data-act=logfood]');
    await shot(page, '4-food');
    await page.click('.sheet.on [data-act=logfood]');
    assert.match(await toast(page), /kcal/);
    assert.equal(dbAt(root).entries.length, before + 1);

    // History: today is listed with its total; tapping it opens that day.
    await page.click('[data-tab=history]');
    assert.match(await page.innerText('#view'), /days logged/);
    await shot(page, '3-history');
    await page.click('[data-day][data-go=today]');
    await page.waitForSelector('.ring');

    // Previous day, then "which one?" sheet from a typed command.
    await page.click('[data-tab=today]');
    await page.fill('#cmd', '200 g chicken breast');
    await page.press('#cmd', 'Enter');
    await page.waitForSelector('.sheet.on [data-opt]');
    assert.match(await page.innerText('.sheet'), /Chicken breast, cooked/);
    await shot(page, '6-which');
    await page.click('.sheet.on [data-opt="1"]');
    assert.match(await toast(page), /Chicken breast \(cooked\)/);
    await close();
  } finally { await browser.close(); }
});

test('app screen: variants of a scanned product (default, archive with confirm)', { skip: !chromium }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oi-'));
  const reg = (name, kcal) => JSON.stringify({ intent: 'register_food', food: { name, basis: { amount: 1, unit: 'unit' }, nutrients: { kcal, protein: 20, carbs: 22, fat: 8 }, category: 'protein bar' } });
  for (const [n, k] of [['Quest Cookie Bar', 190], ['Barebells Caramel Bar', 200]]) {
    await say(root, 'label: ' + n + '\nProtein 20g');
    await say(root, reg(n, k));
    await say(root, 'yes');
  }
  await say(root, 'when I say my bar I mean quest cookie bar');
  const browser = await chromium.launch();
  try {
    const { page, close } = await openApp(browser, root, 'dark');
    await page.click('[data-tab=foods]');
    const txt = await page.innerText('#view');
    assert.match(txt, /protein bar/i);
    assert.match(txt, /Quest Cookie Bar/);
    assert.match(txt, /Nicknames/i);
    await shot(page, '7-foods-dark');
    const db = dbAt(root);
    const barebells = Object.values(db.foods).find(f => /Barebells/.test(f.name));
    await page.click(`[data-food="${barebells.id}"]`);
    const def = await page.$('.sheet.on [data-act=default]');
    if (def) { await def.click(); await idle(page); }
    assert.equal(dbAt(root).defaults['protein bar'], barebells.id);
    await page.click('#scrim');
    const quest = Object.values(db.foods).find(f => /Quest/.test(f.name));
    await page.click(`[data-food="${quest.id}"]`);
    await page.click('.sheet.on [data-act=archive]');
    await page.waitForSelector('.sheet.on [data-opt="0"]');
    assert.match(await page.innerText('.sheet'), /Archive Quest Cookie Bar\?/);
    await page.click('.sheet.on [data-opt="0"]');
    await idle(page);
    assert.ok(dbAt(root).foods[quest.id].archived);
    await page.waitForSelector(`.row.dead[data-food="${quest.id}"]`);
    await close();
  } finally { await browser.close(); }
});

test('app screen shows today even if Scriptable cannot update the page', { skip: !chromium }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oi-'));
  await say(root, 'two eggs');
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 393, height: 852 } });
    let page; const got = new Promise(r => { page = r; });
    let closeIt; const closed = new Promise(r => { closeIt = r; });
    const done = run({ root, code: "const app = importModule('openintake-app')\nawait app.appView()", brokenEval: true,
      newPage: () => ctx.newPage(), onWebView: p => page(p), webViewClosed: closed });
    const p = await got;
    await p.waitForSelector('.ring');
    assert.match(await p.innerText('.ring'), /143/);
    closeIt(); await done; await ctx.close();
  } finally { await browser.close(); }
});

test('a broken page shows the error instead of a blank screen', { skip: !chromium }, async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const html = fs.readFileSync(path.join(__dirname, '..', 'scriptable', 'ui', 'app.html'), 'utf8').replace('/*BOOT*/', 'window.__boot = { day: null };');
    await page.setContent(html);
    assert.match(await page.innerText('#view'), /Something went wrong[\s\S]*screenshot/);
  } finally { await browser.close(); }
});
