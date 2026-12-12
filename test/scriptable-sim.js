'use strict';
// Minimal Scriptable simulator: runs scriptable/OpenIntake.js in Node with mock
// FileManager / ListWidget / Script globals backed by a temp directory.
// It checks our glue logic only; real iOS behaviour still needs a device.
const fs = require('fs');
const path = require('path');
const os = require('os');

const SCRIPT = fs.readFileSync(path.join(__dirname, '..', 'scriptable', 'OpenIntake.js'), 'utf8');
const APP = fs.readFileSync(path.join(__dirname, '..', 'scriptable', 'openintake-app.js'), 'utf8');
const scriptText = name => fs.readFileSync(path.join(__dirname, '..', 'scriptable', name), 'utf8');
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
  const out = { output: undefined, widget: undefined, alerts: [], opened: [], clipboard: opts.clipboard == null ? null : opts.clipboard };
  // Alerts answer from opts.answers (a list of button indexes / text), else the first button.
  const answers = (opts.answers || []).slice();
  class Alert {
    constructor() { this.actions = []; this.fields = []; }
    addAction(t) { this.actions.push(t); } addDestructiveAction(t) { this.actions.push(t); } addCancelAction() {}
    addTextField(ph, v) { this.fields.push(v || ''); }
    textFieldValue(i) { return this.fields[i]; }
    async present() {
      out.alerts.push({ title: this.title, message: this.message, actions: this.actions });
      const a = answers.length ? answers.shift() : 0;
      if (typeof a === 'string') { this.fields[0] = a; return 0; }
      return a;
    }
    presentSheet() { return this.present(); }
    presentAlert() { return this.present(); }
  }
  class Request {
    constructor(url) { this.url = url; }
    async loadString() {
      const r = (opts.http || {})[this.url.replace(/\?t=\d+$/, '')];
      if (!r) { this.response = { statusCode: 404 }; return '404: Not Found'; }
      this.response = { statusCode: r.status || 200 };
      return r.body;
    }
  }
  class Text { constructor(t) { this.text = t; } centerAlignText() {} }
  class Stack { constructor() { this.items = []; } layoutVertically() {} centerAlignContent() {} addText(t) { const x = new Text(t); this.items.push(x); return x; } }
  class ListWidget extends Stack { addStack() { const s = new Stack(); this.items.push(s); return s; } setPadding() {} addImage(img) { const x = { image: img, centerAlignImage() {} }; this.items.push(x); return x; } }
  const appCache = {};
  const globals = {
    importModule: name => {
      if ((opts.missing || []).includes(name)) throw new Error(`Module ${name} not found`);
      const need = (opts.missingUnlessFile || {})[name];
      if (need && !fs.existsSync(need)) throw new Error(`Module ${name} not found`);
      if (name === 'openintake-starter') return starter;
      if (name === 'openintake-core') return core;
      if (name === 'openintake-app') {
        // Like Scriptable: run the module file with the same globals and a `module` object.
        if (!appCache.exports) {
          const module = { exports: {} };
          const names = Object.keys(globals);
          new Function(...names, 'module', APP)(...names.map(n => globals[n]), module);
          appCache.exports = module.exports;
        }
        return appCache.exports;
      }
      throw new Error(`Module ${name} not found`);
    },
    Device: { locale: () => opts.locale || 'en_US', model: () => 'iPhone', systemVersion: () => '26.1' },
    Alert, Request,
    Dictation: { start: async () => { if (opts.dictation instanceof Error) throw opts.dictation; return opts.dictation || ''; } },
    Speech: { speak: t => { out.spoken = t; } },
    CallbackURL: class {
      constructor(base) { this.base = base; this.params = {}; }
      addParameter(k, v) { this.params[k] = v; }
      async open() {
        out.callbacks = (out.callbacks || []).concat([{ base: this.base, params: this.params }]);
        const m = typeof opts.model === 'function' ? opts.model(this.params) : opts.model;
        if (m instanceof Error || m == null) throw m || new Error('Shortcut not found');
        return { result: m };
      }
    },
    Pasteboard: { copy: t => { out.clipboard = t; }, paste: () => out.clipboard },
    ShareSheet: { present: async () => {} },
    Safari: { open: u => { out.opened.push(u); } },
    FileManager: { iCloud: () => { if (opts.noICloud) throw new Error('iCloud unavailable'); return fmImpl; }, local: () => fmImpl },
    ListWidget,
    // WebView backed by a real browser page when the test passes opts.newPage (Playwright).
    WebView: opts.newPage ? class {
      async loadHTML(html) { this.page = await opts.newPage(); await this.page.setContent(html); if (opts.onWebView) opts.onWebView(this.page); }
      async evaluateJavaScript(js, useCallback) {
        if (opts.brokenEval) return new Promise(() => {});   // never answers, like a stuck web view
        if (useCallback) return this.page.evaluate(code => new Promise(completion => { eval(code); }), js);
        return this.page.evaluate(js);
      }
      present() { return opts.webViewClosed || new Promise(() => {}); }
    } : undefined,
    Font: { boldRoundedSystemFont: () => ({}), systemFont: () => ({}) },
    // Drawing: records what was drawn so tests can check the ring widget.
    DrawContext: class {
      constructor() { this.ops = []; }
      setLineWidth() {} setStrokeColor(c) { this.stroke = c; } setFillColor() {} setTextAlignedCenter() {} setTextColor() {} setFont() {}
      addPath(p) { this.path = p; } strokePath() { this.ops.push({ stroke: this.stroke.alpha, points: this.path.points.length, last: this.path.points[this.path.points.length - 1] }); }
      fillEllipse() {} drawTextInRect(t) { this.ops.push({ text: t }); }
      getImage() { return { drawn: this.ops }; }
    },
    Path: class { constructor() { this.points = []; } addLines(p) { this.points.push(...p); } },
    Point: class { constructor(x, y) { this.x = x; this.y = y; } },
    Rect: class { constructor(x, y, w, h) { Object.assign(this, { x, y, w, h }); } },
    Size: class { constructor(w, h) { this.w = w; this.h = h; } },
    Color: class { constructor(hex, alpha) { this.hex = hex; this.alpha = alpha == null ? 1 : alpha; } },
    Script: { setShortcutOutput: v => { out.output = v; }, setWidget: w => { out.widget = w; }, complete: () => {} },
    config: Object.assign({ runsInWidget: false, runsWithSiri: false, runsInApp: true, widgetFamily: null }, opts.config || {}),
    args: Object.assign({ shortcutParameter: null, widgetParameter: null, queryParameters: {} }, opts.args || {}),
  };
  return { root, globals, out };
}

async function run(opts) {
  const env = makeEnv(opts);
  const names = Object.keys(env.globals);
  const fn = new Function(...names, `return (async () => {\n${opts.code != null ? opts.code : opts.script ? scriptText(opts.script) : SCRIPT}\n})();`);
  // Code that evaluates downloaded code needs Scriptable's names as real globals.
  const saved = {};
  if (opts.realGlobals) for (const n of names) { saved[n] = globalThis[n]; globalThis[n] = env.globals[n]; }
  try { await fn(...names.map(n => env.globals[n])); }
  finally { if (opts.realGlobals) for (const n of names) { if (saved[n] === undefined) delete globalThis[n]; else globalThis[n] = saved[n]; } }
  return { root: env.root, output: env.out.output, widget: env.out.widget, alerts: env.out.alerts, opened: env.out.opened, clipboard: env.out.clipboard, spoken: env.out.spoken, callbacks: env.out.callbacks || [] };
}

function widgetText(w) {
  const acc = [];
  const walk = n => { if (n.text != null) acc.push(n.text); (n.items || []).forEach(walk); };
  walk(w);
  return acc.join(' | ');
}

module.exports = { run, widgetText };
