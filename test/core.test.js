'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const C = require('../src/openintake-core.js');

const EXAMPLE = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'examples', 'example-db.json'), 'utf8'));

function freshDb() { return JSON.parse(JSON.stringify(EXAMPLE)); }
function ctx(iso, tz, extra) {
  let n = 0;
  return Object.assign({ now: new Date(iso || '2026-03-14T12:00:00Z'), tzOffsetMin: tz || 0, idGen: p => `${p}_${++n}_${Math.random().toString(36).slice(2, 6)}` }, extra || {});
}
const near = (a, b, eps) => assert.ok(Math.abs(a - b) < (eps || 1e-9), `${a} != ${b}`);

// Run the full voice path (local parser, no model) and return {db, result}.
function say(db, text, c) { return C.handle(db, { text }, c || ctx()); }

// ---------------------------------------------------------------- integrity of fixtures
test('example database is valid', () => {
  assert.deepEqual(C.validateDb(freshDb()), []);
});

// ---------------------------------------------------------------- numbers & parsing
test('parses written numbers, fractions and digits', () => {
  const q = s => { const t = C.tokens(s); const r = C.parseQuantity(t, 0); return r && r.value; };
  assert.equal(q('two'), 2);
  assert.equal(q('twenty five'), 25);
  assert.equal(q('two hundred fifty'), 250);
  assert.equal(q('1.5'), 1.5);
  assert.equal(q('1/2'), 0.5);
  assert.equal(q('1 1/2'), 1.5);
  assert.equal(q('half a'), 0.5);
  assert.equal(q('a half'), 0.5);
  assert.equal(q('one and a half'), 1.5);
  assert.equal(q('a couple of'), 2);
  assert.equal(q('a'), 1);
  assert.equal(q('chicken'), null);
});

test('local parser: common logging phrases', () => {
  assert.deepEqual(C.parseCommand('Two protein bars.'), { intent: 'log', items: [{ food: 'protein bars', quantity: 2, unit: null }] });
  assert.deepEqual(C.parseCommand('175 grams of chicken'), { intent: 'log', items: [{ food: 'chicken', quantity: 175, unit: 'g' }] });
  assert.deepEqual(C.parseCommand('175g chicken'), { intent: 'log', items: [{ food: 'chicken', quantity: 175, unit: 'g' }] });
  assert.deepEqual(C.parseCommand('chicken 175 g'), { intent: 'log', items: [{ food: 'chicken', quantity: 175, unit: 'g' }] });
  assert.deepEqual(C.parseCommand('200 calories of rice cakes'), { intent: 'log', items: [{ food: 'rice cakes', quantity: 200, unit: 'kcal' }] });
  assert.deepEqual(C.parseCommand('Oats for breakfast and two energy bars'), {
    intent: 'log', meal: 'breakfast',
    items: [{ food: 'oats', quantity: null, unit: null }, { food: 'energy bars', quantity: 2, unit: null }],
  });
  assert.deepEqual(C.parseCommand('Usual lunch but only 10 grams of cheese'), {
    intent: 'log', items: [{ food: 'usual lunch', quantity: null, unit: null, overrides: [{ food: 'cheese', quantity: 10, unit: 'g' }] }],
  });
  assert.deepEqual(C.parseCommand('I had one and a half scoops of whey yesterday'), {
    intent: 'log', date: 'yesterday', items: [{ food: 'whey', quantity: 1.5, unit: 'scoop' }],
  });
});

test('local parser: names containing "and" are not split', () => {
  const op = C.parseCommand('mac and cheese and a protein bar', ['Mac and Cheese']);
  assert.deepEqual(op.items.map(i => i.food), ['mac and cheese', 'protein bar']);
});

