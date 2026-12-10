'use strict';
// Generic starter foods (USDA FoodData Central, public domain), regions,
// raw/cooked/drained distinctions, estimates and calorie-only entries.
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/openintake-core.js');
const STARTER = require('../src/openintake-starter.js');
const US = STARTER.packs.US;

let n = 0;
function ctx() { return { now: new Date('2026-03-14T12:00:00Z'), tzOffsetMin: 0, idGen: p => `${p}_${++n}` }; }
function starterDb() { const db = C.emptyDb(); C.seedStarter(db, US); return db; }
function say(db, text) { return C.handle(db, { text }, ctx()); }
function ok(r) { assert.equal(r.result.status, 'ok', r.result.message); return r.db; }
const last = db => db.entries[db.entries.length - 1];
const near = (a, b, eps) => assert.ok(Math.abs(a - b) <= (eps || 0.05), `${a} != ${b}`);

// ---------------------------------------------------------------- the pack itself
test('starter pack: attribution, sources and complete values', () => {
  assert.match(US.attribution.text || JSON.stringify(US.attribution), /FoodData Central/);
  assert.match(JSON.stringify(US.attribution), /public domain|CC0/i);
  assert.ok(US.foods.length >= 100);
  const keys = new Set();
  for (const f of US.foods) {
    assert.ok(!keys.has(f.key), `duplicate ${f.key}`); keys.add(f.key);
    assert.match(f.source.id, /^fdc:\d+$/, f.key);
    assert.ok(f.source.description, f.key);
    assert.deepEqual(f.basis, { amount: 100, unit: 'g' });
    for (const k of C.NUTRIENTS) assert.ok(typeof f.nutrients[k] === 'number' && f.nutrients[k] >= 0, `${f.key}.${k}`);
    assert.ok(['raw', 'cooked', 'drained', 'dry', null, undefined].includes(f.state) || typeof f.state === 'string');
  }
});

test('starter pack: energy roughly matches protein/carbs/fat (Atwater, 30%: USDA uses food-specific factors for leafy greens)', () => {
  for (const f of US.foods) {
    const n = f.nutrients;
    if (n.kcal < 20) continue;
    const atwater = 4 * n.protein + 4 * n.carbs + 9 * n.fat;
    assert.ok(Math.abs(atwater - n.kcal) / n.kcal < 0.30, `${f.key}: ${n.kcal} kcal vs ${atwater.toFixed(0)}`);
  }
});

test('seeded database is valid and seeding twice adds nothing', () => {
  const db = starterDb();
  assert.deepEqual(C.validateDb(db), []);
  assert.equal(db.settings.region, 'US');
  const again = C.seedStarter(db, US);
  assert.deepEqual(again, { added: 0, updated: 0 });
});

test('seeding never overwrites a food the user owns', () => {
  const db = C.emptyDb();
  db.foods.gen_banana = { id: 'gen_banana', name: 'My banana', basis: { amount: 1, unit: 'unit' }, nutrients: { kcal: 1, protein: 0, carbs: 0, fat: 0 }, version: 1, createdAt: '2026-01-01T00:00:00Z', aliases: [] };
  C.seedStarter(db, US);
  assert.equal(db.foods.gen_banana.name, 'My banana');
});

test('region: CA falls back to the US pack until a Canadian pack is built', () => {
  assert.equal(C.pickPack(STARTER, 'US').pack.id, 'US');
  assert.equal(C.pickPack(STARTER, 'us').fallback, false);
  const ca = C.pickPack(STARTER, 'CA');
  assert.equal(ca.pack.id, STARTER.packs.CA ? 'CA' : 'US');
  assert.equal(ca.fallback, !STARTER.packs.CA);
  assert.equal(C.pickPack(STARTER, null).fallback, false);
});

test('migrating a version 1 database keeps everything and adds the new fields', () => {
  const v1 = C.emptyDb();
  v1.schemaVersion = 1; delete v1.defaultHistory; delete v1.settings.region;
  const db = C.migrate(v1);
  assert.equal(db.schemaVersion, C.SCHEMA_VERSION);
  assert.deepEqual(db.defaultHistory, {});
  assert.equal(db.settings.region, null);
});

// ---------------------------------------------------------------- calculations
test('generic portions: eggs, banana, olive oil, milk by volume', () => {
  let db = starterDb();
  db = ok(say(db, 'two eggs'));
  assert.equal(last(db).ref.id, 'gen_egg_raw');
  near(last(db).grams || last(db).nutrients.kcal, last(db).grams ? 100 : 143);
  near(last(db).nutrients.kcal, 143);           // 2 × 50 g × 143 kcal/100 g
  db = ok(say(db, 'a medium banana'));
  near(last(db).nutrients.kcal, 118 * 0.89);    // 118 g × 89 kcal/100 g
  db = ok(say(db, 'a tablespoon of olive oil'));
  near(last(db).nutrients.kcal, 13.5 * 8.84);
  db = ok(say(db, '250 ml of 2% milk'));
  const milk = db.foods.gen_milk_2;
  near(last(db).nutrients.kcal, 250 * milk.portions.ml.amount * milk.nutrients.kcal / 100);
});

