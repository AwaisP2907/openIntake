// OpenIntake app module for Scriptable: everything except the entry point.
// Used by the "OpenIntake" script, and by Shortcuts directly:
//   Run Script › JavaScript code (Input Type: Text):
//     const app = importModule('openintake-app')
//     Script.setShortcutOutput(await app.handleShortcut(args.shortcutParameter))
const APP_VERSION = '0.3.0';

// A missing file must give a clear message, not a crash.
let core = null, STARTER = null, setupProblem = null;
try { core = importModule('openintake-core'); }
catch (e) { setupProblem = 'The "openintake-core" script is missing. Run "Install OpenIntake" again.'; }
try { STARTER = importModule('openintake-starter'); }
catch (e) { STARTER = null; }   // works without it, just no generic foods

// Region from the device locale ("en_CA" -> "CA"); picks the starter pack.
function deviceRegion() {
  try { const m = String(Device.locale()).match(/[_-]([A-Za-z]{2})\b/); return m ? m[1].toUpperCase() : null; }
  catch (e) { return null; }
}

const DIR_NAME = 'OpenIntake';
const BACKUP_KEEP = 30;
const LOG_KEEP = 300;
const LOG_NAME = 'debug-log.txt';

// ---------------------------------------------------------------- storage adapter

function storage() {
  let fm, icloud = true;
  try { fm = FileManager.iCloud(); fm.documentsDirectory(); }
  catch (e) { fm = FileManager.local(); icloud = false; }
  const dir = fm.joinPath(fm.documentsDirectory(), DIR_NAME);
  const p = name => fm.joinPath(dir, name);
  if (!fm.fileExists(dir)) fm.createDirectory(dir, true);
  if (!fm.fileExists(p('backups'))) fm.createDirectory(p('backups'), true);

  async function ensureLocal(path) {
    if (icloud && fm.fileExists(path) && !fm.isFileDownloaded(path)) await fm.downloadFileFromiCloud(path);
  }

  async function readJson(path) {
    await ensureLocal(path);
    return JSON.parse(fm.readString(path));
  }

  async function load() {
    const main = p('db.json'), tmp = p('db.tmp.json');
    if (!fm.fileExists(main)) {
      if (fm.fileExists(tmp)) {
        // A previous save was interrupted after writing tmp: recover it.
        const db = core.migrate(await readJson(tmp));
        fm.move(tmp, main);
        return db;
      }
      return core.emptyDb();
    }
    let db;
    try { db = await readJson(main); }
    catch (e) { throw new Error(`OpenIntake/db.json could not be read (${e.message}). Nothing was changed. Restore a copy from OpenIntake/backups.`); }
    return core.migrate(db);
  }

  // Write to a temp file, verify it, keep a daily backup, then swap it in.
  async function save(db) {
    const errs = core.validateDb(db);
    if (errs.length) throw new Error('Refusing to save invalid data: ' + errs.slice(0, 3).join('; '));
    const json = JSON.stringify(db);
    const main = p('db.json'), tmp = p('db.tmp.json');
    fm.writeString(tmp, json);
    if (fm.readString(tmp) !== json) throw new Error('Save verification failed; nothing was changed.');
    if (fm.fileExists(main)) {
      await ensureLocal(main);
      const day = new Date().toISOString().slice(0, 10);
      const backup = p(`backups/db-${day}.json`);
      if (!fm.fileExists(backup)) fm.copy(main, backup);   // state at start of the day
      fm.remove(main);
    }
    fm.move(tmp, main);
    if (!fm.fileExists(main)) throw new Error('Save failed; data is in OpenIntake/db.tmp.json.');
    pruneBackups();
  }

  function pruneBackups() {
    const files = fm.listContents(p('backups')).filter(f => /^db-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
    for (const f of files.slice(0, Math.max(0, files.length - BACKUP_KEEP))) fm.remove(p('backups/' + f));
  }

  function writeExport(name, text) {
    if (!fm.fileExists(p('exports'))) fm.createDirectory(p('exports'), true);
    const path = p('exports/' + name);
    fm.writeString(path, text);
    return path;
  }

  // One JSON line per run, newest last. Never allowed to break the caller.
  async function appendLog(entry) {
    try {
      const path = p(LOG_NAME);
      let lines = [];
      if (fm.fileExists(path)) { await ensureLocal(path); lines = fm.readString(path).split('\n').filter(Boolean); }
      lines.push(JSON.stringify(entry));
      fm.writeString(path, lines.slice(-LOG_KEEP).join('\n') + '\n');
    } catch (e) { /* logging is best effort */ }
  }
  async function readLog(n) {
    try {
      const path = p(LOG_NAME);
      if (!fm.fileExists(path)) return [];
      await ensureLocal(path);
      return fm.readString(path).split('\n').filter(Boolean).slice(-(n || LOG_KEEP));
    } catch (e) { return ['(debug log unreadable: ' + e.message + ')']; }
  }
  function clearLog() { if (fm.fileExists(p(LOG_NAME))) fm.remove(p(LOG_NAME)); }

  // Writes, reads back and removes a small file.
  function writeCheck() {
    const path = p('write-test.tmp');
    const v = 'ok ' + Date.now();
    fm.writeString(path, v);
    const back = fm.readString(path);
    fm.remove(path);
    if (back !== v) throw new Error('read back different content');
  }

  // Load, and on first use add the regional starter foods (saved right away).
  async function loadReady() {
    const db = await load();
    if (db.settings.region) return { db, note: '' };
    if (!STARTER) return { db, note: ' (Generic foods are not installed: run "Install OpenIntake" again.)' };
    const { pack, fallback } = core.pickPack(STARTER, deviceRegion());
    core.seedStarter(db, pack);
    // If this save fails, the seeded foods still go out with the next save.
    try { await save(db); } catch (e) {}
    return { db, note: fallback ? ` (Your region's food data isn't bundled yet, so generic foods use ${pack.name}.)` : '' };
  }

  async function readPending() {
    try {
      const path = p('pending.json');
      if (!fm.fileExists(path)) return null;
      await ensureLocal(path);
      return JSON.parse(fm.readString(path));
    } catch (e) { return null; }
  }
  async function writePending(v) {
    const path = p('pending.json');
    if (v) fm.writeString(path, JSON.stringify(v));
    else if (fm.fileExists(path)) fm.remove(path);
  }

  return { load, loadReady, save, writeExport, appendLog, readLog, clearLog, writeCheck, readPending, writePending, icloud, folder: dir };
}

function ctx() { return { now: new Date(), tzOffsetMin: -new Date().getTimezoneOffset() }; }

// ---------------------------------------------------------------- Shortcuts endpoint

// Input (dictionary or JSON text):
//   { cmd: "log",   text, model?, op?, requestId? }   voice command / follow-up
//   { cmd: "label", ocr, note?, model? }              nutrition label import
//   { cmd: "summary", date? }                          today's totals
//   { cmd: "export" }                                  CSV + JSON into OpenIntake/exports
// A bare string is treated as { cmd: "log", text }.
// Output dictionary: { status, message, prompt?, options?, choices?, confirm? }
//   status "need_model": run Use Model with `prompt`, then call again with model.
//   status "choose":     pick one of `options`; send choices[option] back as op.
//   status "confirm":    ask the user; on yes send `confirm` back as op.
// Plain-text protocol: Scriptable's newer Run Script action makes passing a
// dictionary awkward, so every step of a shortcut can send plain text:
//   "two eggs"                    a command (anything you'd say)
//   <the Use Model response>      answers the last "need_model"
//   <an option, as listed>        answers the last "choose"
//   "yes" / "ok"                  answers the last "confirm"
//   "label: <name>\n<label text>" import a nutrition label (name optional)
//   "summary" · "export" · "self test" · "region CA"
// The open question is kept in OpenIntake/pending.json for 10 minutes.
// Dictionaries (and JSON text of one) still work as before.
const PENDING_MS = 10 * 60 * 1000;

function looksLikeModel(s) {
  if (/^```/.test(s)) return true;
  if (!/^\{/.test(s)) return false;
  try { const o = JSON.parse(s); return o && typeof o === 'object' && !o.cmd; } catch (e) { return true; }
}

// Match a spoken answer to one of the offered options: exact, "the second
// one", all of the answer's words in exactly one option, or a close match.
function pickOption(said, options) {
  const n = x => core.norm(x);
  const s = n(said);
  const exact = options.find(o => n(o) === s);
  if (exact) return exact;
  const ord = s.match(/^(?:the )?(first|second|third|fourth|fifth|1|2|3|4|5)(?: one)?$/);
  if (ord) { const i = { first: 0, second: 1, third: 2, fourth: 3, fifth: 4 }[ord[1]]; return options[i != null ? i : parseInt(ord[1], 10) - 1] || null; }
  const words = s.split(' ').filter(w => w.length > 1);
  const having = options.filter(o => { const ow = n(o).split(' '); return words.length && words.every(w => ow.includes(w)); });
  if (having.length === 1) return having[0];
  const scored = options.map(o => ({ o, v: core.similarity(s, n(o)) })).sort((a, b) => b.v - a.v);
  if (scored.length && scored[0].v >= 0.75 && (scored.length === 1 || scored[0].v - scored[1].v >= 0.08)) return scored[0].o;
  return null;
}

async function textToRequest(text, store) {
  const s = text.trim();
  const pending = await store.readPending();
  const fresh = pending && Date.now() - Date.parse(pending.at) < PENDING_MS;
  if (fresh) {
    // Right after a need_model, the next text is the model's answer.
    if (pending.status === 'need_model' && (looksLikeModel(s) || Date.now() - Date.parse(pending.at) < 60000)) return Object.assign({}, pending.req, { model: s });
    if (pending.status === 'choose' && pending.choices) {
      const pick = pickOption(s, Object.keys(pending.choices));
      if (pick) return Object.assign({}, pending.req, { op: pending.choices[pick] });
    }
    if (pending.status === 'confirm' && /^(yes|y|ok|okay|confirm|confirmed|save|sure|do it)[.!]?$/i.test(s)) return Object.assign({}, pending.req, { op: pending.confirm });
  } else if (looksLikeModel(s)) {
    return { cmd: 'stale_model' };
  }
  if (/^\{/.test(s)) { try { const o = JSON.parse(s); if (o && o.cmd) return o; } catch (e) {} }
  const lab = s.match(/^label\b[ \t]*:?[ \t]*([^\n]*)\n([\s\S]*)$/i);
  if (lab) return { cmd: 'label', note: lab[1].trim(), ocr: lab[2] };
  if (/^(summary|today|totals?)[.!]?$/i.test(s)) return { cmd: 'summary' };
  if (/^export[.!]?$/i.test(s)) return { cmd: 'export' };
  const goal = parseGoal(s);
  if (goal) return Object.assign({ cmd: 'goal' }, goal);
  const reg = s.match(/^region:?\s+([a-z]{2})[.!]?$/i);
  if (reg) return { cmd: 'region', region: reg[1].toUpperCase() };
  return { cmd: 'log', text: s };
}

// "set my calorie goal to 2200", "protein goal 150 grams", "clear my protein goal"
function parseGoal(s) {
  const t = s.toLowerCase().replace(/[.!,]/g, '').replace(/\s+/g, ' ').trim();
  const k = /\b(calorie|calories|kcal|cal)\b/.test(t) ? 'kcal' : (/\bprotein\b/.test(t) ? 'protein' : null);
  if (!k || !/\bgoals?\b|\btargets?\b/.test(t)) return null;
  if (/^(clear|remove|delete|no)\b/.test(t)) return { metric: k, value: null };
  const n = t.match(/(\d[\d ]*(?:\.\d+)?)/);
  if (!n) return null;
  const v = parseFloat(n[1].replace(/ /g, ''));
  return isFinite(v) && v > 0 ? { metric: k, value: v } : null;
}

async function runFromShortcut(input) {
  const store = storage();
  let req = input;
  if (typeof req === 'string') req = await textToRequest(req, store);
  req = req || {};
  if (req.cmd === 'stale_model') return out({ status: 'error', message: "That answer from Apple's model arrived too late (or out of order). Please say it again." });
  const res = await handleRequest(req, store, input);
  // Remember an open question so the next plain-text step can answer it.
  if (res.status === 'need_model' || res.status === 'choose' || res.status === 'confirm') {
    const keep = { cmd: req.cmd || 'log' };
    for (const k of ['text', 'ocr', 'note', 'requestId']) if (req[k] != null) keep[k] = req[k];
    await store.writePending({ at: new Date().toISOString(), status: res.status, req: keep, choices: res.choices, confirm: res.confirm });
  } else await store.writePending(null);
  return res;
}

async function handleRequest(req, store, input) {
  let db, note = '';
  try { ({ db, note } = await store.loadReady()); }
  catch (e) { return out({ status: 'error', message: e.message }); }

  let cmd = req.cmd || (req.text || req.op || req.model ? 'log' : 'summary');
  // Saying "self test" to the Food shortcut checks the whole chain.
  if (cmd === 'log' && !req.op && typeof req.text === 'string' && /^\s*(run (a )?)?(self[ -]?test|diagnostics?)[.!]?\s*$/i.test(req.text)) cmd = 'selftest';
  if (cmd === 'selftest') {
    // From a Shortcut: also proves the dictionary arrived intact.
    const t = await selfTest(store);
    return out({ status: t.ok ? 'ok' : 'error', message: `Received ${describeInput(input).summary}.\n` + t.text });
  }
  if (cmd === 'summary') {
    const r = core.apply(db, { intent: 'query', metric: 'all', date: req.date || 'today' }, ctx()).result;
    return out(r);
  }
  if (cmd === 'region') {
    // { cmd: "region", region: "CA" }: switch generic foods to another region's data.
    if (!STARTER) return out({ status: 'error', message: 'Generic foods are not installed. Run "Install OpenIntake" again.' });
    const { pack, fallback } = core.pickPack(STARTER, req.region);
    const r = core.seedStarter(db, pack, { replace: true });
    try { await store.save(db); } catch (e) { return out({ status: 'error', message: 'Not saved: ' + e.message }); }
    return out({ status: 'ok', message: `Generic foods now use ${pack.name} (${r.updated} updated, ${r.added} added). Past entries are unchanged.${fallback ? ' That region has no bundled data yet.' : ''}` });
  }
  if (cmd === 'goal') {
    db.settings.goals = db.settings.goals || {};
    db.settings.goals[req.metric] = req.value;
    try { await store.save(db); } catch (e) { return out({ status: 'error', message: 'Not saved: ' + e.message }); }
    const name = req.metric === 'kcal' ? 'Calorie' : 'Protein';
    if (req.value == null) return out({ status: 'ok', message: `${name} goal cleared.` });
    const r = core.apply(db, { intent: 'query', metric: 'all', date: 'today' }, ctx()).result;
    return out({ status: 'ok', message: `${name} goal set to ${core.fmtNum(req.value)}${req.metric === 'kcal' ? ' kcal' : ' g'}.\n` + (core.prettyResult(r) || r.message) });
  }
  if (cmd === 'export') {
    const day = new Date().toISOString().slice(0, 10);
    const csv = store.writeExport(`openintake-${day}.csv`, core.exportCSV(db, { includeDeleted: true }));
    store.writeExport(`openintake-${day}.json`, JSON.stringify(db, null, 2));
    return out({ status: 'ok', message: `Exported to Scriptable/OpenIntake/exports (${csv.split('/').pop()}).` });
  }

  let input2;
  if (cmd === 'label') {
    if (req.model == null && !req.op) {
      return out({ status: 'need_model', message: 'Reading label…', prompt: core.buildLabelPrompt(req.ocr || '', req.note || '', db) });
    }
    if (req.op) input2 = { op: parseOp(req.op) };
    else {
      const p = core.parseModelOutput(req.model);
      let op = p.ok ? p.op : null;
      if (!op || !core.validateOp(op).ok || op.intent !== 'register_food') {
        // Model unavailable or output unusable: deterministic label parser.
        const food = core.parseLabelText(req.ocr || '');
        if (!food) return out({ status: 'error', message: "I couldn't read that label. Try a sharper, straight-on photo." });
        food.name = (req.note || '').trim().slice(0, 60) || 'New food';
        op = { intent: 'register_food', food };
      }
      input2 = { op };
    }
  } else {
    input2 = { text: req.text || '', requestId: req.requestId || null };
    if (req.op) input2.op = parseOp(req.op);
    else if (req.model != null && req.model !== '') input2.model = req.model;
  }

  const { db: next, result } = core.handle(db, input2, ctx());
  if (result.changed) {
    try { await store.save(next); }
    catch (e) { return out({ status: 'error', message: 'Not saved: ' + e.message }); }
  }
  if (note && result.message) result.message += note;
  return out(result);
}

function parseOp(op) {
  if (typeof op !== 'string') return op;
  try { return JSON.parse(op); }
  catch (e) { throw new Error('the "op" value from the Shortcut is not valid JSON (check that the right Dictionary Value is passed)'); }
}

// ---------------------------------------------------------------- debugging

const cut = (s, n) => s == null ? s : (String(s).length > n ? String(s).slice(0, n) + '…[' + String(s).length + ' chars]' : String(s));

// What Shortcuts actually handed us: the most common setup mistakes show up here.
function describeInput(x) {
  if (x == null) return { type: 'nothing', summary: 'no input (in the Run Script action, set Input Type to Text and give it your text)' };
  if (typeof x === 'string') return { type: 'text', summary: `text (${x.length} chars)${viaClipboard ? ' via the clipboard' : ''}`, text: cut(x, 300) };
  if (typeof x !== 'object') return { type: typeof x, summary: typeof x };
  const keys = Object.keys(x);
  const d = { type: 'dictionary', keys, summary: `a dictionary with keys: ${keys.join(', ') || '(none)'}` };
  if (x.cmd != null) d.cmd = cut(x.cmd, 40);
  if (x.text != null) d.text = cut(x.text, 300);
  if (x.model != null) d.model = cut(typeof x.model === 'string' ? x.model : JSON.stringify(x.model), 1500);
  if (x.op != null) d.op = cut(typeof x.op === 'string' ? x.op : JSON.stringify(x.op), 500);
  if (x.ocr != null) d.ocrChars = String(x.ocr).length;
  if (x.note != null) d.note = cut(x.note, 100);
  for (const k of ['text', 'model', 'op', 'cmd']) if (x[k] != null && typeof x[k] === 'object' && k !== 'model' && k !== 'op') d.warning = `"${k}" arrived as ${Array.isArray(x[k]) ? 'a list' : 'a dictionary'}, expected text`;
  return d;
}

// Run one Shortcuts request, record it, and turn any crash into a readable answer.
async function runLogged(param, via) {
  const t0 = Date.now();
  let res, err = null;
  try { res = await runFromShortcut(param); }
  catch (e) {
    err = e;
    res = { status: 'error', message: `OpenIntake hit a problem: ${e.message}. Check today's entries before trying again. To get help: open Scriptable › OpenIntake › Diagnostics › Share debug report.` };
  }
  await storage().appendLog({
    t: new Date().toISOString(), via, ms: Date.now() - t0,
    in: describeInput(param),
    out: { status: res.status, message: cut(res.message, 300), options: res.options, errors: res.errors },
    error: err ? { message: String(err.message), stack: cut(err.stack, 800) } : undefined,
  });
  return res;
}

async function selfTest(store) {
  const lines = [];
  let ok = true;
  const check = (good, text) => { lines.push((good ? '✅ ' : '❌ ') + text); if (!good) ok = false; };
  const info = text => lines.push('ℹ️ ' + text);

  check(core.VERSION === APP_VERSION, `Engine: openintake-core ${core.VERSION || '(old version)'}${core.VERSION === APP_VERSION ? '' : `, but OpenIntake is ${APP_VERSION}. Run "Install OpenIntake" again so the files match.`}`);
  if (STARTER) {
    const packs = Object.keys(STARTER.packs || {});
    check(packs.length > 0, `Generic foods: ${packs.map(k => `${k} (${STARTER.packs[k].foods.length} foods)`).join(', ')}`);
  } else check(false, 'Generic foods: "openintake-starter" is missing. Run "Install OpenIntake" again.');

  info(`Storage: ${store.icloud ? 'iCloud Drive' : 'on this iPhone only (iCloud Drive is off for Scriptable)'} › Scriptable › ${DIR_NAME}`);
  try { store.writeCheck(); check(true, 'Can write files'); }
  catch (e) { check(false, 'Cannot write files: ' + e.message); }

  let db = null;
  try { db = await store.load(); }
  catch (e) { check(false, 'Database: ' + e.message); }
  if (db) {
    const errs = core.validateDb(db);
    const mine = Object.values(db.foods).filter(f => !f.generic).length;
    check(errs.length === 0, `Database: ${db.entries.filter(e => !e.deleted).length} entries, ${mine} of your own foods${errs.length ? '; problems: ' + errs.slice(0, 3).join('; ') : ''}`);
  }

  let loc = '?';
  try { loc = String(Device.locale()); } catch (e) {}
  const region = deviceRegion();
  const pick = STARTER ? core.pickPack(STARTER, (db && db.settings.region) || region) : null;
  info(`Region: iPhone locale ${loc} → ${region || 'unknown'}; generic foods from ${pick ? pick.pack.name : 'nothing'}${pick && pick.fallback ? ' (your region is not bundled yet)' : ''}`);

  // The engine end to end, on a scratch copy (your data is not touched).
  try {
    const scratch = core.emptyDb();
    if (STARTER) {
      core.seedStarter(scratch, STARTER.packs.US);
      const r = core.handle(scratch, { text: 'two eggs' }, ctx()).result;
      check(r.status === 'ok' && /143 kcal/.test(r.message), 'Engine test: "two eggs" → ' + r.message.split(/\.(\s|$)/)[0]);
    } else {
      const reg = core.apply(scratch, { intent: 'register_food', confirmed: true, food: { name: 'Test Bar', basis: { amount: 1, unit: 'unit' }, nutrients: { kcal: 200, protein: 20, carbs: 20, fat: 5 } } }, ctx());
      const r = core.handle(reg.db, { text: 'two test bars' }, ctx()).result;
      check(r.status === 'ok' && /400 kcal/.test(r.message), 'Engine test: "two test bars" → ' + r.message.split(/\.(\s|$)/)[0]);
    }
  } catch (e) { check(false, 'Engine test crashed: ' + e.message); }

  const last = (await store.readLog(50)).map(l => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(x => x && x.via === 'shortcut');
  if (!last.length) info('Shortcuts: no runs yet. Try the Food shortcut, then run this again.');
  else {
    const l = last[last.length - 1];
    check(l.out.status !== 'error', `Last Shortcut run (${new Date(l.t).toLocaleString()}): got ${l.in.summary}; answered "${l.out.status}"${l.out.status === 'error' ? ': ' + l.out.message : ''}`);
    if (l.in.warning) check(false, 'Shortcut setup: ' + l.in.warning);
  }
  return { ok, text: lines.join('\n') };
}

async function debugReport(store) {
  const t = await selfTest(store);
  const dev = [];
  try { dev.push(`${Device.model()} · iOS ${Device.systemVersion()} · ${Device.locale()}`); } catch (e) {}
  return [
    `OpenIntake ${APP_VERSION} debug report · ${new Date().toISOString()}`,
    ...dev,
    '',
    t.text,
    '',
    'Recent runs (newest last). Contains what you said, but not your food database:',
    ...(await store.readLog(40)),
  ].join('\n');
}

// Flatten a result into something Shortcuts handles well: operations are
// passed as JSON text so numbers and nesting survive the round trip.
function out(r) {
  const o = { status: r.status, message: r.message || '' };
  const pretty = core.prettyResult ? core.prettyResult(r) : null;
  if (pretty && pretty !== o.message) o.pretty = pretty;
  if (r.prompt) o.prompt = r.prompt;
  if (r.choices) {
    o.options = Object.keys(r.choices);
    // Shown when the shortcut has no "Choose from List" step: say it again, more precisely.
    o.message = `${o.message} Options: ${o.options.join('; ')}.`;
    o.choices = {};
    for (const k of o.options) o.choices[k] = JSON.stringify(r.choices[k]);
  }
  if (r.confirmOp) o.confirm = JSON.stringify(r.confirmOp);
  if (r.errors) o.errors = r.errors.join('; ');
  return o;
}

// ---------------------------------------------------------------- widget

function nextRefresh() {
  const now = new Date();
  const soon = new Date(now.getTime() + 15 * 60000);
  const midnight = new Date(now); midnight.setHours(24, 1, 0, 0);
  return soon < midnight ? soon : midnight;
}

async function buildWidget(family, param) {
  const w = new ListWidget();
  w.refreshAfterDate = nextRefresh();   // a request; iOS decides when it actually refreshes
  const showProtein = !/noprotein/i.test(param || '');
  let t, goal = null;
  try {
    const db = await storage().load();
    const c = ctx();
    t = core.totalsFor(db, core.localDate(c.now, c.tzOffsetMin, db.settings.dayStartHour));
    goal = db.settings.goals && db.settings.goals.kcal;
  } catch (e) {
    w.addText('⚠︎');
    await storage().appendLog({ t: new Date().toISOString(), via: 'widget', error: { message: String(e.message) } });
    return w;
  }
  const kcal = Math.round(t.kcal).toLocaleString();
  const prot = Math.round(t.protein);
  const mark = t.incomplete.length ? '*' : '';

  if (family === 'accessoryInline') {
    w.addText(`${kcal} kcal${showProtein ? ` · ${prot}g P` : ''}${mark}`);
  } else if (family === 'accessoryCircular') {
    w.addAccessoryWidgetBackground = true;
    const s = w.addStack(); s.layoutVertically(); s.centerAlignContent();
    const a = s.addText(kcal); a.font = Font.boldRoundedSystemFont(kcal.length > 4 ? 14 : 17); a.centerAlignText(); a.minimumScaleFactor = 0.6;
    const b = s.addText(showProtein ? `${prot}P` : 'kcal'); b.font = Font.systemFont(10); b.centerAlignText(); b.textOpacity = 0.7;
  } else {
    // accessoryRectangular, and Home Screen sizes
    const a = w.addText(`${kcal}${goal ? ' / ' + Math.round(goal).toLocaleString() : ''} kcal${mark}`);
    a.font = Font.boldRoundedSystemFont(family === 'accessoryRectangular' ? 16 : 22);
    a.minimumScaleFactor = 0.6;
    if (showProtein) {
      const b = w.addText(`${prot} g protein`);
      b.font = Font.systemFont(family === 'accessoryRectangular' ? 13 : 15);
      b.textOpacity = 0.75;
    }
  }
  return w;
}

// ---------------------------------------------------------------- in-app detail view & editor

async function detailView(startDate) {
  const store = storage();
  let db = (await store.loadReady()).db;
  const c0 = ctx();
  let date = startDate || core.localDate(c0.now, c0.tzOffsetMin, db.settings.dayStartHour);
  const table = new UITable();
  table.showSeparators = true;

  const commit = async (op) => {
    const { db: next, result } = core.apply(db, op, ctx());
    if (result.changed) {
      try { await store.save(next); db = next; }
      catch (e) { await say('Not saved', e.message); return; }
    } else if (result.status !== 'ok') {
      await say('Not changed', result.message);
    }
    render();
  };

  function render() {
    table.removeAllRows();
    const t = core.totalsFor(db, date);
    const head = new UITableRow(); head.isHeader = true; head.height = 70;
    head.addText(`${Math.round(t.kcal).toLocaleString()} kcal`, `${fmt(t.protein)} g protein · ${fmt(t.carbs)} g carbs · ${fmt(t.fat)} g fat${t.incomplete.length ? ' · incomplete: ' + t.incomplete.join(', ') : ''}`);
    table.addRow(head);

    const nav = new UITableRow();
    const prev = nav.addButton('◀︎'); prev.leftAligned(); prev.onTap = () => { date = core.shiftDate(date, -1); render(); };
    const mid = nav.addText(date); mid.centerAligned();
    const nxt = nav.addButton('▶︎'); nxt.rightAligned(); nxt.onTap = () => { date = core.shiftDate(date, 1); render(); };
    table.addRow(nav);

    const es = db.entries.filter(e => e.date === date).sort((a, b) => a.ts < b.ts ? -1 : 1);
    if (!es.some(e => !e.deleted)) {
      const r = new UITableRow(); r.addText('Nothing logged.').titleOpacity = 0.5; table.addRow(r);
    }
    for (const e of es) {
      const r = new UITableRow(); r.height = 56;
      const time = new Date(e.ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      const cell = r.addText(e.deleted ? `(deleted) ${e.name}` : e.name, `${time} · ${qtyLabel(e)} · ${fmt(e.nutrients.kcal)} kcal · ${fmt(e.nutrients.protein)} g P`);
      if (e.deleted) { cell.titleOpacity = 0.4; cell.subtitleOpacity = 0.4; }
      r.dismissOnSelect = false;
      r.onSelect = () => entryMenu(e);
      table.addRow(r);
    }
    const tools = new UITableRow();
    const exp = tools.addButton('Export'); exp.onTap = () => exportData();
    const und = tools.addButton('Undo last'); und.onTap = () => commit({ intent: 'undo' });
    const dia = tools.addButton('Diagnostics'); dia.onTap = async () => { await diagnostics(store); db = (await store.loadReady()).db; render(); };
    table.addRow(tools);
    const add = new UITableRow();
    const tryIt = add.addButton('＋ Type a command'); tryIt.onTap = async () => { await tryCommand(); db = (await store.loadReady()).db; render(); };
    table.addRow(add);
    table.reload();
  }

  async function entryMenu(e) {
    const a = new Alert();
    a.title = e.name;
    a.message = `${qtyLabel(e)} · ${fmt(e.nutrients.kcal)} kcal · ${fmt(e.nutrients.protein)} g protein`;
    if (e.deleted) a.addAction('Restore');
    else { a.addAction('Change amount'); a.addDestructiveAction('Delete'); }
    a.addCancelAction('Cancel');
    const i = await a.presentSheet();
    if (i === -1) return;
    if (e.deleted) return commit({ intent: 'restore_entry', entryId: e.id });
    if (i === 1) return commit({ intent: 'delete_entry', entryId: e.id });
    const q = new Alert();
    q.title = 'New amount';
    q.message = `Currently ${qtyLabel(e)}. Unit: ${e.unit}.`;
    q.addTextField(String(e.amount), String(e.amount));
    q.addAction('Save'); q.addCancelAction('Cancel');
    if (await q.present() === -1) return;
    const v = parseFloat(q.textFieldValue(0).replace(',', '.'));
    if (!(v > 0)) return say('Not changed', 'Enter a number above 0.');
    return commit({ intent: 'edit_entry', entryId: e.id, quantity: v });
  }

  async function exportData() {
    const day = new Date().toISOString().slice(0, 10);
    const csv = core.exportCSV(db, { includeDeleted: true });
    store.writeExport(`openintake-${day}.csv`, csv);
    store.writeExport(`openintake-${day}.json`, JSON.stringify(db, null, 2));
    const a = new Alert();
    a.title = 'Exported';
    a.message = 'Saved CSV and JSON to Files › Scriptable › OpenIntake › exports.';
    a.addAction('Share CSV'); a.addCancelAction('Done');
    if (await a.present() === 0) await ShareSheet.present([csv]);
  }

  render();
  await table.present(false);
}

function fmt(x) { return x == null ? '?' : core.fmtNum(x); }
function qtyLabel(e) {
  if (e.unit === 'unit') return `${fmt(e.amount)}×`;
  if (e.unit === 'serving') return `${fmt(e.amount)} serving${e.amount === 1 ? '' : 's'}`;
  if (e.unit === 'kcal') return `${fmt(e.amount)} kcal worth`;
  return `${fmt(e.amount)} ${e.unit}`;
}
async function say(title, msg) { const a = new Alert(); a.title = title; a.message = msg; a.addAction('OK'); await a.present(); }

// Long text with Copy / Share buttons.
async function showText(title, text) {
  const a = new Alert(); a.title = title; a.message = text;
  a.addAction('Copy'); a.addAction('Share'); a.addCancelAction('Done');
  const i = await a.present();
  if (i === 0) Pasteboard.copy(text);
  if (i === 1) await ShareSheet.present([text]);
}

async function diagnostics(store) {
  const a = new Alert();
  a.title = `OpenIntake ${APP_VERSION}`;
  a.message = 'Check the setup, or send a report to whoever is helping you.';
  a.addAction('Run self-test');
  a.addAction('Share debug report');
  a.addAction('Type a command');
  a.addAction('Change region');
  a.addDestructiveAction('Clear debug log');
  a.addCancelAction('Close');
  const i = await a.presentSheet();
  if (i === 0) { const t = await selfTest(store); await showText(t.ok ? 'All good' : 'Something needs fixing', t.text); }
  if (i === 1) {
    const text = await debugReport(store);
    Pasteboard.copy(text);
    await showText('Debug report copied', 'The report is on your clipboard: paste it into a message.\n\n' + text.slice(0, 1500) + (text.length > 1500 ? '\n…' : ''));
  }
  if (i === 2) await tryCommand();
  if (i === 3) {
    const r = new Alert(); r.title = 'Region for generic foods'; r.message = 'Your own foods and past entries do not change.';
    r.addAction('Canada (CA)'); r.addAction('United States (US)'); r.addCancelAction('Cancel');
    const j = await r.present();
    if (j >= 0) { const res = await runLogged({ cmd: 'region', region: j === 0 ? 'CA' : 'US' }, 'app'); await say('Region', res.message); }
  }
  if (i === 4) { store.clearLog(); await say('Cleared', 'The debug log is empty.'); }
}

// The Food shortcut's flow without Shortcuts (and without Apple's model):
// handy for testing, and for logging by typing.
async function tryCommand() {
  const a = new Alert();
  a.title = 'Type a command';
  a.message = 'Anything you would say, e.g. "two eggs and a banana" or "undo".';
  a.addTextField('two eggs and a banana');
  a.addAction('Run'); a.addCancelAction('Cancel');
  if (await a.present() === -1) return;
  const text = a.textFieldValue(0).trim();
  if (text) await converse(text, false);
}

// Apple's model only runs inside Shortcuts, so voice mode borrows it: a
// two-action helper shortcut ("OpenIntake AI": Use Model on the input, then
// Stop and Output) is run via x-callback-url and its answer comes back here.
const AI_SHORTCUT = 'OpenIntake AI';
async function askModel(prompt) {
  const cb = new CallbackURL('shortcuts://x-callback-url/run-shortcut');
  cb.addParameter('name', AI_SHORTCUT);
  cb.addParameter('input', 'text');
  cb.addParameter('text', prompt);
  const res = await cb.open();
  const answer = res && (res.result != null ? res.result : res.output);
  if (answer == null || String(answer).trim() === '') throw new Error(`the "${AI_SHORTCUT}" shortcut gave no answer`);
  return String(answer);
}

// One command, start to finish, with questions asked as pop-ups.
async function converse(text, speak) {
  const done = async (title, msg) => {
    if (speak) { try { Speech.speak(spoken(title, msg)); } catch (e) {} }
    await say(title, msg);
  };
  let r = await runLogged({ cmd: 'log', text }, 'app');
  let aiProblem = null, triedAI = false;
  for (let round = 0; round < 4; round++) {
    if (r.status === 'need_model' && !triedAI) {
      triedAI = true;
      let answer = null;
      try { answer = await askModel(r.prompt); }
      catch (e) { aiProblem = e.message || String(e); break; }
      r = await runLogged({ cmd: 'log', text, model: answer }, 'app');
    } else if (r.status === 'choose') {
      const c = new Alert(); c.title = (r.message || 'Which one?').replace(/ Options: [\s\S]*$/, '');
      for (const o of r.options) c.addAction(o);
      c.addCancelAction('Cancel');
      const i = await c.presentSheet();
      if (i === -1) return done('Cancelled', 'Nothing was changed.');
      r = await runLogged({ cmd: 'log', text, op: r.choices[r.options[i]] }, 'app');
    } else if (r.status === 'confirm') {
      const c = new Alert(); c.title = 'Confirm'; c.message = r.message;
      c.addAction('OK'); c.addCancelAction('Cancel');
      if (await c.present() === -1) return done('Cancelled', 'Nothing was changed.');
      r = await runLogged({ cmd: 'log', text, op: r.confirm }, 'app');
    } else break;
  }
  if (r.status === 'need_model') return done("Didn't catch that", `I heard "${text}" but couldn't work it out on my own, and Apple's AI wasn't available (${aiProblem || 'no answer'}). Check the "${AI_SHORTCUT}" shortcut exists (2 actions: Use Model, Stop and Output), or try simpler wording like "2 eggs".`);
  await done(r.status === 'ok' ? 'Done' : 'Result', r.message);
}

// A short, natural version for reading aloud.
function spoken(title, msg) {
  const t = msg.match(/Today: ([\d,.]+) kcal, ([\d.]+) g protein/);
  if (title === 'Done' && /^Logged /.test(msg) && t) return `Logged. Today, ${t[1].replace(/,/g, '')} calories and ${Math.round(parseFloat(t[2]))} grams of protein.`;
  return msg.replace(/\([^)]*\)/g, '').replace(/\bkcal\b/g, 'calories').replace(/(\d) g\b/g, '$1 grams').replace(/\s+/g, ' ').trim();
}

// Voice mode: opened by a one-action shortcut (Open URLs
// scriptable:///run/OpenIntake?view=voice). Listens, logs, asks, answers.
async function voice(speak) {
  let text = '';
  try { text = String(await Dictation.start() || '').trim(); }
  catch (e) { /* dictation unavailable or cancelled: offer typing */ }
  if (!text) return tryCommand();
  await converse(text, !!speak);
}

// ---------------------------------------------------------------- shortcut input

// Where a Shortcut's input can come from, in order: the action's input, its
// Texts list, or (fallback for Input Type: None) clipboard text starting with
// "oi:", which is cleared after reading so it's never used twice.
let viaClipboard = false;
function shortcutInput(param) {
  let x = param != null ? param : args.shortcutParameter;
  // Input Type "Text" with items added below it can arrive as a list of texts.
  if (Array.isArray(x)) x = x.length ? x.map(v => (v != null && typeof v === 'object') ? JSON.stringify(v) : String(v)).join('\n') : null;
  if (x == null && args.plainTexts && args.plainTexts.length) x = args.plainTexts.join('\n');
  if (x == null && !config.runsInWidget && (config.runsWithSiri || config.runsInApp === false)) {
    try {
      const clip = Pasteboard.paste();
      const m = typeof clip === 'string' && clip.match(/^\s*oi:[ \t]?([\s\S]*)$/i);
      if (m) { x = m[1]; viaClipboard = true; Pasteboard.copy(''); }
    } catch (e) { /* no clipboard access */ }
  }
  return x;
}

// Text in, text out, for the background Food shortcut: returns either the
// answer to show, or (when Apple's model is needed) the model prompt, which
// always starts with "You convert". Questions are answered by running Food
// again: say the option you mean, or "yes".
async function shortcutText(param) {
  const r = await handleShortcut(param);
  if (r.status === 'need_model') return r.prompt;
  if (r.status === 'choose') {
    const q = r.message.replace(/ Options: [\s\S]*$/, '');
    return `${q}\n${(r.options || []).map(o => '• ' + o).join('\n')}\nPress Food again and say one.`;
  }
  if (r.status === 'confirm') {
    const m = r.message.replace(/^Save (.+?): (per [\s\S]+)\?$/, (all, name, rest) => `Save ${name}?\n${rest[0].toUpperCase() + rest.slice(1).replace(/, /g, ' · ')}`);
    return /register_food/.test(r.confirm || '') ? m : m + '\nPress Food again and say "yes".';
  }
  return r.pretty || r.message;
}

async function handleShortcut(param) {
  if (setupProblem) return { status: 'error', message: setupProblem };
  return runLogged(shortcutInput(param), 'shortcut');
}


// ---------------------------------------------------------------- app screen (tap the widget)

// The page (scriptable/ui/app.html) is built into APP_HTML by tools/build-ui.js.
// BEGIN APP_HTML
const APP_HTML = "<!DOCTYPE html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover\">\n<title>OpenIntake</title>\n<style>\n:root {\n  --bg: #f2f2f7; --card: #ffffff; --text: #111114; --muted: #6e6e76; --line: rgba(60,60,67,.14);\n  --accent: #ff6b2c; --protein: #2f7cf6; --carbs: #f2b10f; --fat: #b05cf0; --good: #28a745; --bad: #e5484d;\n  --field: #e9e9ee; --sheet: #ffffff; --shadow: 0 1px 2px rgba(0,0,0,.06);\n}\n@media (prefers-color-scheme: dark) {\n  :root { --bg: #000; --card: #1c1c1e; --text: #f5f5f7; --muted: #98989f; --line: rgba(255,255,255,.1);\n    --field: #2c2c2e; --sheet: #1c1c1e; --shadow: none; }\n}\n* { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }\nhtml, body { margin: 0; background: var(--bg); color: var(--text);\n  font: 16px/1.35 -apple-system, BlinkMacSystemFont, \"SF Pro Text\", system-ui, sans-serif; }\nbody { padding: calc(env(safe-area-inset-top) + 8px) 0 calc(env(safe-area-inset-bottom) + 140px); }\nbutton { font: inherit; color: inherit; border: 0; background: none; padding: 0; cursor: pointer; }\ninput { font: inherit; color: var(--text); }\n.wrap { max-width: 560px; margin: 0 auto; padding: 0 16px; }\nh1 { font-size: 30px; font-weight: 700; margin: 6px 0 2px; letter-spacing: -.02em; }\nh2 { font-size: 13px; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); margin: 22px 4px 8px; }\n.sub { color: var(--muted); font-size: 14px; }\n.card { background: var(--card); border-radius: 16px; box-shadow: var(--shadow); overflow: hidden; }\n.pad { padding: 16px; }\n.row { display: flex; align-items: center; gap: 12px; padding: 12px 16px; border-top: 1px solid var(--line); min-height: 52px; width: 100%; text-align: left; }\n.row:first-child { border-top: 0; }\n.row .main { flex: 1; min-width: 0; }\n.row .title { font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }\n.row .meta { color: var(--muted); font-size: 13px; margin-top: 1px; }\n.row .num { text-align: right; font-variant-numeric: tabular-nums; }\n.row .num b { font-weight: 600; }\n.row .num div { color: var(--muted); font-size: 13px; }\n.row.dead .title, .row.dead .num { opacity: .4; text-decoration: line-through; }\n.chev::after { content: \"›\"; color: var(--muted); font-size: 22px; margin-left: 4px; }\n.badge { display: inline-block; font-size: 11px; font-weight: 600; padding: 2px 7px; border-radius: 99px; background: var(--field); color: var(--muted); margin-left: 6px; vertical-align: 1px; }\n.badge.on { background: var(--accent); color: #fff; }\n\n.daynav { display: flex; align-items: center; justify-content: space-between; }\n.daynav button { width: 40px; height: 40px; border-radius: 20px; font-size: 22px; color: var(--accent); }\n.daynav button:disabled { opacity: .25; }\n.daynav .mid { text-align: center; flex: 1; }\n\n.hero { display: flex; align-items: center; gap: 18px; padding: 18px; }\n.ring { position: relative; width: 132px; height: 132px; flex: none; }\n.ring svg { transform: rotate(-90deg); }\n.ring .in { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; }\n.ring .big { font-size: 28px; font-weight: 700; letter-spacing: -.02em; font-variant-numeric: tabular-nums; }\n.ring .small { font-size: 12px; color: var(--muted); }\n.macros { flex: 1; display: grid; gap: 12px; }\n.macro .lbl { display: flex; justify-content: space-between; font-size: 14px; }\n.macro .lbl span:last-child { color: var(--muted); font-variant-numeric: tabular-nums; }\n.bar { height: 7px; border-radius: 4px; background: var(--field); margin-top: 5px; overflow: hidden; }\n.bar i { display: block; height: 100%; border-radius: 4px; }\n.note { font-size: 12px; color: var(--muted); padding: 0 18px 14px; margin-top: -6px; }\n\n.empty { text-align: center; color: var(--muted); padding: 34px 16px; }\n.empty b { display: block; color: var(--text); font-size: 17px; margin-bottom: 4px; }\n\n.composer { position: fixed; left: 0; right: 0; bottom: calc(env(safe-area-inset-bottom) + 58px); padding: 8px 12px; background: linear-gradient(to top, var(--bg) 70%, transparent); }\n.composer form { max-width: 560px; margin: 0 auto; display: flex; gap: 8px; background: var(--card); border-radius: 24px; padding: 5px 5px 5px 16px; box-shadow: 0 4px 18px rgba(0,0,0,.12); }\n.composer input { flex: 1; border: 0; outline: 0; background: none; min-width: 0; }\n.composer button { width: 38px; height: 38px; border-radius: 19px; background: var(--accent); color: #fff; font-size: 20px; font-weight: 700; }\n\n.tabs { position: fixed; left: 0; right: 0; bottom: 0; display: flex; justify-content: space-around; padding: 6px 0 calc(env(safe-area-inset-bottom) + 6px);\n  background: color-mix(in srgb, var(--card) 88%, transparent); backdrop-filter: blur(20px); -webkit-backdrop-filter: blur(20px); border-top: 1px solid var(--line); }\n.tabs button { display: flex; flex-direction: column; align-items: center; gap: 2px; font-size: 11px; color: var(--muted); width: 25%; padding: 4px 0; }\n.tabs button svg { width: 24px; height: 24px; }\n.tabs button.on { color: var(--accent); }\n\n.stat { display: grid; grid-template-columns: repeat(3, 1fr); text-align: center; padding: 16px 8px; }\n.stat b { display: block; font-size: 22px; font-variant-numeric: tabular-nums; }\n.stat span { font-size: 12px; color: var(--muted); }\n.hbar { height: 6px; border-radius: 3px; background: var(--field); margin-top: 6px; overflow: hidden; }\n.hbar i { display: block; height: 100%; background: var(--accent); border-radius: 3px; }\n.hbar i.over { background: var(--bad); }\n\n.search { display: flex; align-items: center; gap: 8px; background: var(--field); border-radius: 12px; padding: 9px 12px; margin: 10px 0 4px; }\n.search input { border: 0; outline: 0; background: none; flex: 1; }\n.seg { display: flex; background: var(--field); border-radius: 10px; padding: 2px; }\n.seg button { flex: 1; padding: 7px 0; border-radius: 8px; font-size: 14px; font-weight: 500; }\n.seg button.on { background: var(--card); box-shadow: 0 1px 3px rgba(0,0,0,.15); }\n.field { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 16px; border-top: 1px solid var(--line); }\n.field:first-child { border-top: 0; }\n.field input { width: 110px; text-align: right; border: 0; background: var(--field); border-radius: 8px; padding: 7px 10px; outline: 0; }\n.btn { display: block; width: 100%; padding: 14px; border-radius: 14px; background: var(--accent); color: #fff; font-weight: 600; text-align: center; margin-top: 10px; }\n.btn.alt { background: var(--field); color: var(--text); }\n.btn.danger { background: transparent; color: var(--bad); }\n.link { color: var(--accent); font-weight: 500; }\n\n.scrim { position: fixed; inset: 0; background: rgba(0,0,0,.35); opacity: 0; pointer-events: none; transition: opacity .2s; z-index: 10; }\n.scrim.on { opacity: 1; pointer-events: auto; }\n.sheet { position: fixed; left: 0; right: 0; bottom: 0; z-index: 11; background: var(--sheet); border-radius: 20px 20px 0 0;\n  padding: 8px 18px calc(env(safe-area-inset-bottom) + 18px); transform: translateY(105%); transition: transform .25s ease; max-height: 86vh; overflow: auto; }\n.sheet.on { transform: none; }\n.sheet .grab { width: 38px; height: 5px; border-radius: 3px; background: var(--line); margin: 0 auto 12px; }\n.sheet h3 { margin: 0 0 4px; font-size: 20px; }\n.sheet .msg { white-space: pre-wrap; margin: 6px 0 4px; }\n.nut { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin: 14px 0 6px; text-align: center; }\n.nut div { background: var(--field); border-radius: 12px; padding: 10px 4px; }\n.nut b { display: block; font-size: 18px; font-variant-numeric: tabular-nums; }\n.nut span { font-size: 11px; color: var(--muted); }\n.qty { display: flex; align-items: center; gap: 10px; margin-top: 14px; }\n.qty button { width: 44px; height: 44px; border-radius: 22px; background: var(--field); font-size: 22px; }\n.qty input { flex: 1; text-align: center; font-size: 22px; font-weight: 600; border: 0; background: var(--field); border-radius: 12px; padding: 8px; outline: 0; min-width: 0; }\n.qty .unit { color: var(--muted); min-width: 52px; }\n\n.toast { position: fixed; left: 12px; right: 12px; top: calc(env(safe-area-inset-top) + 10px); z-index: 20; max-width: 540px; margin: 0 auto;\n  background: var(--card); color: var(--text); border-radius: 16px; padding: 12px 14px; box-shadow: 0 8px 30px rgba(0,0,0,.22);\n  display: flex; gap: 10px; align-items: flex-start; transform: translateY(-140%); transition: transform .25s ease; }\n.toast.on { transform: none; }\n.toast .t { flex: 1; white-space: pre-wrap; font-size: 14px; }\n.toast.err { border-left: 4px solid var(--bad); }\n.busy { position: fixed; top: calc(env(safe-area-inset-top) + 14px); right: 16px; width: 18px; height: 18px; border-radius: 50%;\n  border: 2px solid var(--line); border-top-color: var(--accent); animation: spin .7s linear infinite; display: none; z-index: 21; }\n.busy.on { display: block; }\n@keyframes spin { to { transform: rotate(360deg); } }\n</style>\n</head>\n<body>\n<div id=\"view\"></div>\n<div class=\"composer\" id=\"composer\"><form id=\"cmdform\" autocomplete=\"off\">\n  <input id=\"cmd\" placeholder=\"Log food or ask…\" enterkeyhint=\"send\">\n  <button type=\"submit\" aria-label=\"Send\">↑</button>\n</form></div>\n<nav class=\"tabs\" id=\"tabs\"></nav>\n<div class=\"scrim\" id=\"scrim\"></div>\n<div class=\"sheet\" id=\"sheet\"></div>\n<div class=\"toast\" id=\"toast\"></div>\n<div class=\"busy\" id=\"busy\"></div>\n<script>\n'use strict';\n// ---- bridge: Scriptable waits on __wait(completion); the page queues taps.\nvar queue = [], waiter = null;\nfunction send(a) {\n  document.getElementById('busy').classList.add('on');\n  if (waiter) { var w = waiter; waiter = null; w(JSON.stringify(a)); } else queue.push(a);\n}\nwindow.__wait = function (cb) { if (queue.length) cb(JSON.stringify(queue.shift())); else waiter = cb; };\n\nvar S = null, tab = 'today', search = '', openSheet = null, toastTimer = null;\nvar ICONS = {\n  today: '<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\"><circle cx=\"12\" cy=\"12\" r=\"8.5\"/><path d=\"M12 7.5V12l3 2\"/></svg>',\n  history: '<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\"><path d=\"M5 20V11M10 20V5M15 20v-7M20 20V8\"/></svg>',\n  foods: '<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\"><path d=\"M4 7h16M4 12h16M4 17h10\"/></svg>',\n  settings: '<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\"><circle cx=\"12\" cy=\"12\" r=\"3\"/><path d=\"M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1\"/></svg>'\n};\n\nfunction esc(s) { return String(s == null ? '' : s).replace(/[&<>\"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;', \"'\": '&#39;' }[c]; }); }\nfunction n0(x) { return x == null ? '–' : Math.round(x).toLocaleString('en-US'); }\nfunction n1(x) { return x == null ? '–' : (Math.abs(x) >= 10 ? Math.round(x) : Math.round(x * 10) / 10).toLocaleString('en-US'); }\nfunction pct(v, g) { return g ? Math.max(0, Math.min(100, v / g * 100)) : 0; }\nfunction $(id) { return document.getElementById(id); }\n\nwindow.__render = function (state, note) {\n  $('busy').classList.remove('on');\n  if (state) S = state;\n  if (note && note.ask) showAsk(note.ask);\n  else if (note && note.info) showInfo(note.info.title, note.info.text);\n  else if (openSheet && openSheet.keep) refreshSheet();\n  else closeSheet();\n  if (note && note.toast) toast(note.toast, note.error, note.undo);\n  draw();\n};\n\nfunction draw() {\n  if (!S) { $('view').innerHTML = '<div class=\"empty\"><b>Loading…</b></div>'; return; }\n  $('tabs').innerHTML = ['today', 'history', 'foods', 'settings'].map(function (t) {\n    var label = { today: 'Today', history: 'History', foods: 'My Foods', settings: 'Settings' }[t];\n    return '<button data-tab=\"' + t + '\" class=\"' + (tab === t ? 'on' : '') + '\">' + ICONS[t] + label + '</button>';\n  }).join('');\n  $('composer').style.display = tab === 'today' || tab === 'foods' ? '' : 'none';\n  $('view').innerHTML = '<div class=\"wrap\">' + ({ today: viewToday, history: viewHistory, foods: viewFoods, settings: viewSettings })[tab]() + '</div>';\n  if (tab === 'foods') {\n    var si = $('search');\n    si.oninput = function () { search = si.value; var pos = si.selectionStart; draw(); var n = $('search'); n.focus(); n.setSelectionRange(pos, pos); };\n  }\n}\n\n// ---- Today\nfunction viewToday() {\n  var d = S.day, t = d.totals, g = S.goals || {};\n  var kg = g.kcal, left = kg ? kg - t.kcal : null;\n  var R = 58, C = 2 * Math.PI * R, frac = kg ? Math.min(1, t.kcal / kg) : (t.kcal > 0 ? 1 : 0);\n  var over = kg && t.kcal > kg;\n  var h = '<div class=\"daynav\"><button data-day=\"' + d.prev + '\" aria-label=\"Previous day\">‹</button>' +\n    '<div class=\"mid\"><h1>' + esc(d.label) + '</h1><div class=\"sub\">' + esc(d.long) + '</div></div>' +\n    '<button data-day=\"' + d.next + '\" ' + (d.isToday ? 'disabled' : '') + ' aria-label=\"Next day\">›</button></div>';\n  h += '<div class=\"card\" style=\"margin-top:12px\"><div class=\"hero\"><div class=\"ring\">' +\n    '<svg width=\"132\" height=\"132\"><circle cx=\"66\" cy=\"66\" r=\"' + R + '\" fill=\"none\" stroke=\"var(--field)\" stroke-width=\"12\"/>' +\n    '<circle cx=\"66\" cy=\"66\" r=\"' + R + '\" fill=\"none\" stroke=\"' + (over ? 'var(--bad)' : 'var(--accent)') + '\" stroke-width=\"12\" stroke-linecap=\"round\" stroke-dasharray=\"' + (C * frac) + ' ' + C + '\"/></svg>' +\n    '<div class=\"in\"><div class=\"big\">' + n0(t.kcal) + '</div><div class=\"small\">' +\n    (kg ? (over ? n0(-left) + ' over' : n0(left) + ' left') : 'kcal') + '</div></div></div><div class=\"macros\">' +\n    macro('Protein', t.protein, g.protein, 'var(--protein)', t.unknown.indexOf('protein') >= 0) +\n    macro('Carbs', t.carbs, null, 'var(--carbs)', t.unknown.indexOf('carbs') >= 0) +\n    macro('Fat', t.fat, null, 'var(--fat)', t.unknown.indexOf('fat') >= 0) +\n    '</div></div>';\n  var notes = [];\n  if (kg) notes.push('Goal ' + n0(kg) + ' kcal');\n  if (t.estimated) notes.push('~ includes estimates');\n  else if (t.incomplete.length) notes.push('some foods have no ' + t.incomplete.join('/') + ' data');\n  if (notes.length) h += '<div class=\"note\">' + esc(notes.join(' · ')) + '</div>';\n  h += '</div>';\n  if (!d.meals.length) {\n    h += '<div class=\"empty\"><b>Nothing logged' + (d.isToday ? ' yet' : '') + '</b>Press the Action Button and say what you ate,<br>or type it below.</div>';\n  }\n  d.meals.forEach(function (m) {\n    h += '<h2>' + esc(m.name) + ' <span style=\"float:right\">' + n0(m.kcal) + ' kcal</span></h2><div class=\"card\">';\n    m.entries.forEach(function (e) {\n      h += '<button class=\"row' + (e.deleted ? ' dead' : '') + '\" data-entry=\"' + e.id + '\"><div class=\"main\"><div class=\"title\">' + esc(e.title) + '</div>' +\n        '<div class=\"meta\">' + esc(e.qty) + ' · ' + esc(e.time) + (e.deleted ? ' · deleted' : '') + '</div></div>' +\n        '<div class=\"num\"><b>' + (e.estimate ? '~' : '') + n0(e.kcal) + '</b><div>' + (e.protein == null ? '–' : n1(e.protein) + ' g P') + '</div></div></button>';\n    });\n    h += '</div>';\n  });\n  return h;\n}\nfunction macro(name, v, goal, color, unknown) {\n  return '<div class=\"macro\"><div class=\"lbl\"><span>' + name + '</span><span>' + (unknown ? '?' : n1(v) + (goal ? ' / ' + n0(goal) : '') + ' g') + '</span></div>' +\n    '<div class=\"bar\"><i style=\"width:' + (goal ? pct(v, goal) : Math.min(100, (v || 0) / 1.5)) + '%;background:' + color + '\"></i></div></div>';\n}\n\n// ---- History\nfunction viewHistory() {\n  var hs = S.history, g = S.goals || {};\n  var logged = hs.filter(function (d) { return d.count > 0; });\n  var week = logged.filter(function (d) { return d.daysAgo < 7; });\n  var avg = function (arr, k) { return arr.length ? arr.reduce(function (s, d) { return s + (d[k] || 0); }, 0) / arr.length : null; };\n  var h = '<h1>History</h1><div class=\"sub\">Last 30 days</div>';\n  h += '<div class=\"card\" style=\"margin-top:14px\"><div class=\"stat\"><div><b>' + n0(avg(week, 'kcal')) + '</b><span>avg kcal · 7 days</span></div>' +\n    '<div><b>' + n0(avg(week, 'protein')) + ' g</b><span>avg protein · 7 days</span></div>' +\n    '<div><b>' + logged.length + '</b><span>days logged</span></div></div></div>';\n  var max = Math.max.apply(null, [g.kcal || 0].concat(hs.map(function (d) { return d.kcal; })).concat([1]));\n  h += '<h2>Days</h2><div class=\"card\">';\n  var shown = hs.filter(function (d) { return d.count > 0 || d.daysAgo === 0; });\n  shown.forEach(function (d) {\n    var over = g.kcal && d.kcal > g.kcal;\n    h += '<button class=\"row\" data-day=\"' + d.date + '\" data-go=\"today\"><div class=\"main\"><div class=\"title\">' + esc(d.label) + '</div>' +\n      (d.count ? '<div class=\"hbar\"><i class=\"' + (over ? 'over' : '') + '\" style=\"width:' + pct(d.kcal, max) + '%\"></i></div>' : '<div class=\"meta\">nothing logged</div>') +\n      '</div><div class=\"num\">' + (d.count ? '<b>' + n0(d.kcal) + '</b><div>' + n1(d.protein) + ' g P</div>' : '') + '</div><span class=\"chev\"></span></button>';\n  });\n  h += '</div>';\n  if (shown.length < 2) h += '<div class=\"sub\" style=\"text-align:center;margin:14px\">Days you log show up here.</div>';\n  return h;\n}\n\n// ---- Foods\nfunction match(s) { var q = search.trim().toLowerCase(); return !q || String(s).toLowerCase().indexOf(q) >= 0; }\nfunction viewFoods() {\n  var F = S.foods, h = '<h1>My Foods</h1>';\n  h += '<div class=\"search\"><span style=\"color:var(--muted)\">⌕</span><input id=\"search\" placeholder=\"Search foods\" value=\"' + esc(search) + '\"></div>';\n  var groups = F.mine.map(function (g) { return { name: g.name, items: g.items.filter(function (f) { return match(f.name) || match(g.name); }) }; }).filter(function (g) { return g.items.length; });\n  if (!F.mine.length && !search) h += '<div class=\"card pad sub\" style=\"margin-top:14px\">Products you add with <b>Scan Label</b> show up here. Same kind of food (two protein bars) = variants: pick the default, archive old ones.</div>';\n  groups.forEach(function (g) {\n    h += '<h2>' + esc(g.name) + '</h2><div class=\"card\">';\n    g.items.forEach(function (f) { h += foodRow(f); });\n    h += '</div>';\n  });\n  var rs = F.recipes.filter(function (r) { return match(r.name); });\n  if (rs.length) {\n    h += '<h2>Saved meals</h2><div class=\"card\">';\n    rs.forEach(function (r) {\n      h += '<button class=\"row\" data-recipe=\"' + r.id + '\"><div class=\"main\"><div class=\"title\">' + esc(r.name) + '</div><div class=\"meta\">' + esc(r.parts) + '</div></div>' +\n        '<div class=\"num\"><b>' + n0(r.kcal) + '</b><div>' + n1(r.protein) + ' g P</div></div><span class=\"chev\"></span></button>';\n    });\n    h += '</div>';\n  }\n  var al = F.aliases.filter(function (a) { return match(a.alias) || match(a.food); });\n  if (al.length) {\n    h += '<h2>Nicknames</h2><div class=\"card\">';\n    al.forEach(function (a) { h += '<div class=\"row\"><div class=\"main\"><div class=\"title\">“' + esc(a.alias) + '”</div><div class=\"meta\">means ' + esc(a.food) + '</div></div></div>'; });\n    h += '</div>';\n  }\n  var gen = F.generic.filter(function (f) { return match(f.name); });\n  h += '<h2>Generic foods · ' + esc(S.settings.packName) + '</h2><div class=\"card\">';\n  (search ? gen : gen.slice(0, 12)).forEach(function (f) { h += foodRow(f); });\n  if (!search && gen.length > 12) h += '<div class=\"row\"><div class=\"main meta\">' + (gen.length - 12) + ' more: search to find them</div></div>';\n  if (search && !gen.length) h += '<div class=\"row\"><div class=\"main meta\">No generic food matches “' + esc(search) + '”</div></div>';\n  return h + '</div>';\n}\nfunction foodRow(f) {\n  return '<button class=\"row' + (f.archived ? ' dead' : '') + '\" data-food=\"' + f.id + '\"><div class=\"main\"><div class=\"title\">' + esc(f.name) +\n    (f.isDefault ? '<span class=\"badge on\">default</span>' : '') + (f.archived ? '<span class=\"badge\">archived</span>' : '') + '</div>' +\n    '<div class=\"meta\">' + esc(f.per) + '</div></div><div class=\"num\"><b>' + n0(f.kcal) + '</b><div>' + (f.protein == null ? '–' : n1(f.protein) + ' g P') + '</div></div><span class=\"chev\"></span></button>';\n}\nfunction findFood(id) {\n  var all = S.foods.generic.slice();\n  S.foods.mine.forEach(function (g) { all = all.concat(g.items); });\n  return all.filter(function (f) { return f.id === id; })[0];\n}\n\n// ---- Settings\nfunction viewSettings() {\n  var g = S.goals || {}, st = S.settings;\n  var h = '<h1>Settings</h1>';\n  h += '<h2>Daily goals</h2><div class=\"card\"><div class=\"field\"><span>Calories</span><input id=\"gk\" inputmode=\"numeric\" placeholder=\"none\" value=\"' + (g.kcal || '') + '\"></div>' +\n    '<div class=\"field\"><span>Protein (g)</span><input id=\"gp\" inputmode=\"numeric\" placeholder=\"none\" value=\"' + (g.protein || '') + '\"></div></div>' +\n    '<button class=\"btn\" data-act=\"goals\">Save goals</button>';\n  h += '<h2>Generic food data</h2><div class=\"card pad\"><div class=\"seg\">' + st.regions.map(function (r) {\n    return '<button data-region=\"' + r.id + '\" class=\"' + (st.region === r.id ? 'on' : '') + '\">' + esc(r.label) + '</button>';\n  }).join('') + '</div><div class=\"sub\" style=\"margin-top:10px\">' + esc(st.packName) + '. Past entries never change.</div></div>';\n  h += '<h2>Your data</h2><div class=\"card\">' +\n    '<button class=\"row\" data-act=\"export\"><div class=\"main\"><div class=\"title\">Export CSV + JSON</div><div class=\"meta\">Files › Scriptable › OpenIntake › exports</div></div><span class=\"chev\"></span></button>' +\n    '<button class=\"row\" data-act=\"selftest\"><div class=\"main\"><div class=\"title\">Self test</div><div class=\"meta\">Checks storage, engine and the last shortcut run</div></div><span class=\"chev\"></span></button>' +\n    '<button class=\"row\" data-act=\"report\"><div class=\"main\"><div class=\"title\">Share debug report</div><div class=\"meta\">What the shortcut sent and got back</div></div><span class=\"chev\"></span></button>' +\n    '</div>';\n  h += '<div class=\"sub\" style=\"text-align:center;margin:18px 0\">OpenIntake ' + esc(st.version) + ' · ' + esc(st.entries) + ' entries · stored in ' + esc(st.where) + '</div>';\n  return h;\n}\n\n// ---- sheets\nfunction sheet(html, keep) {\n  openSheet = { html: html, keep: keep };\n  $('sheet').innerHTML = '<div class=\"grab\"></div>' + html;\n  $('sheet').classList.add('on'); $('scrim').classList.add('on');\n}\nfunction closeSheet() { openSheet = null; $('sheet').classList.remove('on'); $('scrim').classList.remove('on'); }\nfunction refreshSheet() {\n  if (openSheet && openSheet.entry) entrySheet(openSheet.entry);\n  else if (openSheet && openSheet.food) foodSheet(openSheet.food);\n  else closeSheet();\n}\nfunction nut(x) {\n  return '<div class=\"nut\"><div><b>' + n0(x.kcal) + '</b><span>kcal</span></div><div><b>' + n1(x.protein) + '</b><span>protein g</span></div>' +\n    '<div><b>' + n1(x.carbs) + '</b><span>carbs g</span></div><div><b>' + n1(x.fat) + '</b><span>fat g</span></div></div>';\n}\nfunction findEntry(id) {\n  var r = null;\n  S.day.meals.forEach(function (m) { m.entries.forEach(function (e) { if (e.id === id) r = e; }); });\n  return r;\n}\nfunction entrySheet(id) {\n  var e = findEntry(id);\n  if (!e) return closeSheet();\n  var h = '<h3>' + esc(e.title) + '</h3><div class=\"sub\">' + esc(e.qty) + ' · ' + esc(e.time) + (e.estimate ? ' · estimate' : '') + '</div>' + nut(e);\n  if (e.deleted) h += '<button class=\"btn\" data-act=\"restore\" data-id=\"' + e.id + '\">Restore</button>';\n  else {\n    h += '<div class=\"qty\"><button data-step=\"-1\">−</button><input id=\"amt\" inputmode=\"decimal\" value=\"' + e.amount + '\"><span class=\"unit\">' + esc(e.unitLabel) + '</span><button data-step=\"1\">+</button></div>' +\n      '<button class=\"btn\" data-act=\"edit\" data-id=\"' + e.id + '\">Save amount</button>' +\n      (e.canRelog ? '<button class=\"btn alt\" data-act=\"again\" data-id=\"' + e.id + '\">Log again now</button>' : '') +\n      '<button class=\"btn danger\" data-act=\"del\" data-id=\"' + e.id + '\">Delete entry</button>';\n  }\n  sheet(h, true); openSheet.entry = id;\n}\nfunction foodSheet(id) {\n  var f = findFood(id);\n  if (!f) return closeSheet();\n  var h = '<h3>' + esc(f.name) + '</h3><div class=\"sub\">' + esc(f.per) + (f.category ? ' · ' + esc(f.category) : '') + (f.source ? ' · ' + esc(f.source) : '') + '</div>' + nut(f);\n  if (f.portions) h += '<div class=\"sub\">Portions: ' + esc(f.portions) + '</div>';\n  if (f.aliases) h += '<div class=\"sub\">Also called: ' + esc(f.aliases) + '</div>';\n  if (!f.archived) h += '<button class=\"btn\" data-act=\"logfood\" data-id=\"' + f.id + '\">Log ' + esc(f.logLabel) + '</button>';\n  if (f.category && !f.isDefault && !f.archived) h += '<button class=\"btn alt\" data-act=\"default\" data-id=\"' + f.id + '\">Make default ' + esc(f.category) + '</button>';\n  if (!f.generic) h += f.archived ? '<button class=\"btn alt\" data-act=\"unarchive\" data-id=\"' + f.id + '\">Restore</button>'\n    : '<button class=\"btn danger\" data-act=\"archive\" data-id=\"' + f.id + '\">Archive</button>';\n  sheet(h, true); openSheet.food = id;\n}\nfunction recipeSheet(id) {\n  var r = S.foods.recipes.filter(function (x) { return x.id === id; })[0];\n  if (!r) return;\n  sheet('<h3>' + esc(r.name) + '</h3><div class=\"sub\">' + esc(r.parts) + '</div>' + nut(r) +\n    '<button class=\"btn\" data-act=\"logrecipe\" data-id=\"' + r.id + '\">Log ' + esc(r.name) + '</button>');\n}\nfunction showAsk(ask) {\n  var h = '<h3>' + esc(ask.title || 'Which one?') + '</h3><div class=\"msg\">' + esc(ask.message) + '</div>';\n  ask.options.forEach(function (o, i) { h += '<button class=\"btn ' + (i ? 'alt' : '') + '\" data-opt=\"' + i + '\">' + esc(o.label) + '</button>'; });\n  h += '<button class=\"btn danger\" data-close=\"1\">Cancel</button>';\n  sheet(h); openSheet.ask = ask;\n}\nfunction showInfo(title, text) { sheet('<h3>' + esc(title) + '</h3><div class=\"msg\">' + esc(text) + '</div><button class=\"btn alt\" data-close=\"1\">Close</button>'); }\nfunction toast(text, err, undo) {\n  var t = $('toast');\n  t.className = 'toast on' + (err ? ' err' : '');\n  t.innerHTML = '<div class=\"t\">' + esc(text) + '</div>' + (undo ? '<button class=\"link\" data-act=\"undo\">Undo</button>' : '');\n  clearTimeout(toastTimer);\n  toastTimer = setTimeout(function () { t.classList.remove('on'); }, err ? 6000 : 4000);\n}\n\n// ---- taps\ndocument.addEventListener('click', function (ev) {\n  var b = ev.target.closest('button, .scrim');\n  if (!b) return;\n  var d = b.dataset;\n  if (b.id === 'scrim' || d.close) return closeSheet();\n  if (d.tab) { tab = d.tab; closeSheet(); $('toast').classList.remove('on'); draw(); window.scrollTo(0, 0); return; }\n  if (d.day) { if (d.go) tab = d.go; send({ t: 'day', date: d.day }); window.scrollTo(0, 0); return; }\n  if (d.entry) return entrySheet(d.entry);\n  if (d.food) return foodSheet(d.food);\n  if (d.recipe) return recipeSheet(d.recipe);\n  if (d.region) return send({ t: 'region', region: d.region });\n  if (d.step) { var a = $('amt'), v = parseFloat(a.value) || 0, s = v >= 20 ? 10 : (v >= 2 ? 1 : 0.5); a.value = Math.max(0, Math.round((v + s * +d.step) * 10) / 10); return; }\n  if (d.opt != null && openSheet && openSheet.ask) { var o = openSheet.ask.options[+d.opt]; closeSheet(); return send({ t: 'op', op: o.op }); }\n  if (d.act) {\n    var act = d.act;\n    if (act === 'edit') { var q = parseFloat(String($('amt').value).replace(',', '.')); if (!(q > 0)) return toast('Enter an amount above 0.', true); closeSheet(); return send({ t: 'edit', id: d.id, qty: q }); }\n    if (act === 'goals') return send({ t: 'goals', kcal: $('gk').value, protein: $('gp').value });\n    if (act === 'logfood' || act === 'logrecipe') { closeSheet(); return send({ t: 'op', op: { intent: 'log', items: [{ food: 'id:' + d.id, quantity: null, unit: null }] } }); }\n    if (act === 'default') return send({ t: 'op', op: { intent: 'set_default', food: 'id:' + d.id } });\n    if (act === 'archive') return send({ t: 'op', op: { intent: 'archive_food', food: 'id:' + d.id } });\n    if (act === 'unarchive') return send({ t: 'op', op: { intent: 'restore_food', food: 'id:' + d.id } });\n    if (act === 'del' || act === 'restore' || act === 'again') { closeSheet(); return send({ t: act, id: d.id }); }\n    return send({ t: act });\n  }\n});\n$('cmdform').addEventListener('submit', function (ev) {\n  ev.preventDefault();\n  var v = $('cmd').value.trim();\n  if (!v) return;\n  $('cmd').value = ''; $('cmd').blur();\n  if (tab !== 'today') tab = 'today';\n  send({ t: 'cmd', text: v });\n});\ndraw();\n</script>\n</body>\n</html>\n";
// END APP_HTML

const MEAL_ORDER = ['breakfast', 'lunch', 'dinner', 'snack'];
function mealOf(e) {
  if (e.meal) { const m = core.norm(e.meal); return m.startsWith('snack') ? 'snack' : m; }
  const h = new Date(e.ts).getHours();
  return h < 11 ? 'breakfast' : h < 16 ? 'lunch' : h < 21 ? 'dinner' : 'snack';
}
function dayLabels(date, today) {
  const d = new Date(date + 'T12:00:00');
  const long = d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  const short = d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  const label = date === today ? 'Today' : date === core.shiftDate(today, -1) ? 'Yesterday' : short;
  return { label, long };
}
function niceName(name) {
  const parts = String(name).split(/,\s*/);
  const head = parts.shift();
  return parts.length ? `${head} (${parts.join(', ')})` : head;
}
function perLabel(f) {
  const b = f.basis || { amount: 100, unit: 'g' };
  const u = b.unit === 'unit' ? (b.amount === 1 ? 'piece' : 'pieces') : b.unit;
  return `per ${core.fmtNum(b.amount)} ${u}`;
}

function buildState(db, date) {
  const c = ctx();
  const today = core.localDate(c.now, c.tzOffsetMin, db.settings.dayStartHour);
  const t = core.totalsFor(db, date);
  const es = db.entries.filter(e => e.date === date).sort((a, b) => a.ts < b.ts ? -1 : 1);
  const meals = [];
  for (const key of MEAL_ORDER.concat(Array.from(new Set(es.map(mealOf))).filter(m => !MEAL_ORDER.includes(m)))) {
    const list = es.filter(e => mealOf(e) === key);
    if (!list.length) continue;
    meals.push({
      name: key === 'snack' ? 'Snacks' : key.charAt(0).toUpperCase() + key.slice(1),
      kcal: list.filter(e => !e.deleted).reduce((s, e) => s + (e.nutrients.kcal || 0), 0),
      entries: list.map(e => ({
        id: e.id, title: niceName(e.name), qty: e.estimate && e.unit === 'serving' && e.amount === 1 ? 'your estimate' : qtyLabel(e), unitLabel: e.unit === 'unit' ? '×' : e.unit,
        amount: e.amount, time: new Date(e.ts).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }),
        kcal: e.nutrients.kcal, protein: e.nutrients.protein, carbs: e.nutrients.carbs, fat: e.nutrients.fat,
        deleted: !!e.deleted, estimate: !!e.estimate,
        canRelog: !e.deleted && e.ref && e.ref.type !== 'estimate' && !!(db.foods[e.ref.id] || db.recipes[e.ref.id]),
      })),
    });
  }
  const history = [];
  for (let i = 0; i < 30; i++) {
    const d = core.shiftDate(today, -i);
    const dt = core.totalsFor(db, d);
    history.push({ date: d, daysAgo: i, label: dayLabels(d, today).label, kcal: dt.kcal, protein: dt.protein, count: dt.count });
  }
  const foodInfo = f => {
    const one = core.computeItem(db, { food: 'id:' + f.id, quantity: null, unit: null });
    const per = f.nutrients || {};
    const ports = Object.keys(f.portions || {}).map(k => `${k} = ${core.fmtNum(f.portions[k].amount)} ${f.portions[k].unit}`);
    const ck = f.category ? core.norm(f.category) : null;
    return {
      id: f.id, name: f.name, category: f.category || null, generic: !!f.generic, archived: !!f.archived,
      isDefault: !!ck && db.defaults[ck] === f.id, per: perLabel(f),
      kcal: per.kcal, protein: per.protein, carbs: per.carbs, fat: per.fat,
      portions: ports.join(', ') || null, aliases: (f.aliases || []).join(', ') || null,
      source: f.source && f.source.type === 'label' ? 'from a label' : (f.source && f.source.db) || null,
      logLabel: one.ok ? `${core.fmtNum(one.item.amount)}${one.item.unit === 'unit' ? '' : ' ' + one.item.unit} (${Math.round(one.item.nutrients.kcal || 0)} kcal)` : 'it',
    };
  };
  const foods = Object.values(db.foods);
  const mineByCat = {};
  for (const f of foods.filter(f => !f.generic || (f.source && f.source.type !== 'starter'))) {
    const k = f.category || 'Other';
    (mineByCat[k] = mineByCat[k] || []).push(foodInfo(f));
  }
  const mine = Object.keys(mineByCat).sort().map(k => ({ name: k, items: mineByCat[k].sort((a, b) => (a.archived - b.archived) || (b.isDefault - a.isDefault) || a.name.localeCompare(b.name)) }));
  const recipes = Object.values(db.recipes).filter(r => !r.archived).map(r => {
    const one = core.computeItem(db, { food: 'id:' + r.id, quantity: 1, unit: null });
    const n = one.ok ? one.item.nutrients : {};
    const parts = one.ok && one.item.components ? one.item.components.map(x => `${core.fmtNum(x.amount)}${x.unit === 'unit' ? '' : ' ' + x.unit} ${niceName(x.name)}`).join(', ') : '';
    return { id: r.id, name: r.name, kcal: n.kcal, protein: n.protein, carbs: n.carbs, fat: n.fat, parts };
  });
  const aliases = [];
  for (const f of foods.filter(f => !f.archived && !f.generic)) for (const a of f.aliases || []) aliases.push({ alias: a, food: f.name });
  for (const f of foods.filter(f => !f.archived && f.generic && f.source && f.source.type === 'starter')) {
    const base = STARTER && STARTER.packs && Object.values(STARTER.packs).map(p => (p.foods || []).find(x => x.id === f.id || 'gen_' + x.id === f.id || x.name === f.name)).find(Boolean);
    const extra = (f.aliases || []).filter(a => !(base && (base.aliases || []).includes(a)));
    for (const a of extra) aliases.push({ alias: a, food: f.name });
  }
  for (const r of Object.values(db.recipes).filter(r => !r.archived)) for (const a of r.aliases || []) aliases.push({ alias: a, food: r.name });
  const generic = foods.filter(f => f.generic && f.source && f.source.type === 'starter' && !f.archived).map(foodInfo).sort((a, b) => a.name.localeCompare(b.name));
  const packs = STARTER && STARTER.packs ? STARTER.packs : {};
  const region = db.settings.region || 'US';
  const store = storage();
  const L = dayLabels(date, today);
  return {
    day: { date, label: L.label, long: L.long, isToday: date >= today, prev: core.shiftDate(date, -1), next: core.shiftDate(date, 1),
      totals: { kcal: t.kcal, protein: t.protein, carbs: t.carbs, fat: t.fat, incomplete: t.incomplete, unknown: t.unknown, estimated: t.estimated }, meals },
    goals: db.settings.goals || {},
    history,
    foods: { mine, recipes, aliases, generic },
    settings: {
      version: APP_VERSION, region, entries: db.entries.filter(e => !e.deleted).length,
      where: store.icloud ? 'iCloud Drive' : 'this iPhone',
      packName: (packs[region] || packs.US || { name: 'USDA' }).name,
      regions: Object.keys(packs).map(id => ({ id, label: { US: 'USA · USDA', CA: 'Canada · CNF' }[id] || id })),
    },
  };
}

