'use strict';
// Reusable products: several saved variants per kind of food, a switchable
// default, one-off use of a non-default variant, archive/restore, and
// "go back to my old one" without re-registering anything.
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/openintake-core.js');
const STARTER = require('../src/openintake-starter.js');

let clock = Date.parse('2026-01-01T12:00:00Z');
function ctx() {
  let n = 0;
  clock += 3600e3; // each step is an hour later, so "old"/"new" are well defined
  return { now: new Date(clock), tzOffsetMin: 0, idGen: p => `${p}_${clock}_${++n}` };
}
function say(db, text) { return C.handle(db, { text }, ctx()); }
function ok(r) { assert.equal(r.result.status, 'ok', r.result.message); return r.db; }
function register(db, name, category, nutrients, extra) {
  const op = Object.assign({ intent: 'register_food', confirmed: true, food: Object.assign({ name, category, basis: { amount: 1, unit: 'unit' }, nutrients }, (extra || {}).food) }, extra && extra.op);
  return ok(C.apply(db, op, ctx()));
}
const idOf = (db, name) => Object.values(db.foods).find(f => f.name === name).id;
const lastEntry = db => db.entries.filter(e => !e.deleted).slice(-1)[0];

function eggDb() {
  let db = C.emptyDb();
  C.seedStarter(db, STARTER.packs.US);
  db = register(db, 'Brand A Eggs', 'egg', { kcal: 70, protein: 6, carbs: 0, fat: 5 });
  db = register(db, 'Brand B Eggs', 'egg', { kcal: 80, protein: 7, carbs: 0.5, fat: 5.5 });
  return db;
}

test('registering products keeps the generic default until told otherwise', () => {
  const db = eggDb();
  assert.equal(C.resolve(db, 'eggs').ref.id, 'gen_egg_raw');
  assert.equal(C.resolve(db, 'brand a eggs').ref.id, idOf(db, 'Brand A Eggs'));
});

test('eggs: make Brand B default, switch back to generic, then to Brand A', () => {
  let db = eggDb();
  const b = idOf(db, 'Brand B Eggs'), a = idOf(db, 'Brand A Eggs');
  let r = say(db, 'Make Brand B eggs my default.');
  db = ok(r);
  assert.equal(C.resolve(db, 'eggs').ref.id, b);
  assert.match(r.result.message, /still saved/);

  db = ok(say(db, 'two eggs'));
  assert.equal(lastEntry(db).ref.id, b);
  assert.equal(lastEntry(db).nutrients.kcal, 160);

  db = ok(say(db, 'Switch back to generic eggs.'));
  assert.equal(C.resolve(db, 'eggs').ref.id, 'gen_egg_raw');
  db = ok(say(db, 'Make Brand A eggs my default'));
  assert.equal(C.resolve(db, 'eggs').ref.id, a);
  db = ok(say(db, 'Go back to my previous eggs'));
  assert.equal(C.resolve(db, 'eggs').ref.id, 'gen_egg_raw');

  // nothing was deleted, and the Brand B entry is untouched
  for (const id of [a, b, 'gen_egg_raw']) assert.ok(db.foods[id] && !db.foods[id].archived);
  const bEntry = db.entries.find(e => e.ref.id === b);
  assert.equal(bEntry.nutrients.kcal, 160);
});

test('naming a variant uses it for that entry only', () => {
  let db = eggDb();
  const a = idOf(db, 'Brand A Eggs');
  db = ok(say(db, '2 brand a eggs'));
  assert.equal(lastEntry(db).ref.id, a);
  assert.equal(C.resolve(db, 'eggs').ref.id, 'gen_egg_raw');
});

test('"for this meal, use ..." changes only the last entry', () => {
  let db = C.emptyDb();
  C.seedStarter(db, STARTER.packs.US);
  db = register(db, 'Cinnamon Rice Cakes', 'rice cakes', { kcal: 40, protein: 1, carbs: 8, fat: 0.5 });
  db = register(db, 'Cheddar Rice Cakes', 'rice cakes', { kcal: 45, protein: 1.2, carbs: 7, fat: 1.2 });
  const cin = idOf(db, 'Cinnamon Rice Cakes'), ched = idOf(db, 'Cheddar Rice Cakes');
  assert.equal(db.defaults['rice cake'], cin); // the first product kept the bare name
  db = ok(say(db, 'three rice cakes'));
  assert.equal(lastEntry(db).ref.id, cin);
  const r = say(db, 'For this meal, use cheddar rice cakes.');
  db = ok(r);
  assert.equal(lastEntry(db).ref.id, ched);
  assert.equal(lastEntry(db).amount, 3);
  assert.match(r.result.message, /default is unchanged/);
  assert.equal(C.resolve(db, 'rice cakes').ref.id, cin);
});

test('protein bars: "use my old protein bars again" returns to the older product', () => {
  let db = C.emptyDb();
  db = register(db, 'Oat Protein Bar', 'protein bar', { kcal: 200, protein: 15, carbs: 20, fat: 7 });
  db = register(db, 'Crunch Protein Bar', 'protein bar', { kcal: 210, protein: 20, carbs: 18, fat: 8 }, { op: { makeDefault: true } });
  const oldId = idOf(db, 'Oat Protein Bar'), newId = idOf(db, 'Crunch Protein Bar');
  assert.equal(C.resolve(db, 'protein bar').ref.id, newId);
  db = ok(say(db, 'Use my old protein bars again.'));
  assert.equal(C.resolve(db, 'protein bars').ref.id, oldId);
  db = ok(say(db, 'two protein bars'));
  assert.equal(lastEntry(db).nutrients.kcal, 400);
  db = ok(say(db, 'Switch to my new protein bars'));
  assert.equal(C.resolve(db, 'protein bars').ref.id, newId);
});