test('raw and cooked are never assumed; the choice can be remembered', () => {
  let db = starterDb();
  const r = say(db, '200 g chicken breast');
  assert.equal(r.result.status, 'choose');
  const names = Object.keys(r.result.choices);
  assert.ok(names.some(x => /raw/i.test(x)) && names.some(x => /cooked/i.test(x)));
  db = ok(C.apply(db, r.result.choices[names.find(x => /cooked/i.test(x))], ctx()));
  near(last(db).nutrients.kcal, 330);           // 200 g × 165 kcal/100 g (cooked)
  // the remembered choice applies next time
  db = ok(say(db, '150 g chicken breast'));
  assert.equal(last(db).ref.id, 'gen_chicken_breast_cooked');
  // saying the state explicitly always wins
  db = ok(say(db, '150 g raw chicken breast'));
  assert.equal(last(db).ref.id, 'gen_chicken_breast_raw');
  near(last(db).nutrients.kcal, 180);
});

test('dry versus cooked rice differ by weight', () => {
  let db = starterDb();
  db = ok(say(db, '100 g cooked white rice'));
  near(last(db).nutrients.kcal, 130, 1);
  db = ok(say(db, '100 g uncooked white rice'));
  near(last(db).nutrients.kcal, 365, 1);
});

test('canned tuna is the drained weight', () => {
  let db = starterDb();
  db = ok(say(db, '1 can of tuna'));
  assert.match(db.foods[last(db).ref.id].name, /drained/);
  assert.equal(last(db).amount, 1);
});

test('switching between the generic food and a registered product', () => {
  let db = starterDb();
  db = ok(C.apply(db, { intent: 'register_food', confirmed: true, makeDefault: true, food: { name: 'Brand B Eggs', category: 'egg', basis: { amount: 1, unit: 'unit' }, nutrients: { kcal: 80, protein: 7, carbs: 0.5, fat: 5.5 } } }, ctx()));
  const b = Object.values(db.foods).find(f => f.name === 'Brand B Eggs').id;
  assert.equal(C.resolve(db, 'eggs').ref.id, b);
  db = ok(say(db, 'Switch back to generic eggs.'));
  assert.equal(C.resolve(db, 'eggs').ref.id, 'gen_egg_raw');
  db = ok(say(db, 'Go back to my previous eggs'));
  assert.equal(C.resolve(db, 'eggs').ref.id, b);
});

// ---------------------------------------------------------------- estimates
test('restaurant estimate with the numbers the user said', () => {
  let db = starterDb();
  db = ok(say(db, 'restaurant burger, about 900 calories and 40 grams of protein'));
  const e = last(db);
  assert.ok(e.estimate);
  assert.equal(e.nutrients.kcal, 900);
  assert.equal(e.nutrients.protein, 40);
  assert.equal(e.nutrients.carbs, null);   // unknown, not zero
  assert.equal(e.nutrients.fat, null);
  const t = C.totalsFor(db, e.date);
  assert.deepEqual(t.incomplete.sort(), ['carbs', 'fat']);
  assert.match(C.fmtTotals(t), /includes estimates/);
  assert.match(C.fmtTotals(t), /incomplete: carbs, fat/);
});

test('calorie-only entries keep the other values unknown', () => {
  let db = starterDb();
  db = ok(say(db, 'pad thai 700 calories'));
  assert.equal(last(db).nutrients.kcal, 700);
  assert.equal(last(db).nutrients.protein, null);
  const s = C.fmtTotals(C.totalsFor(db, last(db).date));
  assert.match(s, /protein unknown/);
  assert.doesNotMatch(s, /0 g protein/);
  db = ok(say(db, '500 calories'));
  assert.equal(last(db).nutrients.kcal, 500);
});

test('model estimates must use numbers the user said', () => {
  const db = starterDb();
  const model = JSON.stringify({ intent: 'log', items: [{ food: 'pad thai', estimate: { kcal: 800, protein: 30, carbs: null, fat: null, source: 'user' } }] });
  const r = C.handle(db, { text: 'chicken pad thai from the takeout place', model }, ctx());
  assert.notEqual(r.result.status, 'ok');
  assert.equal(r.db.entries.length, 0);
});

test('a model guess is allowed only when the user asked for an estimate', () => {
  const db = starterDb();
  const model = JSON.stringify({ intent: 'log', items: [{ food: 'slice of pizza', estimate: { kcal: 285, protein: 12, carbs: 36, fat: 10, source: 'model' } }] });
  const no = C.handle(db, { text: 'a slice of pizza', model }, ctx());
  assert.equal(no.db.entries.length, 0);
  const yes = C.handle(db, { text: 'estimate a slice of pizza', model }, ctx());
  assert.equal(yes.result.status, 'ok');
  assert.ok(last(yes.db).estimate);
  assert.match(yes.result.message, /estimate/);
});

test('unknown foods are never invented', () => {
  const r = say(starterDb(), '2 zorblax crackers');
  assert.notEqual(r.result.status, 'ok');
  assert.equal(r.db.entries.length, 0);
});

test('the model prompt lists only foods that sound relevant', () => {
  const p = C.buildPrompt(starterDb(), 'two blueberry muffins', ctx());
  const section = p.split('KNOWN FOODS (only')[1].split('KNOWN RECIPES')[0];
  assert.match(section, /Blueberr/);
  assert.doesNotMatch(section, /Chicken/);
  assert.ok(p.length < 12000, `prompt is ${p.length} chars`);
});
