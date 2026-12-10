#!/usr/bin/env node
'use strict';
// Builds src/openintake-starter.js from official, free nutrient databases.
//
//   node tools/build-starter.js --usda <dir> [--cnf <dir>]
//
// --usda  extracted "FoodData_Central_sr_legacy_food_csv_2018-04" folder
//         (https://fdc.nal.usda.gov/download-datasets, public domain / CC0)
// --cnf   extracted Canadian Nutrient File 2015 CSV folder
//         (Health Canada, Open Government Licence – Canada)
//
// Every nutrient and portion weight comes from those files. A food the CNF
// does not match is taken from USDA and labelled as such.
const fs = require('fs');
const path = require('path');
const { FOODS, DEFAULTS } = require('./starter-spec.js');

const args = process.argv.slice(2);
const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const USDA_DIR = opt('--usda');
const CNF_DIR = opt('--cnf');
const OUT = opt('--out') || path.join(__dirname, '..', 'src', 'openintake-starter.js');
if (!USDA_DIR) { console.error('usage: build-starter.js --usda <dir> [--cnf <dir>]'); process.exit(2); }

const US_CUP_ML = 236.5882365;
const SIZE = /^(?!(?:slices?|cups?|tbsp|tsp|pieces?)\b)(?:[a-z]+,?\s+)?(extra large|small|medium|large|jumbo)\b/i;   // "large", "Potato medium", "ear, small" (not "slice, large")
const LIQUIDS = new Set(['milk_whole', 'milk_2', 'milk_1', 'milk_skim', 'heavy_cream', 'half_and_half', 'olive_oil', 'canola_oil', 'coconut_oil', 'vegetable_oil']);

// ---------------------------------------------------------------- CSV

function parseCSV(text) {
  const rows = []; let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = ''; if (row.length > 1 || row[0] !== '') rows.push(row); row = [];
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const head = rows.shift().map(h => h.trim().replace(/^﻿/, ''));
  return rows.map(r => { const o = {}; head.forEach((h, i) => { o[h] = r[i]; }); return o; });
}

function readCSV(dir, name, encoding) {
  const file = fs.readdirSync(dir).find(f => f.toLowerCase() === name.toLowerCase());
  if (!file) throw new Error(`${name} not found in ${dir}`);
  return parseCSV(fs.readFileSync(path.join(dir, file), encoding || 'utf8'));
}

const num = v => (v === '' || v == null || isNaN(+v)) ? null : +v;

// ---------------------------------------------------------------- USDA

function loadUSDA(dir) {
  const foods = readCSV(dir, 'food.csv');
  const byDesc = new Map(foods.map(f => [f.description, f.fdc_id]));
  const wanted = new Set();
  const missing = [];
  for (const s of FOODS) { const id = byDesc.get(s.usda); if (id) wanted.add(id); else missing.push(`${s.key}: "${s.usda}"`); }
  if (missing.length) throw new Error('USDA descriptions not found:\n  ' + missing.join('\n  '));
  const NUT = { 1008: 'kcal', 1003: 'protein', 1005: 'carbs', 1004: 'fat' };
  const nutrients = {};
  for (const r of readCSV(dir, 'food_nutrient.csv')) {
    if (!wanted.has(r.fdc_id) || !NUT[r.nutrient_id]) continue;
    (nutrients[r.fdc_id] = nutrients[r.fdc_id] || {})[NUT[r.nutrient_id]] = num(r.amount);
  }
  const portions = {};
  for (const r of readCSV(dir, 'food_portion.csv')) {
    if (!wanted.has(r.fdc_id)) continue;
    const amount = num(r.amount) || 1, g = num(r.gram_weight);
    const label = (r.modifier || r.portion_description || '').trim();
    if (!g || !label) continue;
    (portions[r.fdc_id] = portions[r.fdc_id] || []).push({ label, grams: g / amount, seq: +r.seq_num });
  }
  for (const id in portions) portions[id].sort((a, b) => a.seq - b.seq);
  return spec => {
    const id = byDesc.get(spec.usda);
    return {
      source: { db: 'USDA FoodData Central (SR Legacy)', id: 'fdc:' + id, description: spec.usda },
      nutrients: nutrients[id] || {},
      portions: portions[id] || [],
    };
  };
}

