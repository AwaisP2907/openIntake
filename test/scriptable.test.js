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
  const ring = circ.widget.items[0].image.drawn;                    // a ring toward the 2,200 kcal goal
  assert.deepEqual(ring.filter(o => o.text).map(o => o.text), ['360', 'kcal']);
  assert.equal(ring.filter(o => o.stroke === 1).length, 1);          // the filled part
  assert.ok(ring.some(o => o.stroke < 1 && o.points > 50));         // the full track
  const rect = await run({ root, config: { runsInWidget: true, widgetFamily: 'accessoryRectangular' } });
  assert.equal(widgetText(rect.widget), '360 / 2,200 kcal* | 8 g protein');
  const noP = await run({ root, config: { runsInWidget: true, widgetFamily: 'accessoryInline' }, args: { widgetParameter: 'noprotein' } });
  assert.equal(widgetText(noP.widget), '360 kcal*');
  assert.ok(rect.widget.refreshAfterDate instanceof Date);
});

test('blank widget only takes up a slot', async () => {
  const root = seeded();
  await shortcut(root, { text: 'two energy bars' });
  for (const p of ['blank', ' Blank ', 'spacer']) {
    const b = await run({ root, config: { runsInWidget: true, widgetFamily: 'accessoryCircular' }, args: { widgetParameter: p } });
    assert.equal(b.widget.items.length, 0);
  }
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

// ---------------------------------------------------------------- debugging & install
const logAt = root => fs.readFileSync(path.join(root, 'OpenIntake', 'debug-log.txt'), 'utf8').trim().split('\n').map(l => JSON.parse(l));

test('every Shortcut run is recorded in the debug log', async () => {
  const root = seeded();
  await shortcut(root, { cmd: 'log', text: 'two choc bars' });
  const [l] = logAt(root);
  assert.equal(l.via, 'shortcut');
  assert.equal(l.in.type, 'dictionary');
  assert.deepEqual(l.in.keys, ['cmd', 'text']);
  assert.equal(l.in.text, 'two choc bars');
  assert.equal(l.out.status, 'ok');
  assert.ok(l.ms >= 0);
});

test('a crash becomes a readable answer and is logged with details', async () => {
  const root = seeded();
  const out = await shortcut(root, { cmd: 'log', text: 'two choc bars', op: '{not json' });
  assert.equal(out.status, 'error');
  assert.match(out.message, /not valid JSON/);
  assert.match(out.message, /Share debug report/);
  const l = logAt(root).pop();
  assert.ok(l.error && l.error.stack);
});

test('the debug log keeps only the last 300 runs', async () => {
  const root = seeded();
  const f = path.join(root, 'OpenIntake', 'debug-log.txt');
  fs.writeFileSync(f, Array.from({ length: 300 }, (_, i) => JSON.stringify({ n: i })).join('\n') + '\n');
  await shortcut(root, { cmd: 'summary' });
  const lines = logAt(root);
  assert.equal(lines.length, 300);
  assert.equal(lines[0].n, 1);
});

test('self-test from a Shortcut shows what arrived and checks the setup', async () => {
  const root = seeded();
  await shortcut(root, { cmd: 'log', text: 'two choc bars' });
  const out = await shortcut(root, { cmd: 'selftest' });
  assert.equal(out.status, 'ok', out.message);
  assert.match(out.message, /Received a dictionary with keys: cmd/);
  assert.match(out.message, /✅ Engine: openintake-core 0\.3\.0/);
  assert.match(out.message, /✅ Engine test: "two eggs" → Logged 2 large Egg/);
  assert.match(out.message, /Last Shortcut run .*answered "ok"/);
  assert.doesNotMatch(out.message, /❌/);
});

test('self-test spots a common Shortcut mistake', async () => {
  const root = seeded();
  await shortcut(root, { cmd: 'log', text: { oops: 'a dictionary' } });
  const out = await shortcut(root, { cmd: 'selftest' });
  assert.match(out.message, /❌ Shortcut setup: "text" arrived as a dictionary/);
});

test('missing engine file gives a setup message everywhere', async () => {
  const r = await run({ missing: ['openintake-core'], args: { shortcutParameter: { text: 'two eggs' } } });
  assert.equal(r.output.status, 'error');
  assert.match(r.output.message, /Install OpenIntake/);
  const w = await run({ missing: ['openintake-core'], config: { runsInWidget: true, widgetFamily: 'accessoryInline' } });
  assert.match(widgetText(w.widget), /Setup/);
});

test('missing generic foods still works and says how to fix it', async () => {
  const root = seeded();
  const r = await run({ root, missing: ['openintake-starter'], args: { shortcutParameter: { text: 'two choc bars' } } });
  assert.equal(r.output.status, 'ok');
  assert.match(r.output.message, /Generic foods are not installed/);
  assert.equal(dbAt(root).settings.region, null);   // seeded later, once installed
  const t = await run({ root, missing: ['openintake-starter'], args: { shortcutParameter: { cmd: 'selftest' } } });
  assert.match(t.output.message, /❌ Generic foods/);
});

test('self-test opened from the installer can copy its result', async () => {
  const root = seeded();
  const r = await run({ root, args: { queryParameters: { view: 'selftest' } }, answers: [0] });
  assert.equal(r.alerts[0].title, 'All good');
  assert.match(r.clipboard, /Can write files/);
});

const REPO_FILES = {
  'src/openintake-core.js': fs.readFileSync(path.join(__dirname, '..', 'src', 'openintake-core.js'), 'utf8'),
  'src/openintake-starter.js': fs.readFileSync(path.join(__dirname, '..', 'src', 'openintake-starter.js'), 'utf8'),
  'scriptable/OpenIntake.js': fs.readFileSync(path.join(__dirname, '..', 'scriptable', 'OpenIntake.js'), 'utf8'),
  'scriptable/openintake-app.js': fs.readFileSync(path.join(__dirname, '..', 'scriptable', 'openintake-app.js'), 'utf8'),
};
const served = (repo, override) => {
  const h = {};
  for (const p in REPO_FILES) h[`https://raw.githubusercontent.com/${repo}/main/${p}`] = { body: REPO_FILES[p] };
  return Object.assign(h, override || {});
};

test('installer downloads the three scripts and leaves data alone', async () => {
  const root = seeded();
  const before = fs.readFileSync(path.join(root, 'OpenIntake', 'db.json'), 'utf8');
  const r = await run({ root, script: 'Install OpenIntake.js', http: served('AwaisP2907/openIntake'), answers: [0] });
  assert.equal(r.alerts[0].title, 'Installed', JSON.stringify(r.alerts));
  assert.match(r.alerts[0].message, /OpenIntake 0\.3\.0 is installed \(4 scripts\)/);
  for (const f of ['openintake-core.js', 'openintake-starter.js', 'openintake-app.js', 'OpenIntake.js']) assert.ok(fs.existsSync(path.join(root, f)), f);
  assert.equal(fs.readFileSync(path.join(root, 'OpenIntake.js'), 'utf8'), REPO_FILES['scriptable/OpenIntake.js']);
  assert.equal(fs.readFileSync(path.join(root, 'OpenIntake', 'db.json'), 'utf8'), before);
  assert.deepEqual(r.opened, ['scriptable:///run/OpenIntake?view=selftest']);
});

test('installer changes nothing when a download is wrong or missing', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oi-'));
  const bad = served('AwaisP2907/openIntake', { 'https://raw.githubusercontent.com/AwaisP2907/openIntake/main/src/openintake-starter.js': { body: '<html>rate limited</html>' } });
  let r = await run({ root, script: 'Install OpenIntake.js', http: bad });
  assert.equal(r.alerts.pop().title, 'Install failed');
  assert.deepEqual(fs.readdirSync(root), []);
  r = await run({ root, script: 'Install OpenIntake.js', http: {} });
  assert.match(r.alerts.pop().message, /HTTP 404.*AwaisP2907\/openIntake.*public/);
  assert.deepEqual(fs.readdirSync(root), []);
});

test('saying "self test" to the Food shortcut runs the self-test', async () => {
  const out = await shortcut(seeded(), { cmd: 'log', text: 'Self test.' });
  assert.match(out.message, /Received a dictionary with keys: cmd, text/);
  assert.match(out.message, /✅ Can write files/);
});

test('a "which one?" answer lists the options in its message', async () => {
  const out = await shortcut(undefined, { cmd: 'log', text: '100 g rice' });
  assert.equal(out.status, 'choose');
  assert.match(out.message, /Options: White rice, uncooked; White rice, cooked; Brown rice, uncooked; Brown rice, cooked\.$/);
});

// ---------------------------------------------------------------- plain-text protocol (Input Type: Text)
const say = (root, text, extra) => run(Object.assign({ root, args: { shortcutParameter: text } }, extra || {})).then(r => r.output);

test('text: a plain sentence logs', async () => {
  const root = seeded();
  const out = await say(root, 'two choc bars');
  assert.equal(out.status, 'ok');
  assert.equal(dbAt(root).entries.length, 1);
});

test('text: model round trip — the Use Model response is sent as plain text', async () => {
  const root = seeded();
  const first = await say(root, 'two protien bars');
  assert.equal(first.status, 'need_model');
  const model = '```json\n{"intent":"log","items":[{"food":"protein bar","quantity":2,"unit":null}]}\n```';
  const second = await say(root, model);
  assert.equal(second.status, 'choose');                 // protein bar has two variants
  assert.ok(second.options.includes('Brightfield Berry Protein Bar'));
  const third = await say(root, 'Brightfield Berry Protein Bar');   // Choose from List → Chosen Item
  assert.equal(third.status, 'ok', third.message);
  assert.equal(dbAt(root).entries[0].ref.id, 'f_bar_berry');
  assert.ok(!fs.existsSync(path.join(root, 'OpenIntake', 'pending.json')));
});

test('text: confirmation answered with "yes"', async () => {
  const root = seeded();
  const ask = await say(root, 'archive cheddar rice cakes');
  assert.equal(ask.status, 'confirm');
  const ok = await say(root, 'yes');
  assert.equal(ok.status, 'ok', ok.message);
  assert.equal(dbAt(root).foods.f_ricecake_ched.archived, true);
});

test('text: "yes" with nothing pending is just a sentence', async () => {
  const root = seeded();
  const out = await say(root, 'yes');
  assert.notEqual(out.status, 'ok');
  assert.equal(dbAt(root).entries.length, 0);
});

test('text: a new command replaces an unanswered question', async () => {
  const root = seeded();
  await say(root, 'archive cheddar rice cakes');
  const out = await say(root, 'two choc bars');
  assert.equal(out.status, 'ok');
  const yes = await say(root, 'yes');
  assert.notEqual(yes.status, 'ok');
  assert.ok(!dbAt(root).foods.f_ricecake_ched.archived);
});

test('text: a stale model answer is refused', async () => {
  const root = seeded();
  const out = await say(root, '{"intent":"log","items":[{"food":"choc bar","quantity":2,"unit":null}]}');
  assert.equal(out.status, 'error');
  assert.match(out.message, /too late/);
  assert.equal(dbAt(root).entries.length, 0);
});

test('text: label import, model answer, then "yes"', async () => {
  const root = seeded();
  const ocr = 'Nutrition Facts\nServing size 1 bar (50g)\nCalories 190\nTotal Fat 7g\nTotal Carbohydrate 22g\nProtein 10g';
  const first = await say(root, 'label: Summit Granola Bar\n' + ocr);
  assert.equal(first.status, 'need_model');
  assert.match(first.prompt, /Calories 190/);
  const model = JSON.stringify({ intent: 'register_food', food: { name: 'Summit Granola Bar', basis: { amount: 1, unit: 'unit' }, nutrients: { kcal: 190, protein: 10, carbs: 22, fat: 7 } } });
  const second = await say(root, model);
  assert.equal(second.status, 'confirm', second.message);
  const third = await say(root, 'yes');
  assert.equal(third.status, 'ok', third.message);
  assert.ok(Object.values(dbAt(root).foods).some(f => f.name === 'Summit Granola Bar'));
});

test('text: summary, export and region words', async () => {
  const root = seeded();
  await say(root, 'two choc bars');
  assert.match((await say(root, 'summary')).message, /^Today: 420 kcal/);
  assert.equal((await say(root, 'export')).status, 'ok');
  assert.match((await say(root, 'region US')).message, /Generic foods now use/);
});

test('text: self test reports text input', async () => {
  const out = await say(seeded(), 'self test');
  assert.match(out.message, /Received text \(9 chars\)/);
});

test('run from Shortcuts with no input explains the Input Type setting', async () => {
  const r = await run({ root: seeded(), config: { runsInApp: false } });
  assert.ok(r.output, 'answered the shortcut instead of opening the app view');
});

test("text arrives through Scriptable's Texts list too", async () => {
  const root = seeded();
  const r = await run({ root, args: { plainTexts: ['two choc bars'] } });
  assert.equal(r.output.status, 'ok');
});

test('clipboard fallback: "oi: <text>" with Input Type None', async () => {
  const root = seeded();
  const r = await run({ root, config: { runsInApp: false }, clipboard: 'oi: two choc bars' });
  assert.equal(r.output.status, 'ok', r.output.message);
  assert.equal(dbAt(root).entries.length, 1);
  assert.equal(r.clipboard, '');                       // cleared, never used twice
  const again = await run({ root, config: { runsInApp: false }, clipboard: r.clipboard });
  assert.match(again.output.message, /^Today:/);        // nothing new: just totals
  assert.equal(dbAt(root).entries.length, 1);
});

test('clipboard fallback ignores ordinary clipboard text', async () => {
  const root = seeded();
  const r = await run({ root, config: { runsInApp: false }, clipboard: 'two choc bars' });
  assert.match(r.output.message, /^Today:/);
  assert.equal(dbAt(root).entries.length, 0);
  assert.equal(r.clipboard, 'two choc bars');           // left alone
});

test('clipboard fallback: self test says how the text arrived', async () => {
  const r = await run({ root: seeded(), config: { runsInApp: false }, clipboard: 'oi: self test' });
  assert.match(r.output.message, /Received text \(9 chars\) via the clipboard/);
});

// ---------------------------------------------------------------- inline "JavaScript code" mode
const INLINE = "const app = importModule('openintake-app')\nScript.setShortcutOutput(await app.handleShortcut(args.shortcutParameter))";

test('inline JavaScript code mode: the two-line snippet logs food', async () => {
  const root = seeded();
  const r = await run({ root, code: INLINE, config: { runsInApp: false }, args: { shortcutParameter: 'two choc bars' } });
  assert.equal(r.output.status, 'ok', r.output.message);
  assert.equal(dbAt(root).entries.length, 1);
});

test('inline mode: self test, model round trip and choices all work', async () => {
  const root = seeded();
  const go = t => run({ root, code: INLINE, config: { runsInApp: false }, args: { shortcutParameter: t } }).then(r => r.output);
  assert.match((await go('self test')).message, /Received text \(9 chars\)/);
  assert.equal((await go('two protien bars')).status, 'need_model');
  assert.equal((await go('{"intent":"log","items":[{"food":"protein bar","quantity":2,"unit":null}]}')).status, 'choose');
  assert.equal((await go('Brightfield Berry Protein Bar')).status, 'ok');
});

test('inline mode without the app module gives a setup message', async () => {
  const r = await run({ code: "try { importModule('openintake-app') } catch (e) { Script.setShortcutOutput({ status: 'error', message: e.message }) }", missing: ['openintake-app'] });
  assert.match(r.output.message, /openintake-app/);
});

test('an older installer still works: OpenIntake fetches openintake-app itself', async () => {
  const { execSync } = require('child_process');
  const oldInstaller = execSync('git show 7b0a7ab:"scriptable/Install OpenIntake.js"', { cwd: path.join(__dirname, '..') }).toString();
  const root = seeded();
  const http = served('AwaisP2907/openIntake');
  // the old installer only fetches 3 files; serve them like GitHub does now
  const r = await run({ root, code: oldInstaller, http, answers: [1] });
  assert.equal(r.alerts[0].title, 'Installed', JSON.stringify(r.alerts));
  // In Scriptable, importModule reads the installed files; the simulator maps it,
  // so mark the app module missing until OpenIntake has written it.
  const first = await run({ root, http, config: { runsInApp: false }, args: { shortcutParameter: 'self test' }, missingUnlessFile: { 'openintake-app': path.join(root, 'openintake-app.js') } });
  assert.ok(fs.existsSync(path.join(root, 'openintake-app.js')));
  assert.match(first.output.message, /Received text/);
});

// ---------------------------------------------------------------- voice mode (one-action shortcut)
const voice = (root, dictation, answers, speak) => run({ root, dictation, answers, args: { queryParameters: Object.assign({ view: 'voice' }, speak ? { speak: '1' } : {}) } });

test('voice mode: listens, logs and says the result', async () => {
  const root = seeded();
  const r = await voice(root, 'two choc bars');
  assert.equal(dbAt(root).entries.length, 1);
  assert.equal(r.alerts.pop().title, 'Done');
  assert.equal(r.spoken, undefined);                     // silent by default
  const loud = await voice(root, 'two choc bars', [], true);
  assert.equal(loud.spoken, 'Logged. Today, 840 calories and 80 grams of protein.');
});

test('voice mode: asks which one as a pop-up', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oi-'));
  const r = await voice(root, '100 g rice', [1]);           // pick the 2nd option
  assert.equal(r.alerts[0].title, 'Which "rice"?');
  assert.equal(r.alerts.pop().title, 'Done');
  assert.equal(dbAt(root).entries.length, 1);
});

