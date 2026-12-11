// OpenIntake for Scriptable (iOS). The logic lives in "openintake-app";
// this script decides what to do when it runs:
//   1. From Shortcuts: logs food and answers commands.
//   2. As a widget (Lock Screen or Home Screen): today's calories/protein.
//   3. Opened in the app (e.g. by tapping the widget): today's entries.
// Install or update everything with the "Install OpenIntake" script.

let app = null, problem = null;
try { app = importModule('openintake-app'); problem = app.setupProblem; }
catch (e) { problem = 'The "openintake-app" script is missing or broken (' + e.message + '). Run "Install OpenIntake" again.'; }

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
} else if (view === 'selftest') {
  const t = await app.selfTest(app.storage());
  await app.showText(t.ok ? 'All good' : 'Something needs fixing', t.text);
} else {
  try { await app.detailView(args.queryParameters && args.queryParameters.date); }
  catch (e) { await app.say('OpenIntake', e.message); await app.diagnostics(app.storage()); }
}
Script.complete();