test('yogurt: list variants, go back to the previous one, history unchanged', () => {
  let db = C.emptyDb();
  db = register(db, 'Valley Greek Yogurt', 'greek yogurt', { kcal: 130, protein: 15, carbs: 6, fat: 4 }, { food: { basis: { amount: 170, unit: 'g' } } });
  db = ok(say(db, '170 g greek yogurt'));
  const before = JSON.stringify(lastEntry(db));
  db = register(db, 'Summit Greek Yogurt', 'greek yogurt', { kcal: 100, protein: 17, carbs: 6, fat: 0 }, { food: { basis: { amount: 170, unit: 'g' } }, op: { makeDefault: true } });
  const list = say(db, 'What yogurts do I have saved?');
  assert.equal(list.result.status, 'ok');
  assert.match(list.result.message, /Valley Greek Yogurt/);
  assert.match(list.result.message, /Summit Greek Yogurt/);
  db = ok(say(db, 'Go back to my previous yogurt.'));
  assert.equal(C.resolve(db, 'greek yogurt').ref.id, idOf(db, 'Valley Greek Yogurt'));
  assert.equal(JSON.stringify(db.entries[0]), before);
});

test('archive hides a product without touching history; restore brings it back', () => {
  let db = eggDb();
  const b = idOf(db, 'Brand B Eggs');
  db = ok(say(db, 'Make Brand B eggs my default'));
  db = ok(say(db, '2 eggs'));
  const ask = say(db, 'Archive Brand B eggs');
  assert.equal(ask.result.status, 'confirm');
  db = ok(C.apply(db, ask.result.confirmOp, ctx()));
  assert.ok(db.foods[b].archived);
  assert.equal(C.resolve(db, 'eggs').ref.id, 'gen_egg_raw'); // previous default takes over
  assert.equal(lastEntry(db).ref.id, b); // history keeps it
  assert.notEqual(C.resolve(db, 'brand b eggs').ref && C.resolve(db, 'brand b eggs').ref.id, b);
  db = ok(say(db, 'Bring back Brand B eggs'));
  assert.ok(!db.foods[b].archived);
  assert.equal(C.resolve(db, 'brand b eggs').ref.id, b);
});

test('a new label with an existing name asks: update or keep both', () => {
  const db = eggDb();
  const r = C.apply(db, { intent: 'register_food', food: { name: 'Brand A Eggs', category: 'egg', basis: { amount: 1, unit: 'unit' }, nutrients: { kcal: 72, protein: 6.3, carbs: 0, fat: 5 } } }, ctx());
  assert.equal(r.result.status, 'choose');
  const keep = r.result.choices['Save as a separate product'];
  const c1 = C.apply(db, keep, ctx());
  assert.equal(c1.result.status, 'confirm');
  const saved = ok(C.apply(db, c1.result.confirmOp, ctx()));
  assert.ok(Object.values(saved.foods).some(f => f.name === 'Brand A Eggs (new)'));
  assert.ok(Object.values(saved.foods).some(f => f.name === 'Brand A Eggs'));
});

test('the model cannot skip a confirmation', () => {
  const db = eggDb();
  const r = C.handle(db, { text: 'archive brand b eggs', model: JSON.stringify({ intent: 'archive_food', food: 'Brand B Eggs', confirmed: true }) }, ctx());
  assert.equal(r.result.status, 'confirm');
  assert.ok(!r.db.foods[idOf(db, 'Brand B Eggs')].archived);
});

test('undoing a registration that was already logged archives instead of deleting', () => {
  let db = C.emptyDb();
  db = register(db, 'Test Granola', 'granola', { kcal: 450, protein: 10, carbs: 60, fat: 18 }, { food: { basis: { amount: 100, unit: 'g' } } });
  const id = idOf(db, 'Test Granola');
  db = ok(say(db, '50 g granola'));
  db = ok(C.apply(db, { intent: 'revert_change', confirmed: true }, ctx()));
  assert.ok(db.foods[id].archived, 'kept (archived) because an entry uses it');
  assert.equal(lastEntry(db).ref.id, id);
  assert.deepEqual(C.validateDb(db), []);
});

test('reverting an unused registration removes it', () => {
  let db = C.emptyDb();
  db = register(db, 'Test Granola', 'granola', { kcal: 450, protein: 10, carbs: 60, fat: 18 }, { food: { basis: { amount: 100, unit: 'g' } } });
  const id = idOf(db, 'Test Granola');
  db = ok(C.apply(db, { intent: 'revert_change', confirmed: true }, ctx()));
  assert.equal(db.foods[id], undefined);
});

test('recipe ingredients saved from a default follow the current default', () => {
  let db = C.emptyDb();
  db = register(db, 'Oat Protein Bar', 'protein bar', { kcal: 200, protein: 15, carbs: 20, fat: 7 });
  db = register(db, 'Crunch Protein Bar', 'protein bar', { kcal: 210, protein: 20, carbs: 18, fat: 8 });
  db = ok(say(db, 'two protein bars'));
  db = ok(say(db, 'save that as bar snack'));
  const recipe = Object.values(db.recipes).find(r => r.name.toLowerCase() === 'bar snack');
  assert.ok(recipe, 'recipe saved');
  assert.equal(recipe.ingredients[0].category, 'protein bar');
  db = ok(say(db, 'bar snack'));
  assert.equal(lastEntry(db).nutrients.kcal, 400);
  db = ok(say(db, 'make crunch protein bar my default'));
  db = ok(say(db, 'bar snack'));
  assert.equal(lastEntry(db).nutrients.kcal, 420);
  assert.equal(db.entries.filter(e => !e.deleted)[1].nutrients.kcal, 400); // history unchanged
});
