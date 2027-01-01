// Scriptable's API on top of a small `host` object, so OpenIntake's real files
// run unmodified in two places: Node (test/e2e/run.js) and Apple's own
// JavaScript engine and web view in the iOS simulator (test/e2e/ios/main.swift).
//
// The context has nothing else: no setTimeout, console or require, because
// Scriptable doesn't have Node's globals either. Evaluated once per script run.
(function (g) {
  'use strict';
  const out = { output: undefined, widget: null, alerts: [], opened: [] };
  const wait = start => new Promise((ok, no) => start((err, v) => (err ? no(new Error(err)) : ok(v))));
  const fm = {
    documentsDirectory: () => host.docs(),
    joinPath: (a, b) => a.replace(/\/$/, '') + '/' + b,
    fileExists: p => host.exists(p),
    isFileDownloaded: () => true,
    downloadFileFromiCloud: async () => {},
    readString: p => { const s = host.read(p); if (s == null) throw new Error('no such file: ' + p); return s; },
    writeString: (p, s) => { if (!host.write(p, s)) throw new Error('could not write ' + p); },
    createDirectory: p => { if (!host.mkdir(p)) throw new Error('could not create ' + p); },
    remove: p => { if (!host.remove(p)) throw new Error('could not remove ' + p); },
    move: (a, b) => { if (!host.move(a, b)) throw new Error('could not move ' + a); },   // fails if b exists, like iOS
    copy: (a, b) => { if (!host.copy(a, b)) throw new Error('could not copy ' + a); },
    listContents: p => JSON.parse(host.list(p)),
  };
  g.FileManager = { iCloud: () => fm, local: () => fm };
  g.importModule = name => {
    const p = fm.joinPath(fm.documentsDirectory(), name + '.js');
    if (!fm.fileExists(p)) throw new Error(`Module ${name} not found`);
    const module = { exports: {} };
    new Function('module', fm.readString(p))(module);
    return module.exports;
  };
  g.Request = class {
    constructor(url) { this.url = url; }
    async loadString() {
      const r = JSON.parse(await wait(cb => host.fetch(this.url, cb)));
      this.response = { statusCode: r.status };
      return r.body;
    }
  };
  g.WebView = class {
    loadHTML(html) { return wait(cb => host.webLoad(html, cb)); }
    evaluateJavaScript(js, useCallback) { return wait(cb => host.webEval(js, !!useCallback, cb)); }
    present() { return wait(cb => host.webPresent(cb)); }
  };
  g.Alert = class {
    constructor() { this.actions = []; this.fields = []; }
    addAction(t) { this.actions.push(t); }
    addDestructiveAction(t) { this.actions.push(t); }
    addCancelAction() {}
    addTextField(ph, v) { this.fields.push(v || ''); }
    textFieldValue(i) { return this.fields[i]; }
    async present() { out.alerts.push({ title: this.title, message: this.message }); return this.actions.length - 1; }
    presentAlert() { return this.present(); }
    presentSheet() { return this.present(); }
  };
  class Text { constructor(t) { this.text = t; } }
  g.ListWidget = class {
    constructor() { this.items = []; }
    addText(t) { const x = new Text(t); this.items.push(x); return x; }
    addImage(image) { const x = { image, centerAlignImage() {} }; this.items.push(x); return x; }
    setPadding() {}
  };
  g.DrawContext = class {
    constructor() { this.texts = []; }
    setLineWidth() {} setStrokeColor() {} setFillColor() {} setTextAlignedCenter() {} setTextColor() {} setFont() {}
    addPath() {} strokePath() {} fillEllipse() {}
    drawTextInRect(t) { this.texts.push(t); }
    getImage() { return { texts: this.texts }; }
  };
  g.Path = class { addLines() {} };
  g.Point = class {}; g.Rect = class {}; g.Size = class {}; g.Color = class {};
  g.Font = { boldRoundedSystemFont: () => ({}), systemFont: () => ({}) };
  g.Pasteboard = { copy: () => {}, paste: () => null };
  g.Safari = { open: u => { out.opened.push(u); } };
  g.Device = { locale: () => 'en_US', model: () => 'iPhone', systemVersion: () => '26' };
  g.Script = { setShortcutOutput: v => { out.output = v; }, setWidget: w => { out.widget = w; }, complete() {} };

  // Runs one script the way Scriptable does; finish(error, resultAsJSON).
  g.__run = (code, optsJSON, finish) => {
    const opts = JSON.parse(optsJSON);
    g.config = Object.assign({ runsInApp: false, runsInWidget: false, runsWithSiri: false, widgetFamily: null }, opts.config);
    g.args = Object.assign({ shortcutParameter: null, widgetParameter: null, queryParameters: {}, plainTexts: [] }, opts.args);
    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
    let p;
    try { p = new AsyncFunction(code)(); } catch (e) { p = Promise.reject(e); }
    p.then(() => finish(null, JSON.stringify(out)), e => finish(String((e && e.message) || e) + '\n' + ((e && e.stack) || ''), null));
  };
})(globalThis);
