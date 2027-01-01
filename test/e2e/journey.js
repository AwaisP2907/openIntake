// One trip through OpenIntake on a brand-new phone, from adding the shared
// shortcuts to tapping around the screen behind the widget. The same journey
// runs in Node and in the iOS simulator, so it only uses `phone`:
//   run(code, opts)  one Scriptable run -> {output, widget, alerts, opened}
//   text(path)       a file from this repository
//   data(path)       a file from the phone's Scriptable folder, or null
//   offline(bool)    cut the internet
//   page(js)         evaluates an expression in the open screen
//   closePage(), sleep(ms), shot(name), log(line)
async function journey(phone) {   // eslint-disable-line no-unused-vars
  let failed = 0;
  const check = (name, ok, detail) => {
    if (!ok) failed++;
    phone.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : '\n       got: ' + JSON.stringify(detail)}`);
  };
  const has = (name, text, re) => check(name, re.test(String(text)), text);
  const db = () => JSON.parse(phone.data('OpenIntake/db.json'));
  const live = () => db().entries.filter(e => !e.deleted);

  // ---- the shortcuts.
  const code = phone.text('scriptable/shortcut-code.js');
  const runScript = async item => {
    const r = await phone.run(code, { args: { shortcutParameter: item } });
    if (r.alerts.length || r.opened.length) check('a shortcut runs without pop-ups', false, r);
    return r.output;
  };
  // Plays a shortcut from shortcuts/*.json, the files the real ones are built from.
  // `given` stands in for the person and for Apple: said, image, name, tapOK, model.
  let asked = 0;
  const play = async (file, given) => {
    const vars = { 'Shortcut Input': given.image };
    let shown;
    const text = t => t.replace(/\{([^}]+)\}/g, (all, v) => { if (vars[v] == null) throw new Error(`${file}: {${v}} is empty`); return vars[v]; });
    const steps = async list => {
      let last;
      for (const s of list) {
        if (s.do === 'dictate') last = given.said;
        else if (s.do === 'readImage') last = text(s.image);
        else if (s.do === 'ask') last = given.name;
        else if (s.do === 'text') last = text(s.text);
        else if (s.do === 'script') last = await runScript(text(s.item));
        else if (s.do === 'model') { asked++; last = given.model(text(s.prompt)); }
        else if (s.do === 'if') last = await steps(text(s.input).startsWith(s.begins) ? s.then : s.else);
        else if (s.do === 'show') last = shown = text(s.text);
        else if (s.do === 'confirm') { shown = text(s.message); if (!given.tapOK) throw 'cancelled'; }
        else if (s.do !== 'sound') throw new Error('unknown step ' + s.do);
        if (s.as) vars[s.as] = last;
      }
      return last;
    };
    try { await steps(JSON.parse(phone.text(`shortcuts/${file}.json`)).steps); } catch (e) { if (e !== 'cancelled') throw e; }
    return shown;
  };
  const food = (said, model) => play('food', { said, model });
  const scanLabel = (name, image, model, tapOK) => play('scan-label', { name, image, model, tapOK });
  const noModel = () => { throw new Error('this should not need the model'); };

  // ---- 1. First run on a new phone: installs itself, then logs.
  has('first run installs and logs', await food('two eggs', noModel), /^✓ 2 large Eggs.*143 kcal/);
  for (const f of ['openintake-core', 'openintake-starter', 'openintake-app', 'OpenIntake']) {
    check(`installed ${f}`, phone.data(f + '.js') != null, null);
  }
  phone.offline(true);   // everything after the first run must work without internet

  // ---- 2. Voice logging.
  has('loose wording goes through the model', await food('had like one banana or so this morning i think', prompt => {
    has('the prompt includes what was said', prompt, /one banana or so/);
    return 'Sure! ```json\n{"intent":"log","items":[{"food":"banana","quantity":1,"unit":"unit"}]}\n```';
  }), /^✓ 1 medium Banana.*105 kcal/);
  check('the model was asked', asked === 1, asked);
  const n = live().length;
  has('a useless model reply is explained', await food('had like a bunch of whatever was in the fridge i think', () => 'I cannot help with that.'), /\S/);
  check('the model was asked again, and nothing was logged', asked === 2 && live().length === n, { asked, live: live() });
  has('"which one?" is asked', await food('200 g chicken breast', noModel), /•[\s\S]*Press Food again/);
  has('and answered by saying it', await food('cooked', noModel), /^✓.*330 kcal/);
  has('undo', await food('undo', noModel), /Removed/);
  has('goal by voice', await food('set my calorie goal to 2200', noModel), /2,?200/);
  has('total', await food('how many calories today', noModel), /^Today: 248 kcal.*2,200/);

  // ---- 3. Scan Label.
  const label = 'Nutrition Facts\nServing size 1 bar (60g)\nCalories 190\nTotal Fat 8g\nTotal Carbohydrate 22g\nProtein 20g';
  const reply = () => JSON.stringify({ intent: 'register_food', food: { name: 'Quest Cookie Bar', basis: { amount: 1, unit: 'unit' }, nutrients: { kcal: 190, protein: 20, carbs: 22, fat: 8 }, category: 'protein bar' } });
  has('label: shows the numbers first', await scanLabel('Quest Cookie Bar', label, reply, false), /^Save Quest Cookie Bar\?[\s\S]*190/);
  check('label: nothing saved before OK', !Object.values(db().foods).some(f => /Quest/.test(f.name)), null);
  await scanLabel('Quest Cookie Bar', label, reply, true);
  check('label: saved after OK', Object.values(db().foods).some(f => /Quest/.test(f.name)), null);
  has('label: then logged by voice', await food('a quest cookie bar', noModel), /^✓.*Quest Cookie Bar.*190 kcal/);

  // ---- 4. Widget.
  const main = phone.data('OpenIntake.js');
  const widget = async (family, param) => (await phone.run(main, { config: { runsInWidget: true, widgetFamily: family }, args: { widgetParameter: param || null } })).widget;
  const ring = await widget('accessoryCircular');
  check('widget: ring shows today', ring.items[0].image && ring.items[0].image.texts[0] === '438', ring);
  has('widget: rectangle', JSON.stringify(await widget('accessoryRectangular')), /438 \/ 2,200 kcal/);
  check('widget: blank is empty', (await widget('accessoryCircular', 'blank')).items.length === 0, null);

  // ---- 5. Tap the widget: the OpenIntake screen.
  const until = async (name, js, re) => {
    let v;
    for (let i = 0; i < 60; i++) {
      try { v = await phone.page(js); } catch (e) { v = 'error: ' + e.message; }
      if (re.test(String(v))) return check(name, true);
      await phone.sleep(100);
    }
    check(name, false, v);
  };
  const click = sel => phone.page(`(document.querySelector(${JSON.stringify(sel)}) || {click(){ throw new Error('no ' + ${JSON.stringify(sel)}) }}).click(), 1`);
  const view = "document.getElementById('view').innerText";
  const toast = "(document.querySelector('.toast.on') || {}).innerText";
  const app = phone.run(main, { config: { runsInApp: true } });
  await until('screen: today is drawn, not blank', view, /Today[\s\S]*438[\s\S]*of 2,200 kcal[\s\S]*Quest Cookie Bar/);
  await until('screen: the ring has a size', "document.querySelector('.ring').getBoundingClientRect().width", /^188$/);
  await until('screen: nothing is cut off sideways', 'document.documentElement.scrollWidth <= innerWidth', /true/);
  await until('screen: tab bar sits at the bottom', "Math.abs(document.getElementById('tabs').getBoundingClientRect().bottom - innerHeight) < 2", /true/);
  await phone.shot('today');
  const type = text => phone.page(`(document.getElementById('cmd').value = ${JSON.stringify(text)}, document.getElementById('cmdform').requestSubmit(), 1)`);
  await type('a banana');
  await until('screen: typing logs', toast, /^1 medium Banana · 105 kcal/);
  check('screen: and it is saved', live().length === 4, live().length);
  await click('.toast [data-act=undo]');
  await until('screen: undo', toast, /^Removed 1 medium Banana/);
  const egg = live().find(e => /Egg/.test(e.name));
  await click(`[data-entry="${egg.id}"]`);
  await until('screen: tapping an entry opens it', "(document.querySelector('.sheet.on #amt') || {}).value", /^2$/);
  await phone.sleep(400);
  await phone.shot('entry');
  await click('[data-step="1"]');
  await click('[data-act=edit]');
  await until('screen: changed the amount', view, /\b510\b/);
  check('screen: and it is saved', live().find(e => e.id === egg.id).amount === 3, null);
  for (const [tab, re] of [['history', /days logged/], ['foods', /Quest Cookie Bar/], ['settings', /goal/i]]) {
    await click(`[data-tab=${tab}]`);
    await until(`screen: ${tab} tab`, view, re);
    await phone.sleep(300);
    await phone.shot(tab);
  }
  await phone.closePage();
  const r = await app;
  check('screen: closes cleanly', !r.alerts.length, r.alerts);
  const errors = String(phone.data('OpenIntake/debug-log.txt')).split('\n').filter(l => /"error"/.test(l));
  check('no errors in the debug log', !errors.length, errors);

  phone.log(failed ? `${failed} FAILED` : 'ALL PASSED');
  return failed;
}
