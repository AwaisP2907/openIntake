// OpenIntake for Scriptable (iOS). The logic lives in "openintake-app";
// this script decides what to do when it runs:
//   1. From Shortcuts: logs food and answers commands.
//   2. As a widget (Lock Screen or Home Screen): today's calories/protein.
//   3. Opened in the app (e.g. by tapping the widget): today's entries.
// Install or update everything with the "Install OpenIntake" script.

// APP_VERSION = '0.3.0' (read by older copies of the installer)
const APP_URL = 'https://raw.githubusercontent.com/AwaisP2907/openIntake/main/scriptable/openintake-app.js';

// Older installers don't know about "openintake-app": fetch it once if missing.
async function loadApp() {
  try { return importModule('openintake-app'); } catch (e) { /* not installed yet */ }
  const r = new Request(APP_URL + '?t=' + Date.now());
  const text = await r.loadString();
  if (!r.response || r.response.statusCode !== 200 || !text.includes('APP_VERSION')) {
    throw new Error(`couldn't download it (HTTP ${r.response && r.response.statusCode})`);
  }
  let fm;
  try { fm = FileManager.iCloud(); fm.documentsDirectory(); } catch (e) { fm = FileManager.local(); }
  fm.writeString(fm.joinPath(fm.documentsDirectory(), 'openintake-app.js'), text);
  return importModule('openintake-app');
}

let app = null, problem = null;
try { app = await loadApp(); problem = app.setupProblem; }
catch (e) { problem = 'The "openintake-app" script is missing (' + e.message + '). Run "Install OpenIntake" again with an internet connection.'; }

const view = args.queryParameters && args.queryParameters.view;
const input = app ? app.shortcutInput() : args.shortcutParameter;
const fromShortcuts = input != null || config.runsWithSiri || config.runsInApp === false;

if (problem) {
  if (config.runsInWidget) { const w = new ListWidget(); w.addText('Setup ⚠︎'); Script.setWidget(w); }
  else if (fromShortcuts) Script.setShortcutOutput({ status: 'error', message: problem });
  else { const a = new Alert(); a.title = 'OpenIntake setup'; a.message = problem; a.addAction('OK'); await a.present(); }
} else if (config.runsInWidget) {
  Script.setWidget(await app.buildWidget(config.widgetFamily, args.widgetParameter));
} else if (fromShortcuts) {
  Script.setShortcutOutput(await app.handleShortcut(input));
} else if (view === 'voice') {
  await app.voice(args.queryParameters.speak === '1');   // add &speak=1 to the URL to hear the result
} else if (view === 'type') {
  await app.tryCommand();
} else if (view === 'selftest') {
  const t = await app.selfTest(app.storage());
  await app.showText(t.ok ? 'All good' : 'Something needs fixing', t.text);
} else {
  const day = args.queryParameters && args.queryParameters.date;
  try {
    if (app.appView) await app.appView(day);          // the full screen (Today, History, My Foods, Settings)
    else await app.detailView(day);
  } catch (e) {
    try { await app.storage().appendLog({ t: new Date().toISOString(), via: 'app', error: { message: String(e && e.message) } }); } catch (e3) {}
    try { await app.detailView(day); }                 // simple list if the full screen can't open
    catch (e2) { await app.say('OpenIntake', e.message); await app.diagnostics(app.storage()); }
  }
}
Script.complete();