// Turn an engine result into what the page shows: a toast, or a sheet for
// "which one?" / "are you sure?".
function noteFor(result) {
  if (result.status === 'choose' && result.choices) {
    return { ask: { title: 'Which one?', message: result.message, options: Object.keys(result.choices).map(k => ({ label: k, op: result.choices[k] })) } };
  }
  if (result.status === 'confirm' && result.confirmOp) {
    return { ask: { title: 'Are you sure?', message: result.message, options: [{ label: 'Yes', op: result.confirmOp }] } };
  }
  const text = core.prettyResult(result) || result.message || 'Done.';
  const bad = result.status !== 'ok' && result.status !== 'noop';
  return { toast: text, error: bad, undo: result.status === 'ok' && result.kind === 'log' };
}

async function appView(startDate) {
  const store = storage();
  let db = (await store.loadReady()).db;
  const c0 = ctx();
  let date = startDate || core.localDate(c0.now, c0.tzOffsetMin, db.settings.dayStartHour);
  const wv = new WebView();
  await wv.loadHTML(APP_HTML);
  const push = note => wv.evaluateJavaScript(`window.__render(${JSON.stringify(buildState(db, date))}, ${JSON.stringify(note || null)}); 0`);
  await push();
  const closed = wv.present(false).then(() => null);   // a sheet: swipe down or tap Close to leave

  const commit = async (fn) => {
    const { db: next, result } = fn(db);
    if (result.changed) {
      try { await store.save(next); db = next; }
      catch (e) { return push({ toast: 'Not saved: ' + e.message, error: true }); }
      await store.writePending(null);
    }
    if (result.kind === 'log' && result.entries && result.entries[0]) date = result.entries[0].date;
    return push(noteFor(result));
  };

  for (;;) {
    const raw = await Promise.race([closed, wv.evaluateJavaScript('window.__wait(completion)', true).catch(() => null)]);
    if (raw == null) break;
    let a;
    try { a = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { continue; }
    try {
      if (a.t === 'day') { date = a.date; await push(); }
      else if (a.t === 'cmd') {
        const goal = parseGoal(a.text);
        if (goal) {
          db.settings.goals = Object.assign({}, db.settings.goals, { [goal.metric]: goal.value });
          await store.save(db);
          await push({ toast: `${goal.metric === 'kcal' ? 'Calorie' : 'Protein'} goal ${goal.value == null ? 'cleared' : 'set to ' + core.fmtNum(goal.value)}.` });
        } else {
          const { db: next, result } = core.handle(db, { text: a.text }, ctx());
          if (result.status === 'need_model') {
            await push({ toast: `I couldn't read "${a.text}" here. Try simpler words ("2 eggs, 1 banana"), or say it to the Food button, which uses Apple's AI.`, error: true });
          } else await commit(() => ({ db: next, result }));
        }
      }
      else if (a.t === 'op') await commit(d => core.apply(d, a.op, ctx()));
      else if (a.t === 'edit') await commit(d => core.apply(d, { intent: 'edit_entry', entryId: a.id, quantity: a.qty }, ctx()));
      else if (a.t === 'del') await commit(d => core.apply(d, { intent: 'delete_entry', entryId: a.id }, ctx()));
      else if (a.t === 'restore') await commit(d => core.apply(d, { intent: 'restore_entry', entryId: a.id }, ctx()));
      else if (a.t === 'undo') await commit(d => core.apply(d, { intent: 'undo' }, ctx()));
      else if (a.t === 'again') {
        const e = db.entries.find(x => x.id === a.id);
        const c = ctx();
        date = core.localDate(c.now, c.tzOffsetMin, db.settings.dayStartHour);
        await commit(d => core.apply(d, { intent: 'log', items: [{ food: 'id:' + e.ref.id, quantity: e.amount, unit: e.unit }] }, c));
      }
      else if (a.t === 'goals') {
        const num = v => { const x = parseFloat(String(v || '').replace(/[^\d.]/g, '')); return x > 0 ? x : null; };
        db.settings.goals = { kcal: num(a.kcal), protein: num(a.protein) };
        await store.save(db);
        await push({ toast: 'Goals saved.' });
      }
      else if (a.t === 'region') {
        const { pack } = core.pickPack(STARTER, a.region);
        core.seedStarter(db, pack, { replace: true });
        await store.save(db);
        await push({ toast: `Generic foods now use ${pack.name}.` });
      }
      else if (a.t === 'export') {
        const day = new Date().toISOString().slice(0, 10);
        const csv = core.exportCSV(db, { includeDeleted: true });
        store.writeExport(`openintake-${day}.csv`, csv);
        store.writeExport(`openintake-${day}.json`, JSON.stringify(db, null, 2));
        await push({ toast: `Saved openintake-${day}.csv and .json to Files › Scriptable › OpenIntake › exports.` });
      }
      else if (a.t === 'selftest') {
        const t = await selfTest(store);
        await push({ info: { title: t.ok ? 'All good' : 'Something needs fixing', text: t.text } });
      }
      else if (a.t === 'report') {
        const text = await debugReport(store);
        try { Pasteboard.copy(text); } catch (e) {}
        await push({ info: { title: 'Debug report (copied)', text } });
      }
      else await push();
    } catch (e) {
      await store.appendLog({ t: new Date().toISOString(), via: 'app', error: { message: String(e.message) } });
      await push({ toast: 'Something went wrong: ' + e.message, error: true });
    }
  }
}

module.exports = {
  APP_VERSION, setupProblem, shortcutInput, handleShortcut, shortcutText,
  buildWidget, detailView, appView, buildState, selfTest, showText, say, diagnostics, storage, voice, tryCommand,
};
