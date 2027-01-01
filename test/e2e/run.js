'use strict';
// npm run e2e [-- chromium webkit]   the whole journey on a pretend iPhone.
// Set OI_SHOTS=<folder> to keep screenshots.
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..', '..');
const RAW = 'https://raw.githubusercontent.com/AwaisP2907/openIntake/main/';
const SHIM = fs.readFileSync(path.join(__dirname, 'shim.js'), 'utf8');
const JOURNEY = fs.readFileSync(path.join(__dirname, 'journey.js'), 'utf8');

async function trip(type) {
  const docs = fs.mkdtempSync(path.join(os.tmpdir(), 'oi-e2e-'));
  const shots = process.env.OI_SHOTS;
  const browser = await type.launch();
  let page = null, closed = null, offline = false;
  const tried = f => { try { f(); return true; } catch (e) { return false; } };
  const later = (p, cb) => { p.then(v => cb(null, v == null ? null : v), e => cb(e.message, null)); };
  const host = {
    docs: () => docs,
    exists: p => fs.existsSync(p),
    read: p => { try { return fs.readFileSync(p, 'utf8'); } catch (e) { return null; } },
    write: (p, s) => tried(() => fs.writeFileSync(p, s)),
    mkdir: p => tried(() => fs.mkdirSync(p, { recursive: true })),
    remove: p => tried(() => fs.rmSync(p, { recursive: true })),
    move: (a, b) => !fs.existsSync(b) && tried(() => fs.renameSync(a, b)),
    copy: (a, b) => tried(() => fs.copyFileSync(a, b, fs.constants.COPYFILE_EXCL)),
    list: p => JSON.stringify(fs.readdirSync(p)),
    fetch: (url, cb) => later((async () => {
      if (offline) throw new Error('The Internet connection appears to be offline.');
      const u = url.replace(/\?.*$/, '');
      const f = u.startsWith(RAW) && path.join(ROOT, decodeURIComponent(u.slice(RAW.length)));
      return JSON.stringify(f && fs.existsSync(f) ? { status: 200, body: fs.readFileSync(f, 'utf8') } : { status: 404, body: '404: Not Found' });
    })(), cb),
    webLoad: (html, cb) => later((async () => {
      const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: shots ? 2 : 1, hasTouch: true });
      page = await ctx.newPage();
      await page.setContent(html);
    })(), cb),
    webEval: (js, useCallback, cb) => later(useCallback
      ? page.evaluate(code => new Promise(completion => { eval(code); }), js)
      : page.evaluate(js), cb),
    webPresent: cb => { closed = cb; },
  };
  const phone = {
    run: (code, opts) => new Promise((ok, no) => {
      const ctx = vm.createContext({ host });
      vm.runInContext(SHIM, ctx);
      ctx.__run(code, JSON.stringify(opts || {}), (err, json) => (err ? no(new Error(err)) : ok(JSON.parse(json))));
    }),
    text: p => fs.readFileSync(path.join(ROOT, p), 'utf8'),
    data: p => host.read(path.join(docs, p)),
    offline: v => { offline = v; },
    page: js => (page ? page.evaluate(js) : Promise.reject(new Error('no screen is open'))),
    closePage: async () => { closed(null, null); },
    sleep: ms => new Promise(r => setTimeout(r, ms)),
    shot: async name => { if (shots) await page.screenshot({ path: path.join(shots, `${type.name()}-${name}.png`) }); },
    log: line => console.log('  ' + line),
  };
  try { return await new Function(JOURNEY + '\nreturn journey;')()(phone); }
  finally { await browser.close(); fs.rmSync(docs, { recursive: true }); }
}

(async () => {
  const playwright = require('playwright');
  const names = process.argv.slice(2);
  let failed = 0;
  for (const name of names.length ? names : ['chromium']) {
    console.log(`\nOpenIntake on a new phone (${name})`);
    failed += await trip(playwright[name]);
  }
  process.exitCode = failed ? 1 : 0;
})().catch(e => { console.error(e); process.exit(1); });