test('local parser: commands', () => {
  assert.deepEqual(C.parseCommand('Undo my last entry'), { intent: 'undo' });
  assert.deepEqual(C.parseCommand('undo'), { intent: 'undo' });
  assert.deepEqual(C.parseCommand('Actually, that was three protein bars.'), { intent: 'correct', items: [{ food: 'protein bars', quantity: 3, unit: null }] });
  assert.deepEqual(C.parseCommand('actually that was three'), { intent: 'correct', items: [{ food: null, quantity: 3, unit: null }] });
  assert.deepEqual(C.parseCommand('Change my default rice cakes to cinnamon'), { intent: 'set_default', category: 'rice cakes', food: 'cinnamon' });
  assert.deepEqual(C.parseCommand('Save this lunch as my usual lunch'), { intent: 'save_recipe', name: 'Usual Lunch' });
  assert.deepEqual(C.parseCommand('How much protein have I had today?'), { intent: 'query', metric: 'protein', date: 'today' });
  assert.deepEqual(C.parseCommand('What did I eat yesterday?'), { intent: 'list', date: 'yesterday' });
  assert.deepEqual(C.parseCommand('When I say brekkie bar I mean choc bar'), { intent: 'add_alias', alias: 'brekkie bar', food: 'choc bar' });
});

// ---------------------------------------------------------------- serving conversions
test('serving conversions: grams, units, portions, oz', () => {
  const db = freshDb();
  const chicken = db.foods.f_chicken;
  near(C.basisMultiple(chicken, 175, 'g').mult, 1.75);
  near(C.basisMultiple(chicken, 0.175, 'kg').mult, 1.75);
  near(C.basisMultiple(chicken, 1, 'oz').mult, 0.28349523125);
  const bar = db.foods.f_bar_choc;
  near(C.basisMultiple(bar, 2, 'unit').mult, 2);
  near(C.basisMultiple(bar, 90, 'g').mult, 1.5);                 // via portion weight
  const cakes = db.foods.f_ricecake_cin;
  near(C.basisMultiple(cakes, 3, 'unit').mult, 0.27);            // 3 x 9 g / 100 g
  const mac = db.foods.f_mac;
  near(C.basisMultiple(mac, 125, 'g').mult, 0.5);                // basis is a serving
  assert.equal(C.basisMultiple(chicken, 2, 'unit').ok, false);   // unknown piece weight
  assert.equal(C.basisMultiple(db.foods.f_milk, 100, 'g').ok, false); // no g<->ml guessing
});

test('calorie-based quantities', () => {
  const db = freshDb();
  const { result } = say(db, '200 calories of rice cakes');
  assert.equal(result.status, 'ok');
  const e = result.entries[0];
  assert.equal(e.ref.id, 'f_ricecake_cin');
  near(e.nutrients.kcal, 200);
  near(e.nutrients.protein, 7 * 200 / 390);
  assert.equal(e.amount, 200);
  assert.equal(e.unit, 'kcal');
});

test('calorie-based quantity is refused when calories are unknown', () => {
  const db = freshDb();
  db.foods.f_ham.nutrients.kcal = null;
  const { result } = say(db, '100 calories of ham');
  assert.equal(result.status, 'needs_info');
  assert.equal(result.changed, false);
});

// ---------------------------------------------------------------- resolution precedence
test('alias precedence: exact name beats alias beats category default', () => {
  const db = freshDb();
  assert.equal(C.resolve(db, 'Cheddar Rice Cakes').ref.id, 'f_ricecake_ched');
  assert.equal(C.resolve(db, 'cheddar rice cakes').how, 'name');
  assert.equal(C.resolve(db, 'cheese').ref.id, 'f_cheddar');
  assert.equal(C.resolve(db, 'cheese').how, 'alias');
  const r = C.resolve(db, 'rice cakes');
  assert.equal(r.ref.id, 'f_ricecake_cin');
  assert.equal(r.how, 'default');
  assert.equal(C.resolve(db, 'id:f_rye').ref.id, 'f_rye');
});

test('category without a default asks instead of guessing', () => {
  const db = freshDb();
  const r = C.resolve(db, 'protein bar');
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'ambiguous');
  assert.deepEqual(r.candidates.map(c => c.id).sort(), ['f_bar_berry', 'f_bar_choc']);
  const { db: db2, result } = say(db, 'two protein bars');
  assert.equal(result.status, 'choose');               // only the user can pick: asked locally, no model needed
  assert.equal(result.changed, false);
  const viaModel = C.handle(db2, { text: 'two protein bars', model: '{"intent":"log","items":[{"food":"protein bar","quantity":2,"unit":null}]}' }, ctx());
  assert.equal(viaModel.result.status, 'choose');
  assert.equal(viaModel.result.changed, false);
  const choice = viaModel.result.choices['Brightfield Berry Protein Bar'];
  const done = C.handle(viaModel.db, { text: 'two protein bars', op: choice }, ctx());
  assert.equal(done.result.status, 'ok');
  assert.equal(done.db.entries[0].ref.id, 'f_bar_berry');
  near(done.db.entries[0].nutrients.kcal, 390);
});

