// OpenIntake for Scriptable (iOS).
// One script, three roles:
//   1. Run from Shortcuts ("Run Script" action): logs food and answers commands.
//   2. As a widget (Lock Screen or Home Screen): shows today's calories/protein.
//   3. Opened in the app (e.g. by tapping the widget): today's entries, editable.
// Requires "openintake-core.js" and "openintake-starter.js" in the same
// Scriptable folder.
//
// Data lives in iCloud Drive/Scriptable/OpenIntake/ (or on-device if iCloud
// is unavailable): db.json, daily backups in backups/, exports in exports/.

const core = importModule('openintake-core');
const STARTER = importModule('openintake-starter');

// Region from the device locale ("en_CA" -> "CA"); picks the starter pack.
function deviceRegion() {
  try { const m = String(Device.locale()).match(/[_-]([A-Za-z]{2})\b/); return m ? m[1].toUpperCase() : null; }
  catch (e) { return null; }
}

const DIR_NAME = 'OpenIntake';
const BACKUP_KEEP = 30;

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

  // Load, and on first use add the regional starter foods (saved right away).
  async function loadReady() {
    const db = await load();
    if (db.settings.region) return { db, note: '' };
    const { pack, fallback } = core.pickPack(STARTER, deviceRegion());
    core.seedStarter(db, pack);
    // If this save fails, the seeded foods still go out with the next save.
    try { await save(db); } catch (e) {}
    return { db, note: fallback ? ` (Your region's food data isn't bundled yet, so generic foods use ${pack.name}.)` : '' };
  }

  return { load, loadReady, save, writeExport, icloud };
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
async function runFromShortcut(input) {
  let req = input;
  if (typeof req === 'string') {
    try { req = JSON.parse(req); } catch (e) { req = { cmd: 'log', text: req }; }
  }
  req = req || {};
  const store = storage();
  let db, note = '';
  try { ({ db, note } = await store.loadReady()); }
  catch (e) { return out({ status: 'error', message: e.message }); }

  const cmd = req.cmd || (req.text || req.op || req.model ? 'log' : 'summary');
  if (cmd === 'summary') {
    const r = core.apply(db, { intent: 'query', metric: 'all', date: req.date || 'today' }, ctx()).result;
    return out(r);
  }
  if (cmd === 'region') {
    // { cmd: "region", region: "CA" }: switch generic foods to another region's data.
    const { pack, fallback } = core.pickPack(STARTER, req.region);
    const r = core.seedStarter(db, pack, { replace: true });
    try { await store.save(db); } catch (e) { return out({ status: 'error', message: 'Not saved: ' + e.message }); }
    return out({ status: 'ok', message: `Generic foods now use ${pack.name} (${r.updated} updated, ${r.added} added). Past entries are unchanged.${fallback ? ' That region has no bundled data yet.' : ''}` });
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

function parseOp(op) { return typeof op === 'string' ? JSON.parse(op) : op; }

// Flatten a result into something Shortcuts handles well: operations are
// passed as JSON text so numbers and nesting survive the round trip.
function out(r) {
  const o = { status: r.status, message: r.message || '' };
  if (r.prompt) o.prompt = r.prompt;
  if (r.choices) {
    o.options = Object.keys(r.choices);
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
    w.addText('—');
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
    table.addRow(tools);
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

// ---------------------------------------------------------------- entry point

if (config.runsInWidget) {
  Script.setWidget(await buildWidget(config.widgetFamily, args.widgetParameter));
} else if (args.shortcutParameter != null || config.runsWithSiri) {
  Script.setShortcutOutput(await runFromShortcut(args.shortcutParameter));
} else {
  try { await detailView(args.queryParameters && args.queryParameters.date); }
  catch (e) { await say('OpenIntake', e.message); }
}
Script.complete();
