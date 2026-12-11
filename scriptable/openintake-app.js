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

module.exports = {
  APP_VERSION, setupProblem, shortcutInput, handleShortcut, shortcutText,
  buildWidget, detailView, selfTest, showText, say, diagnostics, storage, voice, tryCommand,
};