test('fuzzy matching handles transcription errors but not wild guesses', () => {
  const db = freshDb();
  assert.equal(C.resolve(db, 'sour dough bread').ref.id, 'f_bread');
  assert.equal(C.resolve(db, 'chiken breast').ref.id, 'f_chicken');
  assert.equal(C.resolve(db, 'vanila whey').ref.id, 'f_whey');
  const unknown = C.resolve(db, 'pineapple pizza');
  assert.equal(unknown.ok, false);
});

test('unknown food is never invented', () => {
  const db = freshDb();
  const out = C.handle(db, { text: 'a slice of pineapple pizza', model: '{"intent":"log","items":[{"food":"pineapple pizza","quantity":1,"unit":"slice"}]}' }, ctx());
  assert.equal(out.result.status, 'unknown_food');
  assert.equal(out.result.changed, false);
  assert.equal(out.db.entries.length, 0);
});

// ---------------------------------------------------------------- recipes
test('recipe serving and scaling', () => {
  const db = freshDb();
  const one = say(db, 'oats').result;
  assert.equal(one.status, 'ok');
  const expectedKcal = 375 * 0.6 + 47 * 2.5 + 380 * 0.3;
  near(one.entries[0].nutrients.kcal, expectedKcal);
  const half = say(freshDb(), 'half a porridge').result;
  near(half.entries[0].nutrients.kcal, expectedKcal / 2);
  near(half.entries[0].components[0].amount, 30);
});

test('recipe override is one-time and does not modify the recipe', () => {
  const db = freshDb();
  const before = JSON.stringify(db.recipes);
  const { db: after, result } = say(db, 'Usual lunch but only 10 grams of cheese');
  assert.equal(result.status, 'ok');
  const e = result.entries[0];
  const cheese = e.components.find(c => c.foodId === 'f_cheddar');
  assert.equal(cheese.amount, 10);
  near(e.nutrients.kcal, 250 * 0.9 + 110 * 0.6 + 410 * 0.1);
  assert.equal(JSON.stringify(after.recipes), before);
});

test('recipe override: remove and substitute', () => {
  const { result: r1 } = say(freshDb(), 'usual lunch without cheese');
  assert.equal(r1.status, 'ok');
  near(r1.entries[0].nutrients.kcal, 250 * 0.9 + 110 * 0.6);
  const { result: r2 } = say(freshDb(), 'usual lunch with rye bread instead of sourdough bread');
  assert.equal(r2.status, 'ok');
  const comp = r2.entries[0].components.map(c => c.foodId);
  assert.ok(comp.includes('f_rye') && !comp.includes('f_bread'));
  near(r2.entries[0].components[0].nutrients.kcal, 220 * 0.8);   // 2 slices of rye at 40 g each
});

test('recipe override scales with servings but explicit amounts do not', () => {
  const { result } = say(freshDb(), 'two usual lunch but only 10 grams of cheese');
  const e = result.entries[0];
  assert.equal(e.components.find(c => c.foodId === 'f_cheddar').amount, 10);
  assert.equal(e.components.find(c => c.foodId === 'f_ham').amount, 120);
});

test('multiple foods in one sentence', () => {
  const { result } = say(freshDb(), 'Oats for breakfast and two energy bars');
  assert.equal(result.status, 'ok');
  assert.equal(result.entries.length, 2);
  assert.ok(result.entries.every(e => e.meal === 'breakfast'));
  assert.equal(result.entries[0].batchId, result.entries[1].batchId);
});

// ---------------------------------------------------------------- missing values
test('unknown nutrient values stay unknown, not zero', () => {
  const { db, result } = say(freshDb(), 'two energy bars');
  assert.equal(result.entries[0].nutrients.fat, null);
  near(result.entries[0].nutrients.kcal, 360);
  const t = C.totalsFor(db, '2026-03-14');
  assert.deepEqual(t.incomplete, ['fat']);
  assert.match(result.message, /incomplete: fat/);
});

test('food with grams basis and no unit asks for an amount', () => {
  const { result } = say(freshDb(), 'chicken');
  assert.equal(result.status, 'needs_info');
  assert.equal(result.changed, false);
});