test('voice mode: confirmations pop up and Cancel changes nothing', async () => {
  const root = seeded();
  const r = await voice(root, 'archive cheddar rice cakes', [-1]);
  assert.equal(r.alerts[0].title, 'Confirm');
  assert.ok(!dbAt(root).foods.f_ricecake_ched.archived);
});

test('voice mode: no dictation falls back to typing', async () => {
  const root = seeded();
  const r = await voice(root, new Error('not allowed'), ['two choc bars']);
  assert.equal(r.alerts[0].title, 'Type a command');
  assert.equal(dbAt(root).entries.length, 1);
});

test('voice mode: says what it heard when it needs the AI', async () => {
  const r = await voice(seeded(), 'something weird and wonderful');
  assert.match(r.alerts.pop().message, /I heard "something weird and wonderful"/);
});

test('voice + AI: loose phrasing goes to the "OpenIntake AI" shortcut and gets logged', async () => {
  const root = seeded();
  const model = '{"intent":"log","items":[{"food":"choc bar","quantity":2,"unit":null},{"food":"rolled oats","quantity":40,"unit":"g"}],"meal":"breakfast"}';
  const r = await run({ root, dictation: 'had a couple of the chocolate bars and like forty grams of oats this morning', model, args: { queryParameters: { view: 'voice' } } });
  assert.equal(r.callbacks.length, 1);
  assert.equal(r.callbacks[0].base, 'shortcuts://x-callback-url/run-shortcut');
  assert.equal(r.callbacks[0].params.name, 'OpenIntake AI');
  assert.match(r.callbacks[0].params.text, /forty grams of oats/);
  assert.equal(r.alerts.pop().title, 'Done');
  assert.equal(dbAt(root).entries.length, 2);
});

