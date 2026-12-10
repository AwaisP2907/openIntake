'use strict';
// End-to-end tests of the Scriptable glue through a simulated environment.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { run, widgetText } = require('./scriptable-sim.js');

const EXAMPLE = fs.readFileSync(path.join(__dirname, '..', 'examples', 'example-db.json'), 'utf8');

function seeded() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oi-'));
  fs.mkdirSync(path.join(root, 'OpenIntake'), { recursive: true });
  fs.writeFileSync(path.join(root, 'OpenIntake', 'db.json'), EXAMPLE);
  return root;
}
const dbAt = root => JSON.parse(fs.readFileSync(path.join(root, 'OpenIntake', 'db.json'), 'utf8'));
const shortcut = (root, param) => run({ root, args: { shortcutParameter: param } }).then(r => r.output);

test('fresh install: empty database, nothing known', async () => {
  const out = await shortcut(undefined, { cmd: 'log', text: 'two protein bars' });
  assert.equal(out.status, 'need_model');
  assert.match(out.prompt, /KNOWN FOODS \(only those that sound relevant\):\n\(none\)/);
});

test('voice log via local parser is saved before success is reported', async () => {
  const root = seeded();
  const out = await shortcut(root, { cmd: 'log', text: '175 grams of chicken' });
  assert.equal(out.status, 'ok');
  assert.match(out.message, /^Logged 175 g Chicken Breast \(289 kcal, 54\.3 g protein\)/);
  assert.equal(dbAt(root).entries.length, 1);
  assert.ok(!fs.existsSync(path.join(root, 'OpenIntake', 'db.tmp.json')));
  assert.ok(fs.existsSync(path.join(root, 'OpenIntake', 'backups')));
});

test('bare text input works as a log command', async () => {
  const root = seeded();
  const out = await shortcut(root, 'two choc bars');
  assert.equal(out.status, 'ok');
});

test('model round trip, then clarification round trip with JSON-string ops', async () => {
  const root = seeded();
  const first = await shortcut(root, { cmd: 'log', text: 'two protien bars' });
  assert.equal(first.status, 'need_model');
  const second = await shortcut(root, { cmd: 'log', text: 'two protien bars', model: '{"intent":"log","items":[{"food":"protein bar","quantity":2,"unit":null}]}' });
  assert.equal(second.status, 'choose');
  assert.deepEqual(second.options.sort(), ['Brightfield Berry Protein Bar', 'Brightfield Chocolate Protein Bar']);
  assert.equal(typeof second.choices['Brightfield Berry Protein Bar'], 'string');
  assert.equal(dbAt(root).entries.length, 0);
  const third = await shortcut(root, { cmd: 'log', text: 'two protien bars', op: second.choices['Brightfield Berry Protein Bar'] });
  assert.equal(third.status, 'ok');
  assert.equal(dbAt(root).entries[0].ref.id, 'f_bar_berry');
});

test('confirmation round trip for a database change (archive)', async () => {
  const root = seeded();
  const ask = await shortcut(root, { text: 'archive the cheddar rice cakes' });
  assert.equal(ask.status, 'confirm');
  assert.ok(!dbAt(root).foods.f_ricecake_ched.archived);
  const done = await shortcut(root, { op: ask.confirm });
  assert.equal(done.status, 'ok');
  assert.equal(dbAt(root).foods.f_ricecake_ched.archived, true);
});

test('label import: model unavailable -> deterministic parser -> confirm -> save', async () => {
  const root = seeded();
  const ocr = 'Per 100g\nEnergy 1700kJ / 405kcal\nFat 12g\nCarbohydrate 50g\nProtein 22g';
  const p = await shortcut(root, { cmd: 'label', ocr, note: 'Peanut crunch bar' });
  assert.equal(p.status, 'need_model');
  assert.match(p.prompt, /Peanut crunch bar/);
  const c = await shortcut(root, { cmd: 'label', ocr, note: 'Peanut crunch bar', model: '' });
  assert.equal(c.status, 'confirm');
  assert.match(c.message, /^Save Peanut crunch bar: per 100 g 405 kcal, 22 g protein, 50 g carbs, 12 g fat/);
  const before = Object.keys(dbAt(root).foods).length;
  const s = await shortcut(root, { cmd: 'label', op: c.confirm });
  assert.equal(s.status, 'ok');
  assert.equal(Object.keys(dbAt(root).foods).length, before + 1);
});

test('label import: unreadable label is reported, nothing saved', async () => {
  const root = seeded();
  const out = await shortcut(root, { cmd: 'label', ocr: 'blurry', model: 'not json' });
  assert.equal(out.status, 'error');
});