// ---------------------------------------------------------------- CNF (Canada)

function loadCNF(dir) {
  const enc = 'latin1';
  const names = readCSV(dir, 'FOOD NAME.csv', enc);
  const nutNames = readCSV(dir, 'NUTRIENT NAME.csv', enc);
  const want = {
    kcal: n => /^ENERGY \(KILOCALORIES\)$/i.test(n.NutrientName) || n.NutrientCode === '208',
    protein: n => /^PROTEIN$/i.test(n.NutrientName) || n.NutrientCode === '203',
    fat: n => /^FAT \(TOTAL LIPIDS\)$/i.test(n.NutrientName) || n.NutrientCode === '204',
    carbs: n => /^CARBOHYDRATE, TOTAL \(BY DIFFERENCE\)$/i.test(n.NutrientName) || n.NutrientCode === '205',
  };
  const nutId = {};
  for (const k in want) { const hit = nutNames.find(want[k]); if (!hit) throw new Error('CNF nutrient not found: ' + k); nutId[hit.NutrientID] = k; }
  const amounts = {};
  for (const r of readCSV(dir, 'NUTRIENT AMOUNT.csv', enc)) {
    if (!nutId[r.NutrientID]) continue;
    (amounts[r.FoodID] = amounts[r.FoodID] || {})[nutId[r.NutrientID]] = num(r.NutrientValue);
  }
  const measures = new Map(readCSV(dir, 'MEASURE NAME.csv', enc).map(m => [m.MeasureID, m.MeasureDescription]));
  const conv = {};
  for (const r of readCSV(dir, 'CONVERSION FACTOR.csv', enc)) {
    const label = measures.get(r.MeasureID), f = num(r.ConversionFactorValue);
    if (!label || !f) continue;
    // CNF conversion factors multiply the per-100 g values: grams = 100 * factor
    (conv[r.FoodID] = conv[r.FoodID] || []).push({ label: label.trim(), grams: 100 * f, seq: 0 });
  }
  return spec => {
    if (!spec.cnf) return null;
    const re = new RegExp(spec.cnf, 'i');
    const hits = names.filter(n => re.test(n.FoodDescription));
    if (hits.length !== 1) return { error: `${hits.length} CNF matches for ${spec.key} (/${spec.cnf}/)${hits.length ? ': ' + hits.slice(0, 3).map(h => h.FoodDescription).join(' | ') : ''}` };
    const f = hits[0];
    return {
      source: { db: 'Canadian Nutrient File 2015', id: 'cnf:' + f.FoodID, description: f.FoodDescription },
      nutrients: amounts[f.FoodID] || {},
      portions: conv[f.FoodID] || [],
    };
  };
}

// ---------------------------------------------------------------- assemble

function round(x) { return Math.round(x * 1000) / 1000; }