// ---------------------------------------------------------------- history preservation
test('changing a food does not alter logged history', () => {
  let { db } = say(freshDb(), 'two energy bars');
  const kcalBefore = C.totalsFor(db, '2026-03-14').kcal;
  const upd = C.apply(db, {
    intent: 'register_food', updates: 'energy bar', confirmed: true,
    food: { name: 'Orchard Energy Bar', basis: { amount: 1, unit: 'unit' }, nutrients: { kcal: 250, protein: 6, carbs: 40, fat: 8 } },
  }, ctx());
  assert.equal(upd.result.status, 'ok');
  assert.equal(upd.db.foods.f_energy.version, 2);
  assert.equal(C.totalsFor(upd.db, '2026-03-14').kcal, kcalBefore);
  // editing the old entry's quantity uses its own snapshot, not the new definition
  const id = upd.db.entries[0].id;
  const ed = C.apply(upd.db, { intent: 'edit_entry', entryId: id, quantity: 1 }, ctx());
  near(ed.db.entries[0].nutrients.kcal, 180);
  // new logs use the new definition
  const n = say(ed.db, 'one energy bar', ctx('2026-03-14T13:00:00Z'));
  near(n.result.entries[0].nutrients.kcal, 250);
});

// ---------------------------------------------------------------- corrections & undo
test('correction: "actually, that was three protein bars"', () => {
  const c = ctx();
  let { db } = C.handle(freshDb(), { text: 'two choc bars' }, c);
  near(db.entries[0].nutrients.kcal, 420);
  const r = C.handle(db, { text: 'Actually, that was three protein bars.' }, c);
  // "protein bars" is ambiguous in general, but the local parser needs the model; use explicit op
  const r2 = C.handle(db, { text: 'actually that was three' }, c);
  assert.equal(r2.result.status, 'ok');
  assert.equal(r2.db.entries.length, 1);
  near(r2.db.entries[0].nutrients.kcal, 630);
  assert.equal(r2.db.entries[0].amount, 3);
  assert.equal(r2.db.entries[0].previous[0].amount, 2);
  assert.ok(['need_model', 'ok', 'choose'].includes(r.result.status));
});

test('correction picks the matching food within a multi-item batch', () => {
  const c = ctx();
  let { db } = C.handle(freshDb(), { text: 'oats and two choc bars' }, c);
  const r = C.handle(db, { text: 'x', op: { intent: 'correct', items: [{ food: 'choc bar', quantity: 3, unit: null }] } }, c);
  assert.equal(r.result.status, 'ok');
  const bars = r.db.entries.find(e => e.ref.id === 'f_bar_choc');
  assert.equal(bars.amount, 3);
  assert.equal(r.db.entries.find(e => e.ref.id === 'r_oats').amount, 1);
});

test('correction can swap the food of a single entry', () => {
  const c = ctx();
  let { db } = C.handle(freshDb(), { text: '3 rice cakes' }, c);
  assert.equal(db.entries[0].ref.id, 'f_ricecake_cin');
  const r = C.handle(db, { text: 'actually it was cheddar rice cakes' }, c);
  assert.equal(r.result.status, 'ok');
  assert.equal(r.db.entries[0].ref.id, 'f_ricecake_ched');
  assert.equal(r.db.entries[0].amount, 3);
  near(r.db.entries[0].nutrients.kcal, 410 * 0.24);
});

test('undo removes the whole last batch and is reversible', () => {
  const c = ctx();
  let { db } = C.handle(freshDb(), { text: 'oats and two energy bars' }, c);
  ({ db } = C.handle(db, { text: 'one choc bar' }, ctx('2026-03-14T13:00:00Z')));
  const u = C.handle(db, { text: 'undo' }, c);
  assert.equal(u.result.status, 'ok');
  assert.equal(C.entriesFor(u.db, '2026-03-14').length, 2);
  const u2 = C.handle(u.db, { text: 'undo that' }, c);
  assert.equal(C.entriesFor(u2.db, '2026-03-14').length, 0);
  assert.equal(u2.db.entries.length, 3);                       // soft-deleted, still stored
  const restored = C.apply(u2.db, { intent: 'restore_entry', entryId: u2.db.entries[2].id }, c);
  assert.equal(C.entriesFor(restored.db, '2026-03-14').length, 1);
  const nothing = C.handle(freshDb(), { text: 'undo' }, c);
  assert.equal(nothing.result.status, 'noop');
});

