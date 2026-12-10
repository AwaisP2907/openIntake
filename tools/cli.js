#!/usr/bin/env node
'use strict';
// Try OpenIntake from a terminal, with no phone involved.
//   node tools/cli.js "two choc bars"
//   node tools/cli.js --model '{"intent":"log",...}' "two protein bars"
//   node tools/cli.js --op '<json from a choose/confirm result>'
//   node tools/cli.js --reset          (copy examples/example-db.json to data/db.json)
//   node tools/cli.js --region CA      (starter foods for a region; default US)
// Data is kept in ./data/db.json (git-ignored).
const fs = require('fs');
const path = require('path');
const core = require('../src/openintake-core.js');

const DATA = path.join(__dirname, '..', 'data');
const DB = path.join(DATA, 'db.json');
const argv = process.argv.slice(2);
const flag = name => { const i = argv.indexOf(name); if (i < 0) return null; const v = argv[i + 1]; argv.splice(i, 2); return v; };

if (argv[0] === '--reset' || !fs.existsSync(DB)) {
  fs.mkdirSync(DATA, { recursive: true });
  fs.copyFileSync(path.join(__dirname, '..', 'examples', 'example-db.json'), DB);
  if (argv[0] === '--reset') { console.log('Reset data/db.json from the example database.'); process.exit(0); }
}

const region = flag('--region');
const model = flag('--model');
const op = flag('--op');
const text = argv.join(' ');
const db = core.migrate(JSON.parse(fs.readFileSync(DB, 'utf8')));
if (!db.settings.region || region) {
  const { pack, fallback } = core.pickPack(require('../src/openintake-starter.js'), region || 'US');
  core.seedStarter(db, pack, { replace: !!region });
  fs.writeFileSync(DB, JSON.stringify(db, null, 1));
  if (fallback) console.log(`(No ${region} pack bundled yet; using ${pack.name}.)`);
  if (!text) process.exit(0);
}
const input = { text };
if (op) input.op = JSON.parse(op); else if (model != null) input.model = model;

const { db: next, result } = core.handle(db, input, {});
if (result.changed) {
  fs.writeFileSync(DB + '.tmp', JSON.stringify(next, null, 1));
  fs.renameSync(DB + '.tmp', DB);
}
console.log(`[${result.status}] ${result.message}`);
if (result.choices) for (const k in result.choices) console.log(`  - ${k}: --op '${JSON.stringify(result.choices[k])}'`);
if (result.confirmOp) console.log(`  confirm with: --op '${JSON.stringify(result.confirmOp)}'`);
if (result.status === 'need_model') console.log('  (on iPhone the Use Model action would run now; pass its JSON with --model)');
if (result.errors) console.log('  errors: ' + result.errors.join('; '));
