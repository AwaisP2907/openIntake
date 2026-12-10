// OpenIntake core engine.
// Portable, dependency-free JavaScript. Runs unchanged in Node (tests) and in
// Scriptable on iOS (via importModule). No I/O happens here: every function
// takes data in and returns data out. Storage lives in the platform adapter.
'use strict';

const SCHEMA_VERSION = 1;
const NUTRIENTS = ['kcal', 'protein', 'carbs', 'fat'];
const MAX_QTY = 100000;
const DUPLICATE_WINDOW_MS = 90 * 1000;
const JOURNAL_LIMIT = 200;

// ---------------------------------------------------------------- utilities

function clone(x) { return JSON.parse(JSON.stringify(x)); }

function makeId(prefix, ctx) {
  if (ctx && typeof ctx.idGen === 'function') return ctx.idGen(prefix);
  return prefix + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function isNum(x) { return typeof x === 'number' && isFinite(x); }

function emptyDb() {
  return {
    schemaVersion: SCHEMA_VERSION,
    settings: { goals: { kcal: null, protein: null }, dayStartHour: 0 },
    foods: {},
    recipes: {},
    defaults: {},   // normalized category -> food id
    entries: [],
    journal: [],    // reversible change log for database edits
    recent: [],     // duplicate protection
  };
}

// ---------------------------------------------------------------- text normalization

const STOPWORDS = new Set(['a', 'an', 'the', 'some', 'of', 'my', 'our']);

function singular(w) {
  if (w.length <= 3 || /\d/.test(w)) return w;
  if (/ies$/.test(w)) return w.slice(0, -3) + 'y';
  if (/(ss|us|is)$/.test(w)) return w;
  if (/(sh|ch|x|z|o)es$/.test(w)) return w.slice(0, -2);
  if (/s$/.test(w)) return w.slice(0, -1);
  return w;
}

function tokens(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9./\s]/g, ' ')
    .replace(/\.(?!\d)/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

// Normalized key used for matching: lowercase, singular, filler words removed
// (only when other words remain). "My usual lunches" -> "usual lunch".
function norm(s) {
  const t = tokens(s).map(singular);
  const kept = t.filter(w => !STOPWORDS.has(w));
  return (kept.length ? kept : t).join(' ');
}

// Optimal string alignment distance (Levenshtein + adjacent transpositions).
function editDistance(a, b) {
  const m = a.length, n = b.length;
  const d = [];
  for (let i = 0; i <= m; i++) { d.push(new Array(n + 1).fill(0)); d[i][0] = i; }
  for (let j = 0; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[m][n];
}

function ratio(a, b) {
  if (!a.length && !b.length) return 1;
  return 1 - editDistance(a, b) / Math.max(a.length, b.length);
}

// Similarity of two normalized phrases, 0..1. Order-insensitive on tokens,
// tolerant of small transcription errors inside words.
function similarity(a, b) {
  if (a === b) return 1;
  const ta = a.split(' '), tb = b.split(' ');
  let matched = 0;
  const used = new Set();
  for (const x of ta) {
    let best = -1, bestR = 0;
    tb.forEach((y, j) => {
      if (used.has(j)) return;
      const r = ratio(x, y);
      if (r > bestR) { bestR = r; best = j; }
    });
    if (best >= 0 && bestR >= 0.75) { used.add(best); matched += bestR; }
  }
  const tokenScore = matched / Math.max(ta.length, tb.length);
  return Math.max(tokenScore, ratio(a, b));
}

// ---------------------------------------------------------------- numbers

const NUMBER_WORDS = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30,
  forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const SMALL_FRACTIONS = { half: 0.5, quarter: 0.25, third: 1 / 3 };
const UNICODE_FRACTIONS = { '½': ' 1/2', '¼': ' 1/4', '¾': ' 3/4', '⅓': ' 1/3', '⅔': ' 2/3' };

function preNormalizeText(text) {
  let s = String(text || '');
  for (const k in UNICODE_FRACTIONS) s = s.split(k).join(UNICODE_FRACTIONS[k]);
  s = s.toLowerCase().replace(/[’']/g, '');
  s = s.replace(/(\d),(\d{3})\b/g, '$1$2');           // 1,200 -> 1200
  s = s.replace(/(\d)\s*(g|kg|ml|l|oz|lb|lbs|kcal|cal|cals)\b/g, '$1 $2');
  s = s.replace(/\bx\s*(\d)/g, '$1 x');               // "x2"
  return s;
}

// Parse a quantity at tokens[i]. Returns { value, next } or null.
function parseQuantity(t, i) {
  let j = i;
  let value = null;
  const w = t[j];
  if (w === undefined) return null;

  if (/^\d+(\.\d+)?$/.test(w)) {
    value = parseFloat(w); j++;
    if (t[j] && /^\d+\/\d+$/.test(t[j])) { value += frac(t[j]); j++; }   // 1 1/2
  } else if (/^\d+\/\d+$/.test(w)) {
    value = frac(w); j++;
  } else if ((w === 'a' || w === 'an') && SMALL_FRACTIONS[t[j + 1]] !== undefined) {
    value = SMALL_FRACTIONS[t[j + 1]]; j += 2;
  } else if (SMALL_FRACTIONS[w] !== undefined) {
    value = SMALL_FRACTIONS[w]; j++;
  } else if (w === 'a' || w === 'an' || w === 'single') {
    value = 1; j++;
  } else if (w === 'couple') {
    value = 2; j++;
  } else if (w === 'dozen') {
    value = 12; j++;
  } else if (NUMBER_WORDS[w] != null) {
    let total = 0, cur = 0, any = false;
    while (t[j] !== undefined) {
      const x = t[j];
      if (NUMBER_WORDS[x] != null) { cur += NUMBER_WORDS[x]; any = true; j++; }
      else if (x === 'hundred' && any) { cur *= 100; j++; }
      else if (x === 'thousand' && any) { total += cur * 1000; cur = 0; j++; }
      else break;
    }
    if (!any) return null;
    value = total + cur;
  } else {
    return null;
  }

  // "and a half", "and a quarter"
  if (t[j] === 'and') {
    let k = j + 1;
    if (t[k] === 'a' || t[k] === 'an') k++;
    if (SMALL_FRACTIONS[t[k]] !== undefined) { value += SMALL_FRACTIONS[t[k]]; j = k + 1; }
  }
  // "half a", "a couple of", "a dozen"
  if (t[j] === 'a' && (value === 0.5 || value === 0.25)) j++;
  if (t[j] === 'couple') { value *= 2; j++; }
  if (t[j] === 'dozen') { value *= 12; j++; }
  if (t[j] === 'of' && value === 2 && t[j - 1] === 'couple') j++;
  return { value, next: j };
}

function frac(s) { const [a, b] = s.split('/').map(Number); return b ? a / b : NaN; }

// ---------------------------------------------------------------- units

const UNIT_ALIASES = {
  g: ['g', 'gram', 'grams', 'gramme', 'grammes', 'gm', 'gms', 'gr'],
  kg: ['kg', 'kilo', 'kilos', 'kilogram', 'kilograms'],
  ml: ['ml', 'mls', 'millilitre', 'millilitres', 'milliliter', 'milliliters'],
  l: ['l', 'litre', 'litres', 'liter', 'liters'],
  oz: ['oz', 'ounce', 'ounces'],
  lb: ['lb', 'lbs', 'pound', 'pounds'],
  tbsp: ['tbsp', 'tablespoon', 'tablespoons'],
  tsp: ['tsp', 'teaspoon', 'teaspoons'],
  kcal: ['kcal', 'kcals', 'cal', 'cals', 'calorie', 'calories', 'kilocalorie', 'kilocalories'],
  serving: ['serving', 'servings', 'portion', 'portions', 'serve', 'serves', 'helping', 'helpings'],
  unit: ['unit', 'units', 'piece', 'pieces', 'pc', 'pcs', 'item', 'items', 'each', 'x', 'whole'],
  slice: ['slice', 'slices'],
  cup: ['cup', 'cups'],
  scoop: ['scoop', 'scoops'],
  bowl: ['bowl', 'bowls'],
};
const UNIT_LOOKUP = {};
for (const u in UNIT_ALIASES) for (const a of UNIT_ALIASES[u]) UNIT_LOOKUP[a] = u;

// Metric units: [dimension, factor to base]. Only physical, unambiguous ones.
const METRIC = {
  g: ['g', 1], kg: ['g', 1000], oz: ['g', 28.349523125], lb: ['g', 453.59237],
  ml: ['ml', 1], l: ['ml', 1000], tbsp: ['ml', 15], tsp: ['ml', 5],
};

function normalizeUnit(u) {
  if (u == null || u === '') return null;
  const k = String(u).toLowerCase().trim();
  if (UNIT_LOOKUP[k]) return UNIT_LOOKUP[k];
  return singular(k.replace(/[^a-z]/g, '')) || null;
}

// Convert `amount` of unit `from` into unit `to` for a given food, using
// metric conversions and the food's named portions. Returns number or null.
function convert(food, amount, from, to, depth) {
  depth = depth || 0;
  if (from === to) return amount;
  if (METRIC[from] && METRIC[to]) {
    return METRIC[from][0] === METRIC[to][0] ? amount * METRIC[from][1] / METRIC[to][1] : null;
  }
  if (depth > 4) return null;
  const P = (food && food.portions) || {};
  if (P[from]) {
    const r = convert(food, amount * P[from].amount, P[from].unit, to, depth + 1);
    if (r != null) return r;
  }
  if (P[to] && P[to].amount > 0) {
    const r = convert(food, amount, from, P[to].unit, depth + 1);
    if (r != null) return r / P[to].amount;
  }
  return null;
}

// How many multiples of the food's nutrition basis does (amount, unit) represent?
function basisMultiple(food, amount, unit) {
  if (unit === 'kcal') {
    const k = food.nutrients.kcal;
    if (!isNum(k) || k <= 0) return { ok: false, error: `${food.name} has no calorie value, so I can't log it by calories.` };
    return { ok: true, mult: amount / k };
  }
  const inBasis = convert(food, amount, unit, food.basis.unit);
  if (inBasis == null) {
    return { ok: false, error: `I don't know how much one ${unit} of ${food.name} is.` };
  }
  return { ok: true, mult: inBasis / food.basis.amount };
}

// The unit to assume when the user gave none ("two protein bars").
function defaultUnitFor(food) {
  if (food.defaultUnit) return food.defaultUnit;
  for (const u of ['unit', 'serving']) {
    if (food.basis.unit === u || (food.portions && food.portions[u])) return u;
  }
  if (!METRIC[food.basis.unit]) return food.basis.unit;
  return null;  // e.g. chicken measured in grams: "two chicken" is ambiguous
}

function scaleNutrients(n, mult) {
  const out = {};
  for (const k of NUTRIENTS) out[k] = isNum(n[k]) ? n[k] * mult : null;
  return out;
}

function addNutrients(a, b) {
  const out = {};
  for (const k of NUTRIENTS) out[k] = isNum(a[k]) && isNum(b[k]) ? a[k] + b[k] : null;
  return out;
}

function zeroNutrients() { return { kcal: 0, protein: 0, carbs: 0, fat: 0 }; }

// ---------------------------------------------------------------- validation of stored data

function validateFood(f) {
  const errs = [];
  if (!f || typeof f !== 'object') return ['food must be an object'];
  if (typeof f.id !== 'string' || !f.id) errs.push('food.id missing');
  if (typeof f.name !== 'string' || !f.name.trim()) errs.push('food.name missing');
  if (!f.basis || !isNum(f.basis.amount) || f.basis.amount <= 0) errs.push(`${f.name}: basis.amount must be > 0`);
  if (!f.basis || typeof f.basis.unit !== 'string') errs.push(`${f.name}: basis.unit missing`);
  if (!f.nutrients || typeof f.nutrients !== 'object') errs.push(`${f.name}: nutrients missing`);
  else for (const k of NUTRIENTS) {
    const v = f.nutrients[k];
    if (!(v === null || (isNum(v) && v >= 0))) errs.push(`${f.name}: ${k} must be a number >= 0 or null (unknown)`);
  }
  if (f.portions) for (const p in f.portions) {
    const v = f.portions[p];
    if (!v || !isNum(v.amount) || v.amount <= 0 || typeof v.unit !== 'string') errs.push(`${f.name}: portion ${p} invalid`);
  }
  if (f.aliases && !Array.isArray(f.aliases)) errs.push(`${f.name}: aliases must be a list`);
  return errs;
}

function validateDb(db) {
  const errs = [];
  if (!db || db.schemaVersion !== SCHEMA_VERSION) errs.push('unknown schemaVersion');
  for (const id in db.foods || {}) {
    if (db.foods[id].id !== id) errs.push(`food key ${id} != id`);
    errs.push(...validateFood(db.foods[id]));
  }
  for (const id in db.recipes || {}) {
    const r = db.recipes[id];
    if (r.id !== id) errs.push(`recipe key ${id} != id`);
    if (!Array.isArray(r.ingredients) || !r.ingredients.length) errs.push(`${r.name}: recipe needs ingredients`);
    else for (const ing of r.ingredients) {
      if (!db.foods[ing.foodId]) errs.push(`${r.name}: unknown ingredient ${ing.foodId}`);
      if (!isNum(ing.amount) || ing.amount < 0) errs.push(`${r.name}: bad ingredient amount`);
    }
  }
  for (const cat in db.defaults || {}) {
    if (!db.foods[db.defaults[cat]]) errs.push(`default for ${cat} points to missing food`);
  }
  const seen = new Set();
  for (const e of db.entries || []) {
    if (seen.has(e.id)) errs.push(`duplicate entry id ${e.id}`);
    seen.add(e.id);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date)) errs.push(`entry ${e.id} has bad date`);
    if (!isNum(e.amount) || e.amount <= 0) errs.push(`entry ${e.id} has bad amount`);
  }
  return errs;
}

// ---------------------------------------------------------------- dates

// tzOffsetMin: minutes east of UTC (= -Date.getTimezoneOffset()).
function localDate(now, tzOffsetMin, dayStartHour) {
  const ms = now.getTime() + (tzOffsetMin || 0) * 60000 - (dayStartHour || 0) * 3600000;
  return new Date(ms).toISOString().slice(0, 10);
}

function shiftDate(isoDate, days) {
  const d = new Date(isoDate + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function ctxDefaults(db, ctx) {
  ctx = Object.assign({}, ctx || {});
  if (!ctx.now) ctx.now = new Date();
  if (!isNum(ctx.tzOffsetMin)) ctx.tzOffsetMin = -ctx.now.getTimezoneOffset();
  ctx.today = localDate(ctx.now, ctx.tzOffsetMin, db.settings && db.settings.dayStartHour);
  return ctx;
}

function resolveDate(spec, ctx) {
  if (spec == null || spec === 'today') return ctx.today;
  if (spec === 'yesterday') return shiftDate(ctx.today, -1);
  if (/^\d{4}-\d{2}-\d{2}$/.test(spec)) return spec;
  return null;
}

// ---------------------------------------------------------------- food resolution

function activeFoods(db) { return Object.values(db.foods).filter(f => !f.archived); }
function activeRecipes(db) { return Object.values(db.recipes).filter(r => !r.archived); }

function refName(db, ref) {
  const o = ref.type === 'recipe' ? db.recipes[ref.id] : db.foods[ref.id];
  return o ? o.name : ref.id;
}

function uniqRefs(refs) {
  const seen = new Set(), out = [];
  for (const r of refs) { const k = r.type + ':' + r.id; if (!seen.has(k)) { seen.add(k); out.push(r); } }
  return out;
}

function categoryMembers(db, catKey) {
  return activeFoods(db).filter(f => f.category && norm(f.category) === catKey);
}

// Resolution order: explicit id / exact name -> alias -> category default ->
// confident fuzzy match -> clarification. Never substitutes silently.
function resolve(db, phrase) {
  const raw = String(phrase || '').trim();
  if (!raw) return { ok: false, reason: 'empty', candidates: [] };

  // 1a. explicit id ("id:food_x" or bare id)
  const idm = raw.replace(/^id:/, '');
  if (db.foods[idm] && !db.foods[idm].archived) return { ok: true, ref: { type: 'food', id: idm }, how: 'id' };
  if (db.recipes[idm] && !db.recipes[idm].archived) return { ok: true, ref: { type: 'recipe', id: idm }, how: 'id' };

  const key = norm(raw);
  const foods = activeFoods(db), recipes = activeRecipes(db);
  const all = foods.map(f => ({ type: 'food', o: f })).concat(recipes.map(r => ({ type: 'recipe', o: r })));

  // 1b. exact name
  let hits = all.filter(x => norm(x.o.name) === key);
  if (hits.length === 1) return { ok: true, ref: { type: hits[0].type, id: hits[0].o.id }, how: 'name' };
  if (hits.length > 1) return ambiguous(hits.map(h => ({ type: h.type, id: h.o.id })));

  // 2. alias
  hits = all.filter(x => (x.o.aliases || []).some(a => norm(a) === key));
  if (hits.length === 1) return { ok: true, ref: { type: hits[0].type, id: hits[0].o.id }, how: 'alias' };
  if (hits.length > 1) return ambiguous(hits.map(h => ({ type: h.type, id: h.o.id })));

  // 3. category default
  const cat = resolveCategory(db, key);
  if (cat) return cat;

  // 4. fuzzy
  const scored = [];
  for (const x of all) {
    const keys = [x.o.name].concat(x.o.aliases || []);
    let best = 0;
    for (const k of keys) best = Math.max(best, similarity(key, norm(k)));
    scored.push({ ref: { type: x.type, id: x.o.id }, score: best });
  }
  // categories participate in fuzzy matching too (via their default)
  const cats = new Set(foods.filter(f => f.category).map(f => norm(f.category)));
  for (const c of cats) {
    const s = similarity(key, c);
    if (s >= 0.82) {
      const r = resolveCategory(db, c);
      if (r && r.ok) scored.push({ ref: r.ref, score: s });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  const top = scored[0];
  if (top && top.score >= 0.82) {
    const rival = scored.find(s => s.score > top.score - 0.08 && !(s.ref.type === top.ref.type && s.ref.id === top.ref.id));
    if (!rival) return { ok: true, ref: top.ref, how: 'fuzzy', score: top.score };
  }
  const cands = uniqRefs(scored.filter(s => s.score >= 0.45).map(s => s.ref)).slice(0, 4);
  if (cands.length) return ambiguous(cands);
  return { ok: false, reason: 'not_found', candidates: [] };
}

function resolveCategory(db, key) {
  const members = categoryMembers(db, key);
  const catAliasHit = activeFoods(db).find(f => (f.categoryAliases || []).some(a => norm(a) === key));
  if (!members.length && catAliasHit) return resolveCategory(db, norm(catAliasHit.category));
  if (!members.length) return null;
  const def = db.defaults[key];
  if (def && db.foods[def] && !db.foods[def].archived) return { ok: true, ref: { type: 'food', id: def }, how: 'default' };
  if (members.length === 1) return { ok: true, ref: { type: 'food', id: members[0].id }, how: 'category' };
  return ambiguous(members.map(f => ({ type: 'food', id: f.id })));
}

function ambiguous(refs) { return { ok: false, reason: 'ambiguous', candidates: uniqRefs(refs) }; }

// Resolve a food among a restricted set (recipe ingredients, category members).
function resolveAmong(db, phrase, foodIds) {
  const key = norm(phrase);
  const pool = foodIds.map(id => db.foods[id]).filter(Boolean);
  const exact = pool.filter(f => norm(f.name) === key || (f.aliases || []).some(a => norm(a) === key) || (f.category && norm(f.category) === key));
  if (exact.length === 1) return exact[0].id;
  // token containment: "cheese" matches "Cheddar Cheese"; "cinnamon" matches "Cinnamon Rice Cakes"
  const kt = key.split(' ');
  const contain = pool.filter(f => {
    const words = new Set(norm([f.name].concat(f.aliases || [], f.category || []).join(' ')).split(' '));
    return kt.every(w => words.has(w));
  });
  if (contain.length === 1) return contain[0].id;
  const scored = pool.map(f => ({ id: f.id, s: Math.max(...[f.name].concat(f.aliases || []).map(n => similarity(key, norm(n)))) }))
    .sort((a, b) => b.s - a.s);
  if (scored[0] && scored[0].s >= 0.82 && (!scored[1] || scored[1].s < scored[0].s - 0.08)) return scored[0].id;
  return null;
}

// ---------------------------------------------------------------- nutrition computation

// Compute one logged item. Returns { ok, item } or { ok:false, error, clarify? }.
function computeItem(db, spec) {
  const res = resolve(db, spec.food);
  if (!res.ok) return { ok: false, unresolved: true, phrase: spec.food, res };
  return computeForRef(db, res.ref, spec, res.how);
}

function computeForRef(db, ref, spec, how) {
  const qty = spec.quantity == null ? null : spec.quantity;
  let unit = normalizeUnit(spec.unit);

  if (ref.type === 'food') {
    const food = db.foods[ref.id];
    if (unit && !METRIC[unit] && unit !== 'kcal' && !(food.portions && food.portions[unit]) && unit !== food.basis.unit) {
      return { ok: false, error: `I don't know how much one ${unit} of ${food.name} is.` };
    }
    if (!unit) unit = defaultUnitFor(food);
    if (!unit) return { ok: false, error: `How much ${food.name}? Say an amount like "150 grams".` };
    const amount = qty == null ? 1 : qty;
    const m = basisMultiple(food, amount, unit);
    if (!m.ok) return { ok: false, error: m.error };
    return {
      ok: true,
      item: {
        ref, name: food.name, amount, unit, how,
        nutrients: scaleNutrients(food.nutrients, m.mult),
        foodVersion: food.version || 1,
      },
    };
  }

  // recipe
  const recipe = db.recipes[ref.id];
  const base = recipeComponents(db, recipe, spec.overrides || []);
  if (!base.ok) return base;
  let amount = qty == null ? 1 : qty;
  if (!unit) unit = 'serving';
  let servings;
  if (unit === 'serving' || unit === 'unit' || unit === 'bowl') { servings = amount; unit = 'serving'; }
  else if (unit === 'kcal') {
    const perServingKcal = base.total.kcal / (recipe.servings || 1);
    if (!isNum(perServingKcal) || perServingKcal <= 0) return { ok: false, error: `${recipe.name} has unknown calories, so I can't log it by calories.` };
    servings = amount / perServingKcal;
  } else {
    return { ok: false, error: `${recipe.name} is a recipe; say servings (e.g. "half a ${recipe.name}") or calories.` };
  }
  const scale = servings / (recipe.servings || 1);
  // Overridden ingredients keep their explicit amounts; others scale.
  const components = base.components.map(c => c.overridden ? c : Object.assign({}, c, {
    amount: c.amount * scale,
    nutrients: scaleNutrients(c.nutrients, scale),
  }));
  let total = zeroNutrients();
  for (const c of components) total = addNutrients(total, c.nutrients);
  return {
    ok: true,
    item: {
      ref, name: recipe.name + (base.notes.length ? ` (${base.notes.join(', ')})` : ''),
      amount, unit, how, nutrients: total, components,
      overrides: (spec.overrides || []).length ? clone(spec.overrides) : undefined,
    },
  };
}

// Apply one-time overrides to a recipe (never modifies the stored recipe).
function recipeComponents(db, recipe, overrides) {
  const ings = recipe.ingredients.map(i => Object.assign({ overridden: false }, i));
  const notes = [];
  for (const ov of overrides) {
    const target = ov.replace || ov.food;
    const id = resolveAmong(db, target, ings.map(i => i.foodId));
    if (ov.replace) {
      if (!id) return { ok: false, error: `${recipe.name} has no "${ov.replace}" to swap.` };
      const sub = resolve(db, ov.food);
      if (!sub.ok || sub.ref.type !== 'food') return { ok: false, unresolved: true, phrase: ov.food, res: sub };
      const ing = ings.find(i => i.foodId === id);
      ing.foodId = sub.ref.id;
      if (ov.quantity != null) { ing.amount = ov.quantity; ing.unit = normalizeUnit(ov.unit) || ing.unit; ing.overridden = true; }
      notes.push(`${db.foods[sub.ref.id].name} instead of ${db.foods[id].name}`);
      continue;
    }
    if (!id) {
      // Not an ingredient: an addition ("usual lunch plus an apple") belongs as its own item.
      return { ok: false, error: `${recipe.name} has no ingredient matching "${ov.food}".` };
    }
    const ing = ings.find(i => i.foodId === id);
    if (ov.remove) { ing.amount = 0; ing.overridden = true; notes.push(`no ${db.foods[id].name}`); continue; }
    if (ov.quantity == null) return { ok: false, error: `How much ${db.foods[id].name} in ${recipe.name}?` };
    ing.amount = ov.quantity;
    ing.unit = normalizeUnit(ov.unit) || ing.unit;
    ing.overridden = true;
    notes.push(`${fmtNum(ing.amount)}${unitLabel(ing.unit, ing.amount)} ${db.foods[id].name}`);
  }
  const components = [];
  let total = zeroNutrients();
  for (const ing of ings) {
    const food = db.foods[ing.foodId];
    if (!food) return { ok: false, error: `${recipe.name} refers to a missing food.` };
    let n;
    if (ing.amount === 0) n = zeroNutrients();
    else {
      const m = basisMultiple(food, ing.amount, normalizeUnit(ing.unit) || defaultUnitFor(food));
      if (!m.ok) return { ok: false, error: m.error };
      n = scaleNutrients(food.nutrients, m.mult);
    }
    components.push({ foodId: food.id, name: food.name, amount: ing.amount, unit: ing.unit, overridden: ing.overridden, nutrients: n });
    total = addNutrients(total, n);
  }
  return { ok: true, components, total, notes };
}

// ---------------------------------------------------------------- AI operation schema

const INTENTS = {
  log: ['items', 'meal', 'date'],
  correct: ['items'],
  undo: [],
  revert_change: [],
  query: ['metric', 'date'],
  list: ['date'],
  set_default: ['category', 'food'],
  add_alias: ['alias', 'food'],
  save_recipe: ['name', 'aliases'],
  register_food: ['food', 'makeDefault', 'replaces'],
  edit_entry: ['entryId', 'quantity', 'unit'],
  delete_entry: ['entryId'],
  restore_entry: ['entryId'],
  unclear: ['question'],
};
const COMMON_KEYS = ['intent', 'confirmed', 'force'];
const ITEM_KEYS = ['food', 'quantity', 'unit', 'overrides'];
const OVERRIDE_KEYS = ['food', 'quantity', 'unit', 'remove', 'replace'];
const METRICS = ['kcal', 'protein', 'carbs', 'fat', 'all'];

function checkKeys(obj, allowed, path, errs) {
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) errs.push(`${path}: unexpected key "${k}"`);
}
function str(v, path, errs, opts) {
  opts = opts || {};
  if (v == null) { if (!opts.optional) errs.push(`${path}: required`); return; }
  if (typeof v !== 'string' || (!opts.allowEmpty && !v.trim()) || v.length > 200) errs.push(`${path}: must be a short string`);
}
function qty(v, path, errs) {
  if (v == null) return;
  if (!isNum(v) || v < 0 || v > MAX_QTY) errs.push(`${path}: must be a number between 0 and ${MAX_QTY}`);
}
function unitField(v, path, errs) {
  if (v == null) return;
  if (typeof v !== 'string' || v.length > 30) errs.push(`${path}: bad unit`);
}

function validateItems(items, errs, opts) {
  if (!Array.isArray(items) || !items.length || items.length > 20) { errs.push('items: must be a list of 1-20 items'); return; }
  items.forEach((it, i) => {
    const p = `items[${i}]`;
    if (!it || typeof it !== 'object' || Array.isArray(it)) { errs.push(`${p}: must be an object`); return; }
    checkKeys(it, ITEM_KEYS, p, errs);
    str(it.food, p + '.food', errs, { optional: !!opts.foodOptional });
    qty(it.quantity, p + '.quantity', errs);
    if (it.quantity === 0) errs.push(`${p}.quantity: must be greater than 0`);
    unitField(it.unit, p + '.unit', errs);
    if (it.overrides != null) {
      if (!Array.isArray(it.overrides) || it.overrides.length > 10) { errs.push(`${p}.overrides: must be a list`); return; }
      it.overrides.forEach((o, j) => {
        const q = `${p}.overrides[${j}]`;
        if (!o || typeof o !== 'object') { errs.push(`${q}: must be an object`); return; }
        checkKeys(o, OVERRIDE_KEYS, q, errs);
        str(o.food, q + '.food', errs);
        qty(o.quantity, q + '.quantity', errs);
        unitField(o.unit, q + '.unit', errs);
        if (o.remove != null && typeof o.remove !== 'boolean') errs.push(`${q}.remove: must be boolean`);
        str(o.replace, q + '.replace', errs, { optional: true });
      });
    }
  });
}

function validateLabelFood(f, errs) {
  if (!f || typeof f !== 'object') { errs.push('food: required'); return; }
  checkKeys(f, ['name', 'basis', 'nutrients', 'portions', 'category', 'aliases', 'kj'], 'food', errs);
  str(f.name, 'food.name', errs);
  if (!f.basis || !isNum(f.basis.amount) || f.basis.amount <= 0 || typeof f.basis.unit !== 'string') errs.push('food.basis: needs amount > 0 and unit');
  if (!f.nutrients || typeof f.nutrients !== 'object') errs.push('food.nutrients: required');
  else {
    checkKeys(f.nutrients, NUTRIENTS, 'food.nutrients', errs);
    for (const k of NUTRIENTS) {
      const v = f.nutrients[k];
      if (!(v === null || v === undefined || (isNum(v) && v >= 0 && v < 10000))) errs.push(`food.nutrients.${k}: number >= 0 or null`);
    }
  }
  if (f.kj != null && (!isNum(f.kj) || f.kj < 0)) errs.push('food.kj: number');
  if (f.portions != null) {
    if (typeof f.portions !== 'object') errs.push('food.portions: object');
    else for (const p in f.portions) {
      const v = f.portions[p];
      if (!v || !isNum(v.amount) || v.amount <= 0 || typeof v.unit !== 'string') errs.push(`food.portions.${p}: needs amount and unit`);
    }
  }
  str(f.category, 'food.category', errs, { optional: true });
  if (f.aliases != null && (!Array.isArray(f.aliases) || f.aliases.some(a => typeof a !== 'string'))) errs.push('food.aliases: list of strings');
}

// Strictly validate an operation (from the model, the local parser or the UI).
function validateOp(op) {
  const errs = [];
  if (!op || typeof op !== 'object' || Array.isArray(op)) return { ok: false, errors: ['operation must be an object'] };
  const fields = INTENTS[op.intent];
  if (!fields) return { ok: false, errors: [`unknown intent "${op.intent}"`] };
  checkKeys(op, fields.concat(COMMON_KEYS), 'op', errs);
  for (const b of ['confirmed', 'force', 'makeDefault']) if (op[b] != null && typeof op[b] !== 'boolean') errs.push(`${b}: must be boolean`);
  switch (op.intent) {
    case 'log':
      validateItems(op.items, errs, {});
      str(op.meal, 'meal', errs, { optional: true });
      if (op.date != null && !(op.date === 'today' || op.date === 'yesterday' || /^\d{4}-\d{2}-\d{2}$/.test(op.date))) errs.push('date: today, yesterday or YYYY-MM-DD');
      break;
    case 'correct': validateItems(op.items, errs, { foodOptional: true }); break;
    case 'query':
      if (op.metric != null && !METRICS.includes(op.metric)) errs.push(`metric: one of ${METRICS.join(', ')}`);
      if (op.date != null && !(op.date === 'today' || op.date === 'yesterday' || /^\d{4}-\d{2}-\d{2}$/.test(op.date))) errs.push('date: today, yesterday or YYYY-MM-DD');
      break;
    case 'list':
      if (op.date != null && !(op.date === 'today' || op.date === 'yesterday' || /^\d{4}-\d{2}-\d{2}$/.test(op.date))) errs.push('date: today, yesterday or YYYY-MM-DD');
      break;
    case 'set_default': str(op.category, 'category', errs); str(op.food, 'food', errs); break;
    case 'add_alias': str(op.alias, 'alias', errs); str(op.food, 'food', errs); break;
    case 'save_recipe':
      str(op.name, 'name', errs);
      if (op.aliases != null && (!Array.isArray(op.aliases) || op.aliases.some(a => typeof a !== 'string'))) errs.push('aliases: list of strings');
      break;
    case 'register_food': validateLabelFood(op.food, errs); str(op.replaces, 'replaces', errs, { optional: true }); break;
    case 'edit_entry': str(op.entryId, 'entryId', errs); qty(op.quantity, 'quantity', errs); if (!(op.quantity > 0)) errs.push('quantity: must be > 0'); unitField(op.unit, 'unit', errs); break;
    case 'delete_entry': case 'restore_entry': str(op.entryId, 'entryId', errs); break;
    case 'unclear': str(op.question, 'question', errs, { optional: true }); break;
  }
  return errs.length ? { ok: false, errors: errs } : { ok: true };
}

// Extract a JSON operation from model output (object, JSON text, or text with
// a ```json fence / surrounding prose). Returns { ok, op } or { ok:false, error }.
function parseModelOutput(out) {
  if (out && typeof out === 'object') return { ok: true, op: out };
  if (typeof out !== 'string' || !out.trim()) return { ok: false, error: 'empty model output' };
  let s = out.trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  const start = s.indexOf('{'), end = s.lastIndexOf('}');
  if (start < 0 || end <= start) return { ok: false, error: 'no JSON object in model output' };
  try { return { ok: true, op: JSON.parse(s.slice(start, end + 1)) }; }
  catch (e) { return { ok: false, error: 'invalid JSON from model: ' + e.message }; }
}

// ---------------------------------------------------------------- deterministic local parser

const MEALS = ['breakfast', 'brunch', 'lunch', 'dinner', 'supper', 'snack', 'dessert'];
const LEAD_IN = /^(?:(?:ok(?:ay)?|hey|so|um+|uh+)\s+)*(?:(?:i\s+)?(?:just\s+)?(?:had|ate|have had|ive had|drank|consumed)|log(?:ged)?|add|track|record|eaten|i\s+(?:am\s+)?eating)\s+/;

// Parse free text into an operation. Returns an op, or null when the text is
// not something the local parser understands confidently.
function parseCommand(text, vocab) {
  let s = preNormalizeText(text).replace(/[!?]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/[.,]$/, '');
  if (!s) return null;

  if (/^(?:please\s+)?(?:undo|scratch|delete|remove|cancel)(?:\s+(?:that|this|it|the last one|(?:my |the )?last(?: entry| log| one| item)?))?$/.test(s)) return { intent: 'undo' };
  if (/^(?:revert|undo)\s+(?:that\s+|the\s+|my\s+)?(?:last\s+)?(?:database\s+)?change$/.test(s)) return { intent: 'revert_change' };

  let m;
  if ((m = s.match(/^how (?:much|many) (protein|calories|cals|kcal|carbs|carbohydrates|fat)\b(?:.*?\b(today|yesterday))?/))) {
    const map = { protein: 'protein', calories: 'kcal', cals: 'kcal', kcal: 'kcal', carbs: 'carbs', carbohydrates: 'carbs', fat: 'fat' };
    return { intent: 'query', metric: map[m[1]], date: m[2] || 'today' };
  }
  if (/^(?:whats my |what are my |show (?:me )?my |give me my )?(?:daily |todays |today )?(?:totals?|macros|nutrition|breakdown)(?: today| so far)?$/.test(s)) return { intent: 'query', metric: 'all', date: 'today' };
  if ((m = s.match(/^what (?:did|have) i (?:eat|eaten|had|have)(?:.*?\b(today|yesterday))?/))) return { intent: 'list', date: m[1] || 'today' };

  if ((m = s.match(/^(?:change|set|make) (?:my |the )?default (.+?) (?:to|as) (?:the )?(.+)$/))) return { intent: 'set_default', category: m[1], food: m[2] };
  if ((m = s.match(/^(?:make|set) (?:the )?(.+?) (?:my|the) default(?: for (.+))?$/))) return m[2] ? { intent: 'set_default', category: m[2], food: m[1] } : null;
  if ((m = s.match(/^when i say (.+?),? i mean (.+)$/))) return { intent: 'add_alias', alias: m[1], food: m[2] };
  if ((m = s.match(/^save (?:this|that|the last)(?: \w+)? as (?:my )?(.+)$/))) return { intent: 'save_recipe', name: titleCase(m[1]) };

  if ((m = s.match(/^(?:no,? |oh,? )?actually,? (?:it was |that was |make (?:that|it) |i had |there were |it was actually )?(.+)$/))) {
    const items = parseItems(m[1], vocab, true);
    return items ? { intent: 'correct', items } : null;
  }

  let date = null, meal = null;
  if (/\byesterday\b/.test(s)) { date = 'yesterday'; s = s.replace(/\byesterday\b/, ' '); }
  const mealRe = new RegExp(`\\b(?:for|at|with) (${MEALS.join('|')})\\b`);
  if ((m = s.match(mealRe))) { meal = m[1]; s = s.replace(mealRe, ' '); }
  else if ((m = s.match(new RegExp(`^(${MEALS.join('|')})\\s*:?\\s+(?:was |is )?`)))) { meal = m[1]; s = s.slice(m[0].length); }
  s = s.replace(/\s+/g, ' ').trim().replace(LEAD_IN, '').replace(/\s+(?:today|just now|now)$/, '');
  const items = parseItems(s, vocab, false);
  if (!items) return null;
  const op = { intent: 'log', items };
  if (meal) op.meal = meal;
  if (date) op.date = date;
  return op;
}

function titleCase(s) { return s.replace(/\b\w/g, c => c.toUpperCase()); }

// Split "oats and two energy bars, usual lunch but only 10 g of cheese".
function parseItems(s, vocab, foodOptional) {
  // protect multi-word names containing "and"/"with" (e.g. "mac and cheese")
  const protectedNames = (vocab || []).map(v => preNormalizeText(v)).filter(v => /\b(and|with|plus)\b/.test(v)).sort((a, b) => b.length - a.length);
  const placeholders = [];
  for (const name of protectedNames) {
    if (s.includes(name)) { placeholders.push(name); s = s.split(name).join(`__p${placeholders.length - 1}__`); }
  }
  const restore = x => x.replace(/__p(\d+)__/g, (_, i) => placeholders[+i]);

  const segments = s.split(/\s*(?:,|;|\band\b(?! a half| a quarter)|\bplus\b|&)\s*/).map(x => x.trim()).filter(Boolean);
  const items = [];
  let current = null;
  for (let seg of segments) {
    seg = restore(seg);
    let butPart = null;
    const bm = seg.match(/^(.*?)\s+(?:but|except)\s+(.*)$/) ||
      seg.match(/^(.*?)\s+(without\s+.*|with\s+(?:only|just|no|extra)\s+.*|with\s+.+\s+instead of\s+.*)$/);
    if (bm && bm[1]) { seg = bm[1]; butPart = bm[2]; }

    if (current && !bm && isModifier(seg)) {
      const ov = parseOverride(seg);
      if (!ov) return null;
      current.overrides.push(ov);
      continue;
    }
    const it = parseSegment(seg, foodOptional);
    if (!it) return null;
    it.overrides = [];
    if (butPart) {
      const ov = parseOverride(butPart);
      if (!ov) return null;
      it.overrides.push(ov);
    }
    items.push(it);
    current = it;
  }
  if (!items.length) return null;
  for (const it of items) if (!it.overrides.length) delete it.overrides;
  return items;
}

function isModifier(seg) { return /^(?:no|without|hold the|only|just|less|extra|swap|use|with)\b/.test(seg) || /\binstead of\b/.test(seg); }

function parseOverride(seg) {
  let m;
  seg = seg.trim().replace(/^with\s+/, '');
  if ((m = seg.match(/^(?:no|without|hold the|skip the|minus)\s+(?:the\s+|any\s+)?(.+)$/))) return { food: m[1], remove: true };
  if ((m = seg.match(/^(?:swap|replace)\s+(?:the\s+)?(.+?)\s+(?:for|with)\s+(.+)$/))) {
    const sub = parseSegment(m[2]); if (!sub) return null;
    return dropNulls({ food: sub.food, quantity: sub.quantity, unit: sub.unit, replace: m[1] });
  }
  if ((m = seg.match(/^(?:use\s+)?(.+?)\s+instead of\s+(?:the\s+)?(.+)$/))) {
    const sub = parseSegment(m[1]); if (!sub) return null;
    return dropNulls({ food: sub.food, quantity: sub.quantity, unit: sub.unit, replace: m[2] });
  }
  seg = seg.replace(/^(?:only|just)\s+/, '');
  const it = parseSegment(seg);
  if (!it || it.quantity == null) return null;
  return dropNulls({ food: it.food, quantity: it.quantity, unit: it.unit });
}

function dropNulls(o) { for (const k in o) if (o[k] == null) delete o[k]; return o; }

// "175 grams of chicken", "two protein bars", "200 calories of rice cakes",
// "chicken 175g", "half a bagel", "oats".
function parseSegment(seg, foodOptional) {
  const t = tokens(seg);
  if (!t.length) return null;
  let quantity = null, unit = null, i = 0;
  const q = parseQuantity(t, 0);
  if (q && isNum(q.value)) {
    quantity = q.value; i = q.next;
    if (t[i] && UNIT_LOOKUP[t[i]]) { unit = UNIT_LOOKUP[t[i]]; i++; }
    else if (t[i] && t[i + 1] === 'of' && /^[a-z]+$/.test(t[i]) && t[i] !== 'worth') { unit = normalizeUnit(t[i]); i++; }
    if (t[i] === 'worth') i++;
    if (t[i] === 'of') i++;
  } else {
    // trailing quantity: "chicken 175 g", "rice cakes x 2"
    for (let k = 1; k < t.length; k++) {
      const tq = parseQuantity(t, k);
      if (tq && isNum(tq.value) && /^\d/.test(t[k])) {
        let j = tq.next, u = null;
        if (t[j] && UNIT_LOOKUP[t[j]]) { u = UNIT_LOOKUP[t[j]]; j++; }
        if (j === t.length) { quantity = tq.value; unit = u; t.length = k; break; }
      }
    }
  }
  const food = t.slice(i).join(' ').trim();
  if (!food && !foodOptional) return null;
  if (!food && quantity == null) return null;
  if (quantity === 0) return null;
  return { food: food || null, quantity, unit };
}

// ---------------------------------------------------------------- applying operations

// apply(db, op, ctx) -> { db, result }
// The input db is never mutated. If anything fails, the returned db is the
// original object and result.status !== 'ok'. Callers save only when
// result.changed is true, and report success only after the save succeeds.
function apply(db, op, ctx) {
  const v = validateOp(op);
  if (!v.ok) return { db, result: { status: 'invalid', changed: false, message: 'I could not understand that operation.', errors: v.errors } };
  ctx = ctxDefaults(db, ctx);
  const work = clone(db);
  let result;
  try {
    result = HANDLERS[op.intent](work, op, ctx);
  } catch (e) {
    return { db, result: { status: 'error', changed: false, message: 'Something went wrong; nothing was changed.', errors: [String(e && e.message || e)] } };
  }
  if (!result.changed) return { db, result };
  const errs = validateDb(work);
  if (errs.length) return { db, result: { status: 'error', changed: false, message: 'That change would corrupt the database; nothing was changed.', errors: errs } };
  return { db: work, result };
}

const HANDLERS = {
  log: handleLog,
  correct: handleCorrect,
  undo: handleUndo,
  revert_change: handleRevertChange,
  query: handleQuery,
  list: handleList,
  set_default: handleSetDefault,
  add_alias: handleAddAlias,
  save_recipe: handleSaveRecipe,
  register_food: handleRegisterFood,
  edit_entry: handleEditEntry,
  delete_entry: (db, op) => setDeleted(db, op.entryId, true),
  restore_entry: (db, op) => setDeleted(db, op.entryId, false),
  unclear: (db, op) => ({ status: 'clarify', changed: false, message: op.question || 'Sorry, what did you eat?' }),
};

// Compute all items; on the first unresolved item return a clarification with
// ready-to-run operations for each candidate.
function computeAll(db, op, items) {
  const out = [];
  for (let i = 0; i < items.length; i++) {
    const r = computeItem(db, items[i]);
    if (r.ok) { out.push(r.item); continue; }
    if (r.unresolved) return clarifyFood(db, op, i, r.phrase, r.res);
    return { status: 'needs_info', changed: false, message: r.error };
  }
  return { ok: true, items: out };
}

function clarifyFood(db, op, index, phrase, res) {
  if (!res.candidates.length) {
    return { status: 'unknown_food', changed: false, phrase, message: `I don't know "${phrase}" yet. Add it by sharing a nutrition label photo to OpenIntake.` };
  }
  const choices = {};
  for (const ref of res.candidates) {
    const next = clone(op);
    const it = next.items ? next.items[index] : null;
    // the unresolved phrase may be the item or one of its overrides
    if (it && it.food === phrase) it.food = 'id:' + ref.id;
    else if (it && it.overrides) for (const o of it.overrides) if (o.food === phrase) o.food = 'id:' + ref.id;
    choices[refName(db, ref)] = next;
  }
  return { status: 'choose', changed: false, phrase, message: `Which "${phrase}" did you mean?`, choices };
}

function recentKey(text) { return norm(text || ''); }

function handleLog(db, op, ctx) {
  const date = resolveDate(op.date, ctx);
  // duplicate protection
  const nowMs = ctx.now.getTime();
  db.recent = (db.recent || []).filter(r => nowMs - r.at < 24 * 3600 * 1000).slice(-50);
  if (ctx.requestId) {
    const dup = db.recent.find(r => r.requestId === ctx.requestId);
    if (dup) return { status: 'duplicate', changed: false, message: 'Already logged that one.', batchId: dup.batchId };
  }
  const key = ctx.text ? recentKey(ctx.text) : null;
  if (key && !op.force) {
    const dup = db.recent.find(r => r.key === key && nowMs - r.at < DUPLICATE_WINDOW_MS);
    if (dup && db.entries.some(e => e.batchId === dup.batchId && !e.deleted)) {
      const force = clone(op); force.force = true;
      return { status: 'confirm', changed: false, message: 'You logged the same thing moments ago. Log it again?', confirmOp: force };
    }
  }

  const c = computeAll(db, op, op.items);
  if (!c.ok) return c;
  const batchId = makeId('b', ctx);
  const entries = c.items.map(item => ({
    id: makeId('e', ctx), batchId,
    ts: ctx.now.toISOString(), tz: ctx.tzOffsetMin, date,
    meal: op.meal || null,
    ref: item.ref, name: item.name, amount: item.amount, unit: item.unit,
    nutrients: item.nutrients, components: item.components, overrides: item.overrides,
    foodVersion: item.foodVersion, text: ctx.text || null, deleted: false,
  }));
  for (const e of entries) dropUndefined(e);
  db.entries.push(...entries);
  db.recent.push({ at: nowMs, key, requestId: ctx.requestId || null, batchId });
  const dayTotals = totalsFor(db, date);
  return {
    status: 'ok', changed: true, batchId, entries,
    message: `Logged ${entries.map(describeEntry).join(', ')}. ${date === ctx.today ? 'Today' : date}: ${fmtTotals(dayTotals)}.`,
    totals: dayTotals,
  };
}

function dropUndefined(o) { for (const k in o) if (o[k] === undefined) delete o[k]; return o; }

function lastBatch(db) {
  for (let i = db.entries.length - 1; i >= 0; i--) {
    const e = db.entries[i];
    if (!e.deleted) return db.entries.filter(x => x.batchId === e.batchId && !x.deleted);
  }
  return null;
}

function handleUndo(db, op, ctx) {
  const batch = lastBatch(db);
  if (!batch) return { status: 'noop', changed: false, message: 'Nothing to undo.' };
  for (const e of batch) { e.deleted = true; e.deletedAt = ctx.now.toISOString(); }
  const t = totalsFor(db, batch[0].date);
  return { status: 'ok', changed: true, message: `Removed ${batch.map(describeEntry).join(', ')}. ${batch[0].date === ctx.today ? 'Today' : batch[0].date}: ${fmtTotals(t)}.`, removed: batch.map(e => e.id), totals: t };
}

// "Actually, that was three protein bars": edits the most recent batch.
function handleCorrect(db, op, ctx) {
  const batch = lastBatch(db);
  if (!batch) return { status: 'noop', changed: false, message: 'There is nothing recent to correct.' };
  const changes = [];
  for (let i = 0; i < op.items.length; i++) {
    const it = op.items[i];
    let target = null, newRef = null;
    if (it.food) {
      const res = resolve(db, it.food);
      if (!res.ok) return clarifyFood(db, op, i, it.food, res);
      newRef = res.ref;
      target = batch.find(e => e.ref.type === newRef.type && e.ref.id === newRef.id);
      if (!target && batch.length === 1) target = batch[0];           // food itself was wrong
      if (!target) return { status: 'needs_info', changed: false, message: `Your last entry didn't include ${refName(db, newRef)}.` };
    } else {
      if (batch.length !== 1) return { status: 'needs_info', changed: false, message: `Your last entry had ${batch.length} foods; which one?` };
      target = batch[0];
    }
    const ref = newRef || target.ref;
    const sameFood = ref.type === target.ref.type && ref.id === target.ref.id;
    const spec = {
      quantity: it.quantity != null ? it.quantity : target.amount,
      unit: it.unit != null ? it.unit : (it.quantity != null && !sameFood ? null : target.unit),
      overrides: it.overrides || target.overrides,
    };
    let item;
    if (sameFood && it.unit == null && !it.overrides && !target.components) {
      // Same food, new amount: rescale the stored snapshot (history-safe).
      const f = spec.quantity / target.amount;
      item = { ref, name: target.name, amount: spec.quantity, unit: target.unit, nutrients: scaleNutrients(target.nutrients, f), foodVersion: target.foodVersion };
    } else {
      if (!db.foods[ref.id] && !db.recipes[ref.id]) return { status: 'needs_info', changed: false, message: 'That food no longer exists.' };
      const r = computeForRef(db, ref, spec, 'correction');
      if (!r.ok) return { status: 'needs_info', changed: false, message: r.error };
      item = r.item;
    }
    changes.push({ target, item });
  }
  for (const { target, item } of changes) {
    const before = clone(target);
    Object.assign(target, { ref: item.ref, name: item.name, amount: item.amount, unit: item.unit, nutrients: item.nutrients, components: item.components, overrides: item.overrides, foodVersion: item.foodVersion, editedAt: ctx.now.toISOString() });
    dropUndefined(target);
    if (!item.components) delete target.components;
    if (!item.overrides) delete target.overrides;
    target.previous = (before.previous || []).concat([stripHistory(before)]).slice(-5);
  }
  const t = totalsFor(db, batch[0].date);
  return { status: 'ok', changed: true, message: `Updated to ${changes.map(c => describeEntry(c.target)).join(', ')}. ${batch[0].date === ctx.today ? 'Today' : batch[0].date}: ${fmtTotals(t)}.`, totals: t };
}

function stripHistory(e) { const c = clone(e); delete c.previous; return c; }

function handleEditEntry(db, op, ctx) {
  const e = db.entries.find(x => x.id === op.entryId);
  if (!e) return { status: 'not_found', changed: false, message: 'Entry not found.' };
  const unit = normalizeUnit(op.unit) || e.unit;
  const before = stripHistory(e);
  if (unit === e.unit) {
    const f = op.quantity / e.amount;
    e.nutrients = scaleNutrients(e.nutrients, f);
    if (e.components) e.components = e.components.map(c => Object.assign({}, c, { amount: c.amount * f, nutrients: scaleNutrients(c.nutrients, f) }));
    e.amount = op.quantity;
  } else {
    const r = computeForRef(db, e.ref, { quantity: op.quantity, unit, overrides: e.overrides }, 'edit');
    if (!r.ok) return { status: 'needs_info', changed: false, message: r.error };
    Object.assign(e, { amount: r.item.amount, unit: r.item.unit, nutrients: r.item.nutrients, components: r.item.components, foodVersion: r.item.foodVersion });
    dropUndefined(e);
  }
  e.editedAt = ctx.now.toISOString();
  e.previous = (e.previous || []).concat([before]).slice(-5);
  return { status: 'ok', changed: true, message: `Updated ${describeEntry(e)}.`, entry: e };
}

function setDeleted(db, id, deleted) {
  const e = db.entries.find(x => x.id === id);
  if (!e) return { status: 'not_found', changed: false, message: 'Entry not found.' };
  if (!!e.deleted === deleted) return { status: 'noop', changed: false, message: deleted ? 'Already deleted.' : 'Already active.' };
  e.deleted = deleted;
  return { status: 'ok', changed: true, message: `${deleted ? 'Deleted' : 'Restored'} ${describeEntry(e)}.` };
}

function handleQuery(db, op, ctx) {
  const date = resolveDate(op.date, ctx);
  const t = totalsFor(db, date);
  const when = date === ctx.today ? 'today' : (date === shiftDate(ctx.today, -1) ? 'yesterday' : `on ${date}`);
  const metric = op.metric || 'all';
  let message;
  if (metric === 'all') message = `${titleCase(when)}: ${fmtTotals(t, true)}.`;
  else {
    const v = t[metric];
    const unit = metric === 'kcal' ? ' kcal' : ' g';
    const name = metric === 'kcal' ? '' : ' ' + metric;
    message = `${fmtNum(v)}${unit}${name} ${when}${t.incomplete.includes(metric) ? ' (some entries have no ' + metric + ' data)' : ''}.`;
    const goal = db.settings.goals && db.settings.goals[metric];
    if (isNum(goal)) message += ` Goal ${fmtNum(goal)}${unit}.`;
  }
  return { status: 'ok', changed: false, message, totals: t, date };
}

function handleList(db, op, ctx) {
  const date = resolveDate(op.date, ctx);
  const es = entriesFor(db, date);
  const when = date === ctx.today ? 'Today' : (date === shiftDate(ctx.today, -1) ? 'Yesterday' : date);
  if (!es.length) return { status: 'ok', changed: false, message: `${when}: nothing logged.`, entries: [] };
  return { status: 'ok', changed: false, message: `${when}: ${es.map(describeEntry).join('; ')}. Total ${fmtTotals(totalsFor(db, date))}.`, entries: es, date };
}

function journal(db, ctx, kind, before, summary) {
  db.journal.push({ id: makeId('j', ctx), at: ctx.now.toISOString(), kind, summary, before });
  if (db.journal.length > JOURNAL_LIMIT) db.journal.splice(0, db.journal.length - JOURNAL_LIMIT);
}

// Snapshot of the parts of the database a change touches.
function snapshot(db, parts) {
  const s = { foods: {}, recipes: {}, defaults: {} };
  for (const id of parts.foods || []) s.foods[id] = db.foods[id] ? clone(db.foods[id]) : null;
  for (const id of parts.recipes || []) s.recipes[id] = db.recipes[id] ? clone(db.recipes[id]) : null;
  for (const c of parts.defaults || []) s.defaults[c] = db.defaults[c] != null ? db.defaults[c] : null;
  return s;
}

function handleRevertChange(db, op, ctx) {
  const j = db.journal.pop();
  if (!j) return { status: 'noop', changed: false, message: 'No database changes to revert.' };
  if (!op.confirmed) {
    db.journal.push(j);
    return { status: 'confirm', changed: false, message: `Revert "${j.summary}"?`, confirmOp: { intent: 'revert_change', confirmed: true } };
  }
  for (const id in j.before.foods) { if (j.before.foods[id]) db.foods[id] = j.before.foods[id]; else delete db.foods[id]; }
  for (const id in j.before.recipes) { if (j.before.recipes[id]) db.recipes[id] = j.before.recipes[id]; else delete db.recipes[id]; }
  for (const c in j.before.defaults) { if (j.before.defaults[c]) db.defaults[c] = j.before.defaults[c]; else delete db.defaults[c]; }
  return { status: 'ok', changed: true, message: `Reverted: ${j.summary}.` };
}

function handleSetDefault(db, op, ctx) {
  let catKey = norm(op.category);
  let members = categoryMembers(db, catKey);
  if (!members.length) {
    const res = resolve(db, op.category);           // "my default protein bar" where category is named differently
    if (res.ok && res.ref.type === 'food' && db.foods[res.ref.id].category) { catKey = norm(db.foods[res.ref.id].category); members = categoryMembers(db, catKey); }
  }
  if (!members.length) return { status: 'needs_info', changed: false, message: `No foods are in a "${op.category}" category yet.` };
  const explicit = op.food.replace(/^id:/, '');
  let id = members.some(f => f.id === explicit) ? explicit : resolveAmong(db, op.food, members.map(f => f.id));
  if (!id) {
    const res = resolve(db, `${op.food} ${op.category}`);
    if (res.ok && res.ref.type === 'food' && members.some(f => f.id === res.ref.id)) id = res.ref.id;
  }
  if (!id) {
    const choices = {};
    for (const f of members) choices[f.name] = { intent: 'set_default', category: op.category, food: 'id:' + f.id, confirmed: true };
    return { status: 'choose', changed: false, message: `Which ${op.category} should be the default?`, choices };
  }
  id = id.replace(/^id:/, '');
  const prev = db.defaults[catKey];
  if (prev === id) return { status: 'noop', changed: false, message: `${db.foods[id].name} is already the default.` };
  if (prev && !op.confirmed) {
    return { status: 'confirm', changed: false, message: `Change default ${op.category} from ${db.foods[prev].name} to ${db.foods[id].name}?`, confirmOp: Object.assign(clone(op), { food: 'id:' + id, confirmed: true }) };
  }
  journal(db, ctx, 'set_default', snapshot(db, { defaults: [catKey] }), `default ${op.category} → ${db.foods[id].name}`);
  db.defaults[catKey] = id;
  return { status: 'ok', changed: true, message: `"${op.category}" now means ${db.foods[id].name}.` };
}

function handleAddAlias(db, op, ctx) {
  const res = resolve(db, op.food);
  if (!res.ok) return clarifyGeneric(db, op, 'food', op.food, res);
  const key = norm(op.alias);
  const target = res.ref.type === 'food' ? db.foods[res.ref.id] : db.recipes[res.ref.id];
  const existing = resolve(db, op.alias);
  const clash = existing.ok && (existing.how === 'name' || existing.how === 'alias') && existing.ref.id !== target.id;
  if (clash && !op.confirmed) {
    return { status: 'confirm', changed: false, message: `"${op.alias}" currently means ${refName(db, existing.ref)}. Point it to ${target.name} instead?`, confirmOp: Object.assign(clone(op), { food: 'id:' + target.id, confirmed: true }) };
  }
  const touched = { foods: [], recipes: [] };
  (res.ref.type === 'food' ? touched.foods : touched.recipes).push(target.id);
  if (clash) (existing.ref.type === 'food' ? touched.foods : touched.recipes).push(existing.ref.id);
  journal(db, ctx, 'add_alias', snapshot(db, touched), `alias "${op.alias}" → ${target.name}`);
  if (clash) {
    const other = existing.ref.type === 'food' ? db.foods[existing.ref.id] : db.recipes[existing.ref.id];
    other.aliases = (other.aliases || []).filter(a => norm(a) !== key);
  }
  target.aliases = (target.aliases || []).filter(a => norm(a) !== key).concat([op.alias]);
  return { status: 'ok', changed: true, message: `"${op.alias}" now means ${target.name}.` };
}

function clarifyGeneric(db, op, field, phrase, res) {
  if (!res.candidates.length) return { status: 'unknown_food', changed: false, message: `I don't know "${phrase}".` };
  const choices = {};
  for (const ref of res.candidates) choices[refName(db, ref)] = Object.assign(clone(op), { [field]: 'id:' + ref.id });
  return { status: 'choose', changed: false, message: `Which "${phrase}" did you mean?`, choices };
}

// "Save this lunch as my usual lunch": the last batch becomes a recipe.
function handleSaveRecipe(db, op, ctx) {
  const batch = lastBatch(db);
  if (!batch) return { status: 'noop', changed: false, message: 'Log the meal first, then save it.' };
  const ingredients = [];
  for (const e of batch) {
    if (e.ref.type === 'food') ingredients.push({ foodId: e.ref.id, amount: e.amount, unit: e.unit });
    else for (const c of e.components) if (c.amount > 0) ingredients.push({ foodId: c.foodId, amount: c.amount, unit: c.unit });
  }
  if (!ingredients.every(i => db.foods[i.foodId])) return { status: 'needs_info', changed: false, message: 'Some foods in that meal no longer exist.' };
  const existing = activeRecipes(db).find(r => norm(r.name) === norm(op.name));
  if (existing && !op.confirmed) {
    return { status: 'confirm', changed: false, message: `Replace your saved "${existing.name}"?`, confirmOp: Object.assign(clone(op), { confirmed: true }) };
  }
  const id = existing ? existing.id : makeId('r', ctx);
  journal(db, ctx, 'save_recipe', snapshot(db, { recipes: [id] }), `saved recipe ${op.name}`);
  db.recipes[id] = { id, name: op.name, aliases: op.aliases || (existing && existing.aliases) || [], servings: 1, ingredients, version: existing ? (existing.version || 1) + 1 : 1, updatedAt: ctx.now.toISOString() };
  return { status: 'ok', changed: true, message: `Saved "${op.name}" (${ingredients.map(i => db.foods[i.foodId].name).join(', ')}).` };
}

// Register a food from a nutrition label (always confirmed first).
function handleRegisterFood(db, op, ctx) {
  const lf = clone(op.food);
  const nutrients = {};
  for (const k of NUTRIENTS) nutrients[k] = isNum(lf.nutrients[k]) ? lf.nutrients[k] : null;
  if (nutrients.kcal == null && isNum(lf.kj)) nutrients.kcal = lf.kj / 4.184;
  const basis = { amount: lf.basis.amount, unit: normalizeUnit(lf.basis.unit) };
  const portions = {};
  for (const p in lf.portions || {}) portions[normalizeUnit(p)] = { amount: lf.portions[p].amount, unit: normalizeUnit(lf.portions[p].unit) };

  let existing = null;
  if (op.replaces) {
    const res = resolve(db, op.replaces);
    if (!res.ok || res.ref.type !== 'food') return clarifyGeneric(db, op, 'replaces', op.replaces, res);
    existing = db.foods[res.ref.id];
  }
  const warnings = labelWarnings(nutrients, basis);
  const category = lf.category || (existing && existing.category) || null;
  if (!op.confirmed) {
    const summary = `${lf.name}: per ${fmtNum(basis.amount)}${unitLabel(basis.unit, basis.amount)} ${fmtNutrients(nutrients)}` +
      (Object.keys(portions).length ? `; ${Object.keys(portions).map(p => `1 ${p} = ${fmtNum(portions[p].amount)}${unitLabel(portions[p].unit, portions[p].amount)}`).join(', ')}` : '') +
      (existing ? `. Replaces ${existing.name}` : '') +
      (op.makeDefault && category ? `. Default for "${category}"` : '') +
      (warnings.length ? `. ⚠️ ${warnings.join(' ')}` : '');
    return { status: 'confirm', changed: false, message: `Save ${summary}?`, confirmOp: Object.assign(clone(op), { confirmed: true }), warnings };
  }
  const id = existing ? existing.id : makeId('f', ctx);
  const catKey = category ? norm(category) : null;
  journal(db, ctx, 'register_food', snapshot(db, { foods: [id], defaults: catKey ? [catKey] : [] }), `${existing ? 'updated' : 'added'} ${lf.name}`);
  db.foods[id] = dropUndefined({
    id, name: lf.name,
    aliases: Array.from(new Set(((existing && existing.aliases) || []).concat(lf.aliases || []))),
    category: category || undefined,
    basis, nutrients,
    portions: Object.keys(portions).length ? portions : (existing && existing.portions) || undefined,
    version: existing ? (existing.version || 1) + 1 : 1,
    updatedAt: ctx.now.toISOString(),
    source: 'label',
  });
  let msg = `${existing ? 'Updated' : 'Saved'} ${lf.name}.`;
  if (op.makeDefault && catKey) { db.defaults[catKey] = id; msg += ` It's now your default ${category}.`; }
  else if (op.makeDefault && !catKey) msg += ' (No category given, so no default was set.)';
  return { status: 'ok', changed: true, message: msg, foodId: id };
}

// Sanity-check label values with the Atwater factors. Catches kJ/kcal mix-ups
// and misread digits; it never changes the values.
function labelWarnings(n, basis) {
  const w = [];
  if ([n.protein, n.carbs, n.fat, n.kcal].every(isNum)) {
    const est = 4 * n.protein + 4 * n.carbs + 9 * n.fat;
    if (est > 20 && Math.abs(est - n.kcal) / est > 0.25) w.push(`Calories (${fmtNum(n.kcal)}) don't match the macros (~${fmtNum(est)}); check the label.`);
  }
  const missing = NUTRIENTS.filter(k => n[k] == null);
  if (missing.length) w.push(`Unknown: ${missing.join(', ')}.`);
  if (METRIC[basis.unit] && METRIC[basis.unit][0] === 'g') {
    const g = basis.amount * METRIC[basis.unit][1];
    const mass = (n.protein || 0) + (n.carbs || 0) + (n.fat || 0);
    if (mass > g * 1.05) w.push('Macros weigh more than the serving; check the serving size.');
  }
  return w;
}

// ---------------------------------------------------------------- queries & formatting

function entriesFor(db, date) { return db.entries.filter(e => e.date === date && !e.deleted); }

function totalsFor(db, date) {
  const t = zeroNutrients();
  const incomplete = new Set();
  const es = entriesFor(db, date);
  for (const e of es) for (const k of NUTRIENTS) {
    if (isNum(e.nutrients[k])) t[k] += e.nutrients[k]; else incomplete.add(k);
  }
  t.incomplete = Array.from(incomplete);
  t.count = es.length;
  return t;
}

function fmtNum(x) {
  if (!isNum(x)) return '?';
  const r = Math.abs(x) >= 100 ? Math.round(x) : Math.round(x * 10) / 10;
  return r.toLocaleString ? r.toLocaleString('en-US') : String(r);
}

function unitLabel(u, amount) {
  if (METRIC[u] || u === 'kcal') return ' ' + u;
  if (u === 'unit') return '';
  return ' ' + u + (amount === 1 ? '' : 's');
}

function describeEntry(e) {
  let q;
  if (e.unit === 'unit' || (e.unit === 'serving' && e.ref.type === 'recipe')) q = e.amount === 1 ? '' : `${fmtNum(e.amount)} × `;
  else q = `${fmtNum(e.amount)}${unitLabel(e.unit, e.amount)} `;
  return `${q}${e.name} (${fmtNum(e.nutrients.kcal)} kcal, ${fmtNum(e.nutrients.protein)} g protein)`;
}

function fmtTotals(t, full) {
  let s = `${fmtNum(t.kcal)} kcal, ${fmtNum(t.protein)} g protein`;
  if (full) s += `, ${fmtNum(t.carbs)} g carbs, ${fmtNum(t.fat)} g fat`;
  if (t.incomplete && t.incomplete.length) s += ` (incomplete: ${t.incomplete.join(', ')})`;
  return s;
}

function fmtNutrients(n) {
  return `${fmtNum(n.kcal)} kcal, ${fmtNum(n.protein)} g protein, ${fmtNum(n.carbs)} g carbs, ${fmtNum(n.fat)} g fat`;
}

// ---------------------------------------------------------------- high-level entry point

// The whole voice workflow in one call. `input`:
//   { text, model?, op?, requestId? }
// - op: an explicit operation (from a clarification choice or confirmation).
// - model: raw output from the Use Model action (string or dictionary).
// - neither: the deterministic local parser is tried first.
// Returns { db, result } like apply(). result.status 'need_model' means the
// local parser could not handle the text and the caller should run the model
// with result.prompt and call handle() again with { text, model }.
function handle(db, input, ctx) {
  ctx = Object.assign({}, ctx || {}, { text: input.text || null, requestId: input.requestId || null });
  if (input.op) return apply(db, input.op, ctx);

  const vocab = vocabulary(db);
  if (input.model != null) {
    const p = parseModelOutput(input.model);
    if (p.ok) {
      const v = validateOp(p.op);
      if (v.ok) return apply(db, p.op, ctx);
    }
    // Model output unusable: fall back to the local parser.
    const local = input.text ? parseCommand(input.text, vocab) : null;
    if (local) return apply(db, local, ctx);
    return { db, result: { status: 'invalid', changed: false, message: "Sorry, I couldn't understand that. Nothing was logged.", errors: p.ok ? validateOp(p.op).errors : [p.error] } };
  }

  const local = parseCommand(input.text || '', vocab);
  if (local && localIsConfident(db, local)) return apply(db, local, ctx);
  return { db, result: { status: 'need_model', changed: false, message: 'Interpreting…', prompt: buildPrompt(db, input.text || '', ctx) } };
}

// Accept a local parse only if every food resolves without fuzzy guessing.
function localIsConfident(db, op) {
  if (op.intent !== 'log' && op.intent !== 'correct') return true;
  for (const it of op.items) {
    if (it.food == null) continue;
    const r = resolve(db, it.food);
    if (!r.ok || r.how === 'fuzzy') return false;
    for (const o of it.overrides || []) {
      const rr = resolve(db, o.food);
      if (!rr.ok || rr.how === 'fuzzy') return false;
    }
  }
  return true;
}

function vocabulary(db) {
  const out = [];
  for (const f of activeFoods(db)) out.push(f.name, ...(f.aliases || []), ...(f.category ? [f.category] : []));
  for (const r of activeRecipes(db)) out.push(r.name, ...(r.aliases || []));
  return Array.from(new Set(out));
}

// ---------------------------------------------------------------- model prompts

function buildPrompt(db, text, ctx) {
  const foods = activeFoods(db).map(f => {
    const extra = [];
    if (f.aliases && f.aliases.length) extra.push('aliases: ' + f.aliases.join(', '));
    if (f.category) extra.push('category: ' + f.category + (db.defaults[norm(f.category)] === f.id ? ' (default)' : ''));
    return `- ${f.name}${extra.length ? ' [' + extra.join('; ') + ']' : ''}`;
  });
  const recipes = activeRecipes(db).map(r => `- ${r.name}${r.aliases && r.aliases.length ? ' [aliases: ' + r.aliases.join(', ') + ']' : ''} (recipe: ${r.ingredients.map(i => db.foods[i.foodId] ? db.foods[i.foodId].name : '?').join(', ')})`);
  return [
    'You convert a spoken food-diary command into ONE JSON object. Output only JSON, no prose.',
    'Never invent foods or nutrition numbers. Copy food names from the KNOWN FOODS list when the user clearly means one; otherwise copy the user\'s words. Fix obvious speech-to-text errors.',
    '',
    'Shapes:',
    '{"intent":"log","items":[{"food":"<name>","quantity":<number|null>,"unit":"<g|ml|kg|oz|kcal|serving|unit|slice|cup|tbsp|tsp|scoop|null>","overrides":[{"food":"<ingredient>","quantity":<number>,"unit":"<unit>"}]}],"meal":"<breakfast|lunch|dinner|snack|null>","date":"<today|yesterday|null>"}',
    '{"intent":"correct","items":[{"food":"<name or null if unchanged>","quantity":<number|null>,"unit":"<unit|null>"}]}   (user is fixing the entry they just made: "actually...")',
    '{"intent":"undo"}   {"intent":"query","metric":"kcal|protein|carbs|fat|all","date":"today|yesterday"}   {"intent":"list","date":"today|yesterday"}',
    '{"intent":"set_default","category":"<category>","food":"<food>"}   {"intent":"add_alias","alias":"<new word>","food":"<known food>"}   {"intent":"save_recipe","name":"<name>"}',
    '{"intent":"unclear","question":"<short question to ask the user>"}',
    '',
    'Rules: numbers as digits ("two" -> 2, "half" -> 0.5). "200 calories of X" -> quantity 200, unit "kcal". No amount -> quantity null. Count with no unit -> unit null.',
    'Overrides are one-time changes to a recipe\'s ingredients ("usual lunch but only 10 grams of cheese" -> overrides [{"food":"cheese","quantity":10,"unit":"g"}]; "without cheese" -> {"food":"cheese","remove":true}; "rye bread instead of white bread" -> {"food":"rye bread","replace":"white bread"}). Separate foods are separate items.',
    '',
    'KNOWN FOODS:',
    foods.length ? foods.join('\n') : '(none)',
    'KNOWN RECIPES:',
    recipes.length ? recipes.join('\n') : '(none)',
    '',
    'Examples:',
    '"two protein bars" -> {"intent":"log","items":[{"food":"protein bar","quantity":2,"unit":null}]}',
    '"oats for breakfast and two energy bars" -> {"intent":"log","items":[{"food":"oats","quantity":null,"unit":null},{"food":"energy bar","quantity":2,"unit":null}],"meal":"breakfast"}',
    '"actually that was three" -> {"intent":"correct","items":[{"food":null,"quantity":3,"unit":null}]}',
    '',
    `Command: "${String(text).replace(/"/g, "'")}"`,
    'JSON:',
  ].join('\n');
}

function buildLabelPrompt(ocrText, instructions, db) {
  const cats = Array.from(new Set(activeFoods(db || emptyDb()).map(f => f.category).filter(Boolean)));
  const names = activeFoods(db || emptyDb()).map(f => f.name);
  return [
    'Read this nutrition label text and the user\'s note. Output ONE JSON object only, no prose.',
    'Shape: {"intent":"register_food","food":{"name":"<short product name>","basis":{"amount":<number>,"unit":"g|ml|serving|unit"},"nutrients":{"kcal":<number|null>,"protein":<number|null>,"carbs":<number|null>,"fat":<number|null>},"kj":<number|null>,"portions":{"serving":{"amount":<number>,"unit":"g|ml"},"unit":{"amount":<number>,"unit":"g|ml"}},"category":"<generic kind, e.g. protein bar>","aliases":["..."]},"makeDefault":<true|false>,"replaces":"<existing food name or null>"}',
    'Rules: copy numbers exactly as printed; use null for anything not printed (never guess). Prefer the per-100 g (or per-100 ml) column as basis; else per serving. "carbs" is total carbohydrate. If energy is only in kJ put it in "kj" and set kcal null.',
    'portions: include "serving" if a serving size in g/ml is printed; include "unit" if the weight of one piece (bar, biscuit, cake) is printed or obvious from "1 bar (45 g)". Omit portions you cannot read.',
    'makeDefault true only if the user asks for it. replaces = an existing food the user says this replaces or updates, else null.',
    'Existing categories: ' + (cats.join(', ') || '(none)'),
    'Existing foods: ' + (names.join(', ') || '(none)'),
    '',
    'User note: "' + String(instructions || '').replace(/"/g, "'") + '"',
    'Label text:',
    String(ocrText || '').slice(0, 4000),
    'JSON:',
  ].join('\n');
}

// Deterministic fallback for label text (OCR) when no model is available.
// Recognizes the common "Energy / Protein / Carbohydrate / Fat" layout and
// prefers the per-100 g column. Returns a label food or null.
function parseLabelText(text) {
  const s = String(text || '').replace(/,(\d)/g, '.$1');
  const lines = s.split(/\n/).map(l => l.trim()).filter(Boolean);
  const per100 = /per\s*100\s*(g|ml)/i.exec(s);
  const servingM = /(?:serving size|per serving|serving)\s*[:(]?\s*(?:\d+\s*\w+\s*)?\(?\s*(\d+(?:\.\d+)?)\s*(g|ml)\)?/i.exec(s);
  const first = (re) => {
    for (const l of lines) { const m = re.exec(l); if (m) return m; }
    return null;
  };
  const num = (re) => { const m = first(re); return m ? parseFloat(m[1]) : null; };
  let kcal = num(/(\d+(?:\.\d+)?)\s*kcal/i);
  if (kcal == null) { const m = first(/^calories\s*(\d+(?:\.\d+)?)/i); if (m) kcal = parseFloat(m[1]); }
  const kj = num(/(\d+(?:\.\d+)?)\s*kj/i);
  const protein = num(/protein\D{0,15}?(\d+(?:\.\d+)?)\s*g/i);
  const carbs = num(/carbohydrate[s]?\D{0,15}?(\d+(?:\.\d+)?)\s*g/i);
  const fat = num(/^(?:total\s+)?fat\D{0,15}?(\d+(?:\.\d+)?)\s*g/i);
  if ([kcal, kj, protein, carbs, fat].every(v => v == null)) return null;
  const basis = per100 ? { amount: 100, unit: per100[1].toLowerCase() } : (servingM ? { amount: 1, unit: 'serving' } : null);
  if (!basis) return null;
  const food = { name: 'New food', basis, nutrients: { kcal, protein, carbs, fat } };
  if (kcal == null && kj != null) food.kj = kj;
  if (servingM) food.portions = { serving: { amount: parseFloat(servingM[1]), unit: servingM[2].toLowerCase() } };
  return food;
}

// ---------------------------------------------------------------- export

function csvCell(v) {
  if (v == null) return '';
  const s = String(v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function exportCSV(db, opts) {
  opts = opts || {};
  const head = ['id', 'date', 'time_utc', 'tz_offset_min', 'meal', 'name', 'amount', 'unit', 'kcal', 'protein_g', 'carbs_g', 'fat_g', 'deleted', 'ref_type', 'ref_id'];
  const rows = [head.join(',')];
  for (const e of db.entries) {
    if (e.deleted && !opts.includeDeleted) continue;
    rows.push([e.id, e.date, e.ts, e.tz, e.meal, e.name, e.amount, e.unit, e.nutrients.kcal, e.nutrients.protein, e.nutrients.carbs, e.nutrients.fat, !!e.deleted, e.ref.type, e.ref.id].map(csvCell).join(','));
  }
  return rows.join('\n') + '\n';
}

// Upgrade/repair a loaded database. Throws on data we refuse to guess about.
function migrate(db) {
  if (!db || typeof db !== 'object') throw new Error('database is not an object');
  const base = emptyDb();
  for (const k in base) if (db[k] === undefined) db[k] = base[k];
  if (db.schemaVersion !== SCHEMA_VERSION) throw new Error(`unsupported schemaVersion ${db.schemaVersion}`);
  return db;
}

const api = {
  SCHEMA_VERSION, NUTRIENTS,
  emptyDb, migrate, validateDb, validateFood, validateOp,
  norm, similarity, parseQuantity, tokens, normalizeUnit, convert, basisMultiple,
  resolve, computeItem, parseCommand, parseModelOutput, parseLabelText,
  apply, handle, buildPrompt, buildLabelPrompt, vocabulary,
  totalsFor, entriesFor, localDate, shiftDate, describeEntry, fmtTotals, fmtNum,
  exportCSV,
};

if (typeof module !== 'undefined') module.exports = api;
