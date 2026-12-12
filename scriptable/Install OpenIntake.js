// Install OpenIntake: downloads the OpenIntake scripts into Scriptable.
// Paste this one script into Scriptable and tap ▶︎. Run it again any time to
// update. It never touches your data (Scriptable/OpenIntake/).
// Shared shortcuts also run it by themselves the first time (no alerts then):
// see scriptable/shortcut-code.js.

const REPO = 'AwaisP2907/openIntake';   // GitHub "owner/name" (forks: change this)
const BRANCH = 'main';

const FILES = [
  // [path in the repository, script name in Scriptable, text that must be in it]
  ['src/openintake-core.js', 'openintake-core', 'function seedStarter'],
  ['src/openintake-starter.js', 'openintake-starter', '"packs"'],
  ['scriptable/openintake-app.js', 'openintake-app', 'APP_VERSION'],
  ['scriptable/OpenIntake.js', 'OpenIntake', "importModule('openintake-app')"],
];

async function ask(title, message, value) {
  const a = new Alert();
  a.title = title; a.message = message;
  a.addTextField('owner/openintake', value || '');
  a.addAction('Continue'); a.addCancelAction('Cancel');
  return (await a.present()) === -1 ? null : a.textFieldValue(0).trim();
}

async function tell(title, message, buttons) {
  const a = new Alert();
  a.title = title; a.message = message;
  for (const b of buttons || ['OK']) a.addAction(b);
  return a.present();
}

async function download(repo, path) {
  // The query string skips cached copies (GitHub's and the phone's), so an update is never stale.
  const url = `https://raw.githubusercontent.com/${repo}/${BRANCH}/${path}?t=${Date.now()}`;
  const r = new Request(url);
  r.timeoutInterval = 60;
  let text;
  try { text = await r.loadString(); }
  catch (e) { throw new Error(`Couldn't download ${path}: ${e.message}. Check your internet connection.`); }
  const code = r.response && r.response.statusCode;
  if (code !== 200) throw new Error(`Couldn't download ${path} (HTTP ${code}). Check that "${repo}" is right and the repository is public.`);
  return text;
}

// Run from a shortcut (not opened in Scriptable): install silently, no alerts.
const QUIET = typeof config !== 'undefined' && config.runsInApp === false;

async function install() {
  let repo = REPO;
  if (/^OWNER\//.test(repo)) {
    if (QUIET) throw new Error('Set REPO at the top of "Install OpenIntake" first.');
    repo = await ask('Install OpenIntake', 'Which GitHub repository? (owner/name)', '');
    if (!repo) return;
  }
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return tell('Install OpenIntake', `"${repo}" doesn't look like owner/name.`);

  // Download and check everything first, so a failed download changes nothing.
  const got = [];
  for (const [path, name, marker] of FILES) {
    const text = await download(repo, path);
    if (!text.includes(marker)) throw new Error(`${path} doesn't look right (it may be an error page). Nothing was installed.`);
    got.push([name, text]);
  }

  let fm;
  try { fm = FileManager.iCloud(); fm.documentsDirectory(); }
  catch (e) { fm = FileManager.local(); }
  const dir = fm.documentsDirectory();   // Scriptable's own folder: scripts live here
  for (const [name, text] of got) fm.writeString(fm.joinPath(dir, name + '.js'), text);

  const version = (got[2][1].match(/APP_VERSION = '([^']+)'/) || [])[1] || '?';
  if (QUIET) return version;
  const i = await tell('Installed',
    `OpenIntake ${version} is installed (4 scripts). Your data was not touched.\n\nNext: run the self-test, then build the shortcuts (see docs/SHORTCUTS.md).`,
    ['Run self-test', 'Done']);
  if (i === 0) Safari.open('scriptable:///run/' + encodeURIComponent('OpenIntake') + '?view=selftest');
}

if (QUIET) await install();   // errors go back to the shortcut
else {
  try { await install(); }
  catch (e) { await tell('Install failed', e.message); }
  Script.complete();
}