function buildFood(spec, rec, warn) {
  const nutrients = {};
  for (const k of ['kcal', 'protein', 'carbs', 'fat']) nutrients[k] = rec.nutrients[k] == null ? null : rec.nutrients[k];
  const portions = {};
  const take = (key, p) => { if (!portions[key] && p) portions[key] = { amount: round(p.grams), unit: 'g' }; };
  for (const key in spec.portions || {}) {
    const re = new RegExp(spec.portions[key], 'i');
    const p = rec.portions.find(x => re.test(x.label));
    if (!p) warn(`${spec.key}: no portion /${spec.portions[key]}/ (have: ${rec.portions.map(x => x.label).join(' | ')})`);
    take(key, p);
  }
  if (spec.unit) {
    const re = new RegExp(spec.unit, 'i');
    const p = rec.portions.find(x => re.test(x.label));
    if (!p) warn(`${spec.key}: no unit portion /${spec.unit}/ (have: ${rec.portions.map(x => x.label).join(' | ')})`);
    take('unit', p);
  }
  for (const p of rec.portions) {
    const m = p.label.match(SIZE);
    if (m) take(m[1].toLowerCase(), p);
    else if (/^slices?\b/i.test(p.label)) take('slice', p);
    else if (/^cups?\b/i.test(p.label)) take('cup', p);
    else if (/^tbsp\b|^tablespoon/i.test(p.label)) take('tbsp', p);
    else if (/^tsp\b|^teaspoon/i.test(p.label)) take('tsp', p);
    else if (/^NLEA serving/i.test(p.label)) take('serving', p);
  }
  if (LIQUIDS.has(spec.key)) {
    const cup = rec.portions.find(x => /^cups?\b/i.test(x.label)) || rec.portions.find(x => /250\s*ml|^1 cup/i.test(x.label));
    const fl = rec.portions.find(x => /^fl oz/i.test(x.label));
    if (cup) portions.ml = { amount: round(cup.grams / (/250\s*ml/i.test(cup.label) ? 250 : US_CUP_ML)), unit: 'g' };
    else if (fl) portions.ml = { amount: round(fl.grams / 29.5735295625), unit: 'g' };
    else warn(`${spec.key}: liquid without a volume portion; ml logging unavailable`);
  }
  if (spec.defaultUnit && !portions[spec.defaultUnit]) warn(`${spec.key}: defaultUnit "${spec.defaultUnit}" has no portion`);
  if (nutrients.kcal == null) warn(`${spec.key}: no energy value`);
  const food = {
    key: spec.key, name: spec.name, category: spec.category, state: spec.state,
    aliases: spec.aliases || [],
    basis: { amount: 100, unit: 'g' },
    nutrients, portions,
    source: rec.source,
  };
  if (spec.defaultUnit && portions[spec.defaultUnit]) food.defaultUnit = spec.defaultUnit;
  return food;
}

function buildPack(id, name, attribution, lookups, warn) {
  const foods = [];
  for (const spec of FOODS) {
    let rec = null;
    for (const lk of lookups) {
      const r = lk(spec);
      if (r && r.error) { warn(r.error + ' — using USDA'); continue; }
      if (r) { rec = r; break; }
    }
    foods.push(buildFood(spec, rec, warn));
  }
  return { id, name, attribution, foods, defaults: DEFAULTS };
}

const USDA_ATTR = {
  name: 'USDA FoodData Central, SR Legacy (April 2018)',
  citation: 'U.S. Department of Agriculture, Agricultural Research Service. FoodData Central: SR Legacy, 2018. fdc.nal.usda.gov',
  license: 'Public domain (CC0 1.0)',
  url: 'https://fdc.nal.usda.gov/',
};
const CNF_ATTR = {
  name: 'Canadian Nutrient File 2015 (Health Canada)',
  citation: 'Health Canada. Canadian Nutrient File, 2015 version. food-nutrition.canada.ca/cnf-fce',
  license: 'Open Government Licence – Canada',
  url: 'https://food-nutrition.canada.ca/cnf-fce/',
};

const warnings = [];
const usda = loadUSDA(USDA_DIR);
const packs = { US: buildPack('US', 'United States (USDA)', [USDA_ATTR], [usda], w => warnings.push('US ' + w)) };
if (CNF_DIR) {
  const cnf = loadCNF(CNF_DIR);
  packs.CA = buildPack('CA', 'Canada (Canadian Nutrient File)', [CNF_ATTR, USDA_ATTR], [cnf, usda], w => warnings.push('CA ' + w));
}

const header = `// GENERATED by tools/build-starter.js from official nutrient databases. Do not edit by hand.
// Sources: ${Object.values(packs).map(p => p.attribution.map(a => a.name + ' — ' + a.license).join('; ')).join(' | ')}
'use strict';
`;
fs.writeFileSync(OUT, header + 'const STARTER = ' + JSON.stringify({ version: 1, packs }, null, 1) + ';\nif (typeof module !== \'undefined\') module.exports = STARTER;\n');
console.log(`Wrote ${OUT}: ${Object.keys(packs).map(k => `${k} ${packs[k].foods.length} foods`).join(', ')}`);
if (warnings.length) { console.log('Warnings:'); warnings.forEach(w => console.log('  ' + w)); }