test('corrupted database is never overwritten', async () => {
  const root = seeded();
  fs.writeFileSync(path.join(root, 'OpenIntake', 'db.json'), '{"schemaVersion":1, "foods": {');
  const out = await shortcut(root, { text: 'two choc bars' });
  assert.equal(out.status, 'error');
  assert.match(out.message, /could not be read/);
  assert.equal(fs.readFileSync(path.join(root, 'OpenIntake', 'db.json'), 'utf8'), '{"schemaVersion":1, "foods": {');
});

test('interrupted save is recovered from the temp file', async () => {
  const root = seeded();
  fs.renameSync(path.join(root, 'OpenIntake', 'db.json'), path.join(root, 'OpenIntake', 'db.tmp.json'));
  const out = await shortcut(root, { text: 'two choc bars' });
  assert.equal(out.status, 'ok');
  assert.equal(dbAt(root).entries.length, 1);
  assert.equal(Object.keys(dbAt(root).foods).filter(id => !id.startsWith('gen_')).length, 14);
});

test('failed write reports failure, not success', async () => {
  const root = seeded();
  const r = await run({ root, failWrites: true, args: { shortcutParameter: { text: 'two choc bars' } } });
  assert.equal(r.output.status, 'error');
  assert.match(r.output.message, /^Not saved/);
  assert.equal(dbAt(root).entries.length, 0);
});

test('falls back to local storage when iCloud is unavailable', async () => {
  const root = seeded();
  const r = await run({ root, noICloud: true, args: { shortcutParameter: { text: 'two choc bars' } } });
  assert.equal(r.output.status, 'ok');
});

test('summary and export commands', async () => {
  const root = seeded();
  await shortcut(root, { text: 'two choc bars' });
  const s = await shortcut(root, { cmd: 'summary' });
  assert.match(s.message, /^Today: 420 kcal, 40 g protein/);
  const siri = await run({ root, config: { runsWithSiri: true } });
  assert.match(siri.output.message, /^Today: 420 kcal/);
  const e = await shortcut(root, { cmd: 'export' });
  assert.equal(e.status, 'ok');
  const files = fs.readdirSync(path.join(root, 'OpenIntake', 'exports'));
  assert.equal(files.length, 2);
});

test('widget families render minimal text', async () => {
  const root = seeded();
  await shortcut(root, { text: 'two energy bars' });
  const inline = await run({ root, config: { runsInWidget: true, widgetFamily: 'accessoryInline' } });
  assert.equal(widgetText(inline.widget), '360 kcal · 8g P*');      // * = some values unknown
  const circ = await run({ root, config: { runsInWidget: true, widgetFamily: 'accessoryCircular' } });
  assert.equal(widgetText(circ.widget), '360 | 8P');
  const rect = await run({ root, config: { runsInWidget: true, widgetFamily: 'accessoryRectangular' } });
  assert.equal(widgetText(rect.widget), '360 / 2,200 kcal* | 8 g protein');
  const noP = await run({ root, config: { runsInWidget: true, widgetFamily: 'accessoryInline' }, args: { widgetParameter: 'noprotein' } });
  assert.equal(widgetText(noP.widget), '360 kcal*');
  assert.ok(rect.widget.refreshAfterDate instanceof Date);
});

test('first run adds the starter foods for the device region and works offline', async () => {
  const r = await run({ locale: 'en_US', args: { shortcutParameter: { text: 'two eggs and a banana' } } });
  assert.equal(r.output.status, 'ok');
  assert.match(r.output.message, /Egg, whole, raw/);
  const db = dbAt(r.root);
  assert.equal(db.settings.region, 'US');
  assert.ok(db.foods.gen_banana);
});

test('Canadian device: falls back to USDA foods and says so', async () => {
  const r = await run({ locale: 'en_CA', args: { shortcutParameter: { text: 'a banana' } } });
  assert.equal(r.output.status, 'ok');
  assert.match(r.output.message, /isn't bundled yet/);
  // only on the first run
  const again = await run({ root: r.root, locale: 'en_CA', args: { shortcutParameter: { text: 'a banana' } } });
  assert.doesNotMatch(again.output.message, /bundled/);
});

test('existing users get the starter foods alongside their own, which win', async () => {
  const root = seeded();
  const out = await shortcut(root, { text: '2 slices of toast' });
  assert.equal(out.status, 'ok');
  assert.match(out.message, /Sourdough/);
  assert.ok(dbAt(root).foods.gen_bread_white);
});

test('region command re-points generic foods and keeps history', async () => {
  const root = seeded();
  await shortcut(root, { text: 'a banana' });
  const before = dbAt(root).entries[0];
  const out = await shortcut(root, { cmd: 'region', region: 'US' });
  assert.equal(out.status, 'ok');
  assert.deepEqual(dbAt(root).entries[0], before);
});