test('voice + AI: the AI answer can still lead to a which-one question', async () => {
  const root = seeded();
  const model = '{"intent":"log","items":[{"food":"protein bar","quantity":2,"unit":null}]}';
  const r = await run({ root, dictation: 'two of those protien bars', model, answers: [1], args: { queryParameters: { view: 'voice' } } });
  assert.equal(r.alerts.pop().title, 'Done');
  assert.equal(dbAt(root).entries.length, 1);
});

test('voice + AI: a missing helper shortcut is explained, nothing logged', async () => {
  const root = seeded();
  const r = await run({ root, dictation: 'something weird and wonderful', args: { queryParameters: { view: 'voice' } } });
  const last = r.alerts.pop();
  assert.match(last.message, /OpenIntake AI/);
  assert.equal(dbAt(root).entries.length, 0);
});

test('voice + AI: an invented answer from the AI is rejected', async () => {
  const root = seeded();
  const model = '{"intent":"log","items":[{"food":"mystery stew","estimate":{"kcal":640,"protein":30,"carbs":null,"fat":null,"source":"model"}}]}';
  const r = await run({ root, dictation: 'a bowl of that stew', model, args: { queryParameters: { view: 'voice' } } });
  assert.notEqual(r.alerts.pop().title, 'Done');
  assert.equal(dbAt(root).entries.length, 0);
});

