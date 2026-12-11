'use strict';
// Inlines scriptable/ui/app.html into scriptable/openintake-app.js (APP_HTML),
// so the installer still only downloads one app file. Run after editing the page:
//   node tools/build-ui.js
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'scriptable/ui/app.html'), 'utf8');
const file = path.join(root, 'scriptable/openintake-app.js');
const src = fs.readFileSync(file, 'utf8');
const re = /(\/\/ BEGIN APP_HTML\n)[\s\S]*?(\/\/ END APP_HTML)/;
if (!re.test(src)) throw new Error('APP_HTML markers not found');
const out = src.replace(re, (m, a, b) => `${a}const APP_HTML = ${JSON.stringify(html)};\n${b}`);
if (process.argv.includes('--check')) {
  if (out !== src) { console.error('openintake-app.js is out of date: run node tools/build-ui.js'); process.exit(1); }
} else fs.writeFileSync(file, out);