// ---------------------------------------------------------------- database modifications
test('set default switches immediately, keeps the old one, and can be reverted', () => {
  const c = ctx();
  const db = freshDb();
  const r = C.handle(db, { text: 'Change my default rice cakes to cheddar' }, c);
  assert.equal(r.result.status, 'ok');
  assert.match(r.result.message, /Cinnamon Rice Cakes is still saved/);
  assert.equal(C.resolve(r.db, 'rice cakes').ref.id, 'f_ricecake_ched');
  assert.ok(r.db.foods.f_ricecake_cin);
  assert.deepEqual(r.db.defaultHistory['rice cake'], ['f_ricecake_cin']);
  const rev = C.apply(r.db, { intent: 'revert_change', confirmed: true }, c);
  assert.equal(C.resolve(rev.db, 'rice cakes').ref.id, 'f_ricecake_cin');
  assert.equal(rev.db.defaultHistory['rice cake'], undefined);
});

test('set default for a category without one applies directly', () => {
  const c = ctx();
  const r = C.handle(freshDb(), { text: 'change my default protein bar to berry' }, c);
  assert.equal(r.result.status, 'ok');
  assert.equal(C.resolve(r.db, 'protein bars').ref.id, 'f_bar_berry');
});

test('add alias and save recipe', () => {
  const c = ctx();
  let r = C.handle(freshDb(), { text: 'When I say brekkie bar I mean choc bar' }, c);
  assert.equal(r.result.status, 'ok');
  assert.equal(C.resolve(r.db, 'brekkie bar').ref.id, 'f_bar_choc');
  r = C.handle(r.db, { text: '2 slices of toast and 50 grams of ham' }, c);
  assert.equal(r.result.status, 'ok');
  r = C.handle(r.db, { text: 'save this lunch as my ham toast' }, c);
  assert.equal(r.result.status, 'ok');
  const rec = Object.values(r.db.recipes).find(x => x.name === 'Ham Toast');
  assert.equal(rec.ingredients.length, 2);
  const again = C.handle(r.db, { text: 'ham toast' }, ctx('2026-03-14T18:00:00Z'));
  assert.equal(again.result.status, 'ok');
  near(again.result.entries[0].nutrients.kcal, 250 * 0.9 + 110 * 0.5);
  // saving over an existing recipe needs confirmation
  const over = C.handle(again.db, { text: 'save this as usual lunch' }, c);
  assert.equal(over.result.status, 'confirm');
});