// ---------------------------------------------------------------- background Food shortcut (text in, text out)
const BG = "const app = importModule('openintake-app')\nScript.setShortcutOutput(await app.shortcutText(args.shortcutParameter))";
const bg = (root, text) => run({ root, code: BG, config: { runsInApp: false }, args: { shortcutParameter: text } }).then(r => r.output);

test('background: simple phrase is logged straight away, answer is plain text', async () => {
  const root = seeded();
  const out = await bg(root, 'two choc bars');
  assert.equal(typeof out, 'string');
  assert.match(out, /^✓ 2 /);
  assert.match(out, /\nToday: 420 \/ 2,200 kcal · 40 \/ 150 g protein$/);
});

test('background: loose phrasing → prompt → Use Model → logged', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oi-'));
  const prompt = await bg(root, 'Had a couple eggs and banana this morning');
  assert.match(prompt, /^You convert/);
  const model = '{"intent":"log","items":[{"food":"eggs","quantity":2,"unit":"unit"},{"food":"banana","quantity":1,"unit":"unit"}],"meal":"breakfast"}';
  const out = await bg(root, model);
  assert.match(out, /^✓ 2 large Eggs \(whole, raw\) · 143 kcal, 13 g protein\n✓ 1 medium Banana · 105 kcal, 1\.3 g protein\nToday: /);
});

