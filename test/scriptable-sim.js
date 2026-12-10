'use strict';
// Minimal Scriptable simulator: runs scriptable/OpenIntake.js in Node with mock
// FileManager / ListWidget / Script globals backed by a temp directory.
// It checks our glue logic only; real iOS behaviour still needs a device.
const fs = require('fs');
const path = require('path');
const os = require('os');

const SCRIPT = fs.readFileSync(path.join(__dirname, '..', 'scriptable', 'OpenIntake.js'), 'utf8');
const core = require('../src/openintake-core.js');
const starter = require('../src/openintake-starter.js');

function makeEnv(opts) {
  opts = opts || {};
  const root = opts.root || fs.mkdtempSync(path.join(os.tmpdir(), 'oi-'));
  const fmImpl = {
    documentsDirectory: () => root,
    joinPath: (a, b) => path.join(a, b),
    fileExists: p => fs.existsSync(p),
    isFileDownloaded: () => true,
    downloadFileFromiCloud: async () => {},
    readString: p => fs.readFileSync(p, 'utf8'),
    writeString: (p, s) => { if (opts.failWrites) throw new Error('disk full'); fs.writeFileSync(p, s); },
    createDirectory: p => fs.mkdirSync(p, { recursive: true }),
    remove: p => fs.rmSync(p, { recursive: true }),
    move: (a, b) => { if (fs.existsSync(b)) throw new Error('destination exists'); fs.renameSync(a, b); },
    copy: (a, b) => fs.copyFileSync(a, b),
    listContents: p => fs.readdirSync(p),
  };
  const out = { output: undefined, widget: undefined };
  class Text { constructor(t) { this.text = t; } centerAlignText() {} }
  class Stack { constructor() { this.items = []; } layoutVertically() {} centerAlignContent() {} addText(t) { const x = new Text(t); this.items.push(x); return x; } }
  class ListWidget extends Stack { addStack() { const s = new Stack(); this.items.push(s); return s; } }
  const globals = {
    importModule: name => name === 'openintake-starter' ? starter : core,
    Device: { locale: () => opts.locale || 'en_US' },
    FileManager: { iCloud: () => { if (opts.noICloud) throw new Error('iCloud unavailable'); return fmImpl; }, local: () => fmImpl },
    ListWidget,
    Font: { boldRoundedSystemFont: () => ({}), systemFont: () => ({}) },
    Script: { setShortcutOutput: v => { out.output = v; }, setWidget: w => { out.widget = w; }, complete: () => {} },
    config: Object.assign({ runsInWidget: false, runsWithSiri: false, widgetFamily: null }, opts.config || {}),
    args: Object.assign({ shortcutParameter: null, widgetParameter: null, queryParameters: {} }, opts.args || {}),
  };
  return { root, globals, out };
}

async function run(opts) {
  const env = makeEnv(opts);
  const names = Object.keys(env.globals);
  const fn = new Function(...names, `return (async () => {\n${SCRIPT}\n})();`);
  await fn(...names.map(n => env.globals[n]));
  return { root: env.root, output: env.out.output, widget: env.out.widget };
}

function widgetText(w) {
  const acc = [];
  const walk = n => { if (n.text != null) acc.push(n.text); (n.items || []).forEach(walk); };
  walk(w);
  return acc.join(' | ');
}

module.exports = { run, widgetText };