test('label registration always confirms and flags kJ/kcal mismatches', () => {
  const c = ctx();
  const op = {
    intent: 'register_food', makeDefault: true,
    food: { name: 'Northwind Peanut Protein Bar', category: 'protein bar', basis: { amount: 1, unit: 'unit' }, portions: { unit: { amount: 50, unit: 'g' } }, nutrients: { kcal: 880, protein: 20, carbs: 15, fat: 9 } },
  };
  const r = C.apply(freshDb(), op, c);
  assert.equal(r.result.status, 'confirm');
  assert.equal(r.result.changed, false);
  assert.ok(r.result.warnings.some(w => /don't match/.test(w)));
  const fixed = JSON.parse(JSON.stringify(r.result.confirmOp));
  fixed.food.nutrients.kcal = 220;
  const ok = C.apply(r.db, fixed, c);
  assert.equal(ok.result.status, 'ok');
  assert.equal(C.resolve(ok.db, 'protein bar').ref.id, ok.result.foodId);   // now the default
});

test('label: kJ-only energy converts to kcal', () => {
  const c = ctx();
  const ok = C.apply(freshDb(), { intent: 'register_food', confirmed: true, food: { name: 'Test Crisps', basis: { amount: 100, unit: 'g' }, kj: 2092, nutrients: { kcal: null, protein: 6, carbs: 55, fat: 30 } } }, c);
  near(ok.db.foods[ok.result.foodId].nutrients.kcal, 500);
});

test('deterministic label text parser', () => {
  const eu = C.parseLabelText('NUTRITION\nTypical values per 100g\nEnergy 1650kJ / 394kcal\nFat 9.0g\nof which saturates 2.1g\nCarbohydrate 61g\nof which sugars 20g\nProtein 12g\nSalt 0.5g\nServing size 40g');
  assert.deepEqual(eu.basis, { amount: 100, unit: 'g' });
  assert.deepEqual(eu.nutrients, { kcal: 394, protein: 12, carbs: 61, fat: 9 });
  assert.deepEqual(eu.portions.serving, { amount: 40, unit: 'g' });
  const us = C.parseLabelText('Nutrition Facts\nServing size 1 bar (45g)\nCalories 200\nTotal Fat 8g\nTotal Carbohydrate 22g\nProtein 10g');
  assert.deepEqual(us.basis, { amount: 1, unit: 'serving' });
  assert.equal(us.nutrients.kcal, 200);
  assert.equal(us.nutrients.fat, 8);
  assert.equal(us.nutrients.carbs, 22);
  assert.deepEqual(us.portions.serving, { amount: 45, unit: 'g' });
  assert.equal(C.parseLabelText('blurry nothing'), null);
});

// ---------------------------------------------------------------- duplicates
test('duplicate protection: same request id and repeated text', () => {
  const c = ctx(null, 0, {});
  let r = C.handle(freshDb(), { text: 'two energy bars', requestId: 'req-1' }, c);
  assert.equal(r.result.status, 'ok');
  const again = C.handle(r.db, { text: 'two energy bars', requestId: 'req-1' }, c);
  assert.equal(again.result.status, 'duplicate');
  assert.equal(again.db.entries.length, 1);
  const repeat = C.handle(r.db, { text: 'Two energy bars.', requestId: 'req-2' }, ctx('2026-03-14T12:00:30Z'));
  assert.equal(repeat.result.status, 'confirm');
  const forced = C.handle(repeat.db, { text: 'two energy bars', op: repeat.result.confirmOp }, ctx('2026-03-14T12:00:40Z'));
  assert.equal(forced.result.status, 'ok');
  assert.equal(forced.db.entries.length, 2);
  const later = C.handle(r.db, { text: 'two energy bars' }, ctx('2026-03-14T12:05:00Z'));
  assert.equal(later.result.status, 'ok');
});

// ---------------------------------------------------------------- invalid AI output
test('invalid model output is rejected and falls back safely', () => {
  const db = freshDb();
  const cases = [
    'Sure! Here you go.',
    '{"intent":"log","items":[{"food":"choc bar","quantity":"two"}]}',
    '{"intent":"log","items":[{"food":"choc bar","quantity":-1}]}',
    '{"intent":"drop_database"}',
    '{"intent":"log","items":[],"extra":1}',
    '{"intent":"log","items":[{"food":"choc bar","quantity":2,"kcal":9999}]}',
    '{broken json',
  ];
  for (const m of cases) {
    const r = C.handle(db, { text: 'zzz qqq', model: m }, ctx());
    assert.ok(['invalid', 'unknown_food'].includes(r.result.status), m);
    assert.equal(r.result.changed, false);
    assert.equal(r.db, db);
  }
  // when the model output is junk but the text is parseable, the local parser saves the day
  const r = C.handle(db, { text: 'two choc bars', model: 'oops' }, ctx());
  assert.equal(r.result.status, 'ok');
});

test('model output in a code fence is accepted', () => {
  const r = C.handle(freshDb(), { text: 'two choc bars', model: 'Here:\n```json\n{"intent":"log","items":[{"food":"choc bar","quantity":2,"unit":null}]}\n```' }, ctx());
  assert.equal(r.result.status, 'ok');
  near(r.result.entries[0].nutrients.kcal, 420);
});

test('model can return a dictionary object directly', () => {
  const r = C.handle(freshDb(), { text: 'x', model: { intent: 'log', items: [{ food: 'Chicken Breast', quantity: 175, unit: 'grams' }] } }, ctx());
  assert.equal(r.result.status, 'ok');
  near(r.result.entries[0].nutrients.protein, 31 * 1.75);
  assert.equal(r.result.entries[0].unit, 'g');
});

// ---------------------------------------------------------------- dates & time zones
test('local date uses the device offset at logging time', () => {
  const late = ctx('2026-03-14T23:30:00Z', -300);      // 18:30 in UTC-5 -> still the 14th
  const { result } = say(freshDb(), 'one choc bar', late);
  assert.equal(result.entries[0].date, '2026-03-14');
  const tokyo = ctx('2026-03-14T23:30:00Z', 540);      // 08:30 on the 15th in UTC+9
  assert.equal(say(freshDb(), 'one choc bar', tokyo).result.entries[0].date, '2026-03-15');
});

test('midnight rollover and day-start hour', () => {
  const db = freshDb();
  let r = say(db, 'one choc bar', ctx('2026-03-14T23:59:00Z'));
  r = say(r.db, '100 g chicken', ctx('2026-03-15T00:01:00Z'));
  assert.equal(C.totalsFor(r.db, '2026-03-14').count, 1);
  assert.equal(C.totalsFor(r.db, '2026-03-15').count, 1);
  const q = C.handle(r.db, { text: 'what did I eat yesterday' }, ctx('2026-03-15T09:00:00Z'));
  assert.match(q.result.message, /Brightfield Chocolate/);
  const late = freshDb();
  late.settings.dayStartHour = 3;
  const s = say(late, 'one choc bar', ctx('2026-03-15T02:00:00Z'));
  assert.equal(s.result.entries[0].date, '2026-03-14');
});

test('entries keep their original local date after a time-zone change', () => {
  let r = say(freshDb(), 'one choc bar', ctx('2026-03-14T20:00:00Z', 0));
  // travel to UTC+9: it is now the 15th locally; yesterday's entry is still on the 14th
  const q = C.handle(r.db, { text: 'how many calories did I have yesterday' }, ctx('2026-03-14T20:30:00Z', 540));
  assert.match(q.result.message, /^210 kcal yesterday/);
});

// ---------------------------------------------------------------- atomicity & integrity
test('failed operations do not modify the database', () => {
  const db = freshDb();
  const snapshot = JSON.stringify(db);
  C.handle(db, { text: 'oats and 3 pineapple pizzas', model: '{"intent":"log","items":[{"food":"oats"},{"food":"pineapple pizza","quantity":3}]}' }, ctx());
  C.apply(db, { intent: 'edit_entry', entryId: 'nope', quantity: 2 }, ctx());
  C.apply(db, { intent: 'register_food', confirmed: true, food: { name: 'Bad', basis: { amount: 0, unit: 'g' }, nutrients: {} } }, ctx());
  assert.equal(JSON.stringify(db), snapshot);
});

test('a change that would corrupt the database is rejected whole', () => {
  const db = freshDb();
  db.recipes.r_bad = { id: 'r_bad', name: 'Bad', ingredients: [{ foodId: 'missing', amount: 1, unit: 'g' }] };
  const r = C.apply(db, { intent: 'log', items: [{ food: 'choc bar', quantity: 1 }] }, ctx());
  assert.equal(r.result.status, 'error');
  assert.equal(r.db.entries.length, 0);
});

test('no premature rounding: stored values are exact', () => {
  const { result } = say(freshDb(), '33 grams of chicken');
  assert.equal(result.entries[0].nutrients.kcal, 165 * 0.33);
});

test('queries report totals and goals', () => {
  let r = say(freshDb(), '175 grams of chicken');
  const q = C.handle(r.db, { text: 'how much protein have I had today' }, ctx());
  assert.match(q.result.message, /^54\.3 g protein today\. Goal 150 g\./);
  const all = C.handle(r.db, { text: 'daily totals' }, ctx());
  assert.match(all.result.message, /^Today: 289 kcal, 54\.3 g protein/);
});

test('CSV export escapes and skips deleted entries', () => {
  let r = say(freshDb(), 'mac and cheese');
  r = say(r.db, 'one choc bar', ctx('2026-03-14T13:00:00Z'));
  r = C.handle(r.db, { text: 'undo' }, ctx());
  const csv = C.exportCSV(r.db);
  const lines = csv.trim().split('\n');
  assert.equal(lines.length, 2);
  assert.match(lines[1], /Mac and Cheese/);
  assert.equal(C.exportCSV(r.db, { includeDeleted: true }).trim().split('\n').length, 3);
});

test('prompt includes known foods and the command', () => {
  const p = C.buildPrompt(freshDb(), 'two "protein" bars');
  assert.match(p, /Cinnamon Rice Cakes \[kind: rice cakes \(default\)\]/);
  assert.match(p, /Command: "two 'protein' bars"/);
});