test('background: a model answer that is not JSON falls back safely', async () => {
  const root = seeded();
  await bg(root, 'had like a couple choc bars i think');
  const out = await bg(root, 'Sure! Here is the JSON you asked for.');
  assert.equal(typeof out, 'string');
  assert.equal(dbAt(root).entries.filter(e => !e.deleted).length <= 1, true);
});

test('background: which-one is answered by saying it next time', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oi-'));
  const q = await bg(root, '100 g rice');
  assert.match(q, /\n• White rice, uncooked\n• White rice, cooked\n.*\nPress Food again and say one\.$/s);
  const out = await bg(root, 'cooked white rice');
  assert.match(out, /^✓ 100 g White rice \(cooked\) · 130 kcal/);
});

test('background: "the second one" and "yes" work as answers', async () => {
  let root = fs.mkdtempSync(path.join(os.tmpdir(), 'oi-'));
  await bg(root, '100 g rice');
  assert.match(await bg(root, 'the second one'), /White rice \(cooked\)/);
  root = seeded();
  assert.match(await bg(root, 'archive cheddar rice cakes'), /say "yes"/);
  await bg(root, 'yes');
  assert.ok(dbAt(root).foods.f_ricecake_ched.archived);
});

test('background: text arriving as a one-item list works', async () => {
  const root = seeded();
  const r = await run({ root, code: BG, config: { runsInApp: false }, args: { shortcutParameter: ['two choc bars'] } });
  assert.match(r.output, /^✓ 2 /);
});

test('clean output: list groups repeats, totals and summaries are short', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oi-'));
  await bg(root, 'two eggs'); await bg(root, 'a banana'); await bg(root, 'three eggs');
  const list = await bg(root, 'what did i eat today');
  assert.match(list, /^Today: 463 kcal · 33 g protein\n• 5 large Eggs \(whole, raw\) · 358 kcal, 31 g protein\n• 1 medium Banana · 105 kcal, 1\.3 g protein$/);
  assert.match(await bg(root, 'how many calories'), /^Today: 463 kcal$/);
  assert.match(await bg(root, 'macros'), /^Today: 463 kcal\nProtein 33 g · Carbs [\d.]+ g · Fat [\d.]+ g$/);
  assert.match(await bg(root, 'undo'), /^Removed 3 large Eggs \(whole, raw\) · 215 kcal, 19 g protein\nToday: 248 kcal/);
});

test('background label shortcut: photo text → model → "Save …?" → yes → loggable by voice', async () => {
  const root = seeded();
  const ocr = 'Per 100g\nEnergy 1700kJ / 405kcal\nFat 12g\nCarbohydrate 50g\nProtein 22g';
  const prompt = await bg(root, 'label: Peanut crunch bar\n' + ocr);
  assert.match(prompt, /^You convert/);
  const model = '{"intent":"register_food","food":{"name":"Peanut crunch bar","basis":{"amount":100,"unit":"g"},"nutrients":{"kcal":405,"protein":22,"carbs":50,"fat":12},"portions":{"unit":{"amount":45,"unit":"g"}},"category":"protein bar"}}';
  const ask = await bg(root, model);
  assert.match(ask, /^Save Peanut crunch bar\?\nPer 100 g 405 kcal · 22 g protein · 50 g carbs · 12 g fat/);
  assert.doesNotMatch(ask, /Press Food/);
  assert.match(await bg(root, 'yes'), /Peanut crunch bar/);
  assert.match(await bg(root, 'a peanut crunch bar'), /^✓ .*Peanut crunch bar · 182 kcal/);
});

test('goals by voice show up as "x / goal"', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oi-'));
  await bg(root, 'two eggs');
  assert.match(await bg(root, 'set my calorie goal to 2,200'), /^Calorie goal set to 2,200 kcal\.\nToday: 143 \/ 2,200 kcal/);
  assert.match(await bg(root, 'protein goal 150 grams'), /Protein 13 \/ 150 g/);
  assert.match(await bg(root, 'a banana'), /Today: 248 \/ 2,200 kcal · 14 \/ 150 g protein$/);
  assert.match(await bg(root, 'clear my protein goal'), /^Protein goal cleared/);
});

test('calorie-only estimates log locally and can be corrected', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oi-'));
  assert.equal(await bg(root, 'a burrito, about 700 calories'), '✓ Burrito · ~700 kcal (estimate, calories only)\nToday: 700 kcal · protein unknown\n(includes estimates)');
  assert.match(await bg(root, 'actually it was 800 calories'), /^✎ Burrito · ~800 kcal/);
  assert.equal(dbAt(root).entries.filter(e => !e.deleted).length, 1);
});

test('the app page built into openintake-app.js matches scriptable/ui/app.html', () => {
  const r = require('child_process').spawnSync(process.execPath, [path.join(__dirname, '..', 'tools', 'build-ui.js'), '--check']);
  assert.equal(r.status, 0, String(r.stderr));
});

test('one-line Run Script code works the same', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oi-'));
  const r = await run({ root, code: "await importModule('openintake-app').run()", config: { runsInApp: false }, args: { shortcutParameter: 'two eggs' } });
  assert.match(r.output, /^✓ 2 large Eggs/);
  const ocr = 'Per 100g\nEnergy 1700kJ / 405kcal\nFat 12g\nCarbohydrate 50g\nProtein 22g';
  const p = await run({ root, code: "await importModule('openintake-app').run()", config: { runsInApp: false }, args: { shortcutParameter: 'Label: Peanut bar\n' + ocr } });
  assert.match(p.output, /^You convert/);
});

test('shared shortcut code installs OpenIntake by itself on a new phone', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oi-'));
  const code = fs.readFileSync(path.join(__dirname, '..', 'scriptable', 'shortcut-code.js'), 'utf8');
  const http = served('AwaisP2907/openIntake', {
    'https://raw.githubusercontent.com/AwaisP2907/openIntake/main/scriptable/Install%20OpenIntake.js':
      { body: fs.readFileSync(path.join(__dirname, '..', 'scriptable', 'Install OpenIntake.js'), 'utf8') },
  });
  const opts = { root, code, http, realGlobals: true, config: { runsInApp: false },
    missingUnlessFile: { 'openintake-app': path.join(root, 'openintake-app.js') } };
  const r = await run(Object.assign({}, opts, { args: { shortcutParameter: 'two eggs' } }));
  assert.equal(r.alerts.length, 0);                                  // silent, works in the background
  for (const f of ['openintake-core.js', 'openintake-starter.js', 'openintake-app.js', 'OpenIntake.js']) assert.ok(fs.existsSync(path.join(root, f)), f);
  assert.match(r.output, /^✓ 2 large Eggs/);
  const again = await run(Object.assign({}, opts, { http: {}, args: { shortcutParameter: 'how many calories today' } }));   // offline now: no download needed
  assert.match(again.output, /^Today: 143 kcal/);
});
