'use strict';
// node tools/build-shortcuts.js [folder]
// Builds the Food and Scan Label shortcuts from shortcuts/*.json into unsigned
// .shortcut files (XML property lists). An iPhone only opens signed ones.
//
// The one step that can't be known from public documentation is Scriptable's
// Run Script: its identifier and fields come from shortcuts/run-script.json,
// copied from a shortcut made on an iPhone, with "$ITEM" (the input text) and
// "$CODE" (the JavaScript) marking the two values we fill in.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const A = 'is.workflow.actions.';
const SPECS = ['food', 'scan-label'];
const spec = name => JSON.parse(fs.readFileSync(path.join(ROOT, 'shortcuts', name + '.json'), 'utf8'));

// The same spec always gives the same ids, so rebuilt files don't change for nothing.
const uuid = seed => crypto.createHash('sha256').update(seed).digest('hex').toUpperCase()
  .replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, '$1-$2-4$3-8$4-$5');

function compile(s, runScript) {
  const actions = [], known = {};
  const ref = name => {
    if (name === 'Shortcut Input') return { Type: 'ExtensionInput' };
    if (!known[name]) throw new Error(`${s.name}: "${name}" is used before any step makes it`);
    return { Type: 'ActionOutput', OutputUUID: known[name], OutputName: name };
  };
  const variable = t => ({ Value: ref(t.slice(1, -1)), WFSerializationType: 'WFTextTokenAttachment' });
  const text = t => {
    const attachmentsByRange = {};
    let string = '';
    for (const part of t.split(/(\{[^}]+\})/)) {
      if (!/^\{/.test(part)) { string += part; continue; }
      attachmentsByRange[`{${string.length}, 1}`] = ref(part.slice(1, -1));
      string += '\ufffc';
    }
    return Object.keys(attachmentsByRange).length ? { Value: { string, attachmentsByRange }, WFSerializationType: 'WFTextTokenString' } : t;
  };
  const add = (id, params, step) => {
    const p = Object.assign({}, params);
    if (step && step.as) known[step.as] = p.UUID = uuid(`${s.name}/${actions.length}`);
    actions.push({ WFWorkflowActionIdentifier: id, WFWorkflowActionParameters: p });
  };
  const fill = (v, item, code) => v === '$ITEM' ? item : v === '$CODE' ? code
    : Array.isArray(v) ? v.map(x => fill(x, item, code))
      : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x, item, code)])) : v;
  const code = fs.readFileSync(path.join(ROOT, 'scriptable', 'shortcut-code.js'), 'utf8');
  const verbs = {
    dictate: x => add(A + 'dictatetext', { WFDictateTextStopListening: 'After Pause' }, x),
    readImage: x => add(A + 'extracttextfromimage', { WFImage: variable(x.image) }, x),
    ask: x => add(A + 'ask', { WFAskActionPrompt: text(x.prompt), WFInputType: 'Text' }, x),
    text: x => add(A + 'gettext', { WFTextActionText: text(x.text) }, x),
    model: x => add(A + 'askllm', { WFLLMPrompt: text(x.prompt), WFLLMModel: 'Apple Intelligence on Device', WFGenerativeResultType: 'Text', FollowUp: false }, x),
    script: x => add(runScript.identifier, fill(runScript.parameters, text(x.item), code), x),
    confirm: x => add(A + 'alert', { WFAlertActionTitle: '', WFAlertActionMessage: text(x.message), WFAlertActionCancelButtonShown: true }, x),
    sound: x => add(A + 'playsound', {}, x),
    show: x => add(A + 'showresult', { Text: text(x.text) }, x),
    if: x => {
      const GroupingIdentifier = uuid(`${s.name}/group/${actions.length}`);
      add(A + 'conditional', { GroupingIdentifier, WFControlFlowMode: 0, WFCondition: 8, WFConditionalActionString: x.begins, WFInput: { Type: 'Variable', Variable: variable(x.input) } });
      x.then.forEach(run);
      add(A + 'conditional', { GroupingIdentifier, WFControlFlowMode: 1 });
      x.else.forEach(run);
      add(A + 'conditional', { GroupingIdentifier, WFControlFlowMode: 2 }, x);
    },
  };
  const run = x => { if (!verbs[x.do]) throw new Error(`${s.name}: unknown step "${x.do}"`); verbs[x.do](x); };
  s.steps.forEach(run);
  const out = {
    WFWorkflowActions: actions,
    WFWorkflowClientVersion: '2605.0.5',
    WFWorkflowHasOutputFallback: false,
    WFWorkflowHasShortcutInputVariables: JSON.stringify(s.steps).includes('{Shortcut Input}'),
    WFWorkflowIcon: { WFWorkflowIconGlyphNumber: s.glyph, WFWorkflowIconStartColor: s.color },
    WFWorkflowImportQuestions: [],
    WFWorkflowInputContentItemClasses: s.shareSheet ? [s.shareSheet] : [],
    WFWorkflowMinimumClientVersion: 900,
    WFWorkflowMinimumClientVersionString: '900',
    WFWorkflowOutputContentItemClasses: [],
    WFWorkflowTypes: s.shareSheet ? ['ActionExtension'] : [],
  };
  if (s.askFor) out.WFWorkflowNoInputBehavior = { Name: 'WFWorkflowNoInputBehaviorAskForInput', Parameters: { ItemClass: s.askFor } };
  return out;
}

const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function plist(v) {
  if (typeof v === 'string') return `<string>${esc(v)}</string>`;
  if (typeof v === 'number') return Number.isInteger(v) ? `<integer>${v}</integer>` : `<real>${v}</real>`;
  if (typeof v === 'boolean') return v ? '<true/>' : '<false/>';
  if (Array.isArray(v)) return `<array>${v.map(plist).join('')}</array>`;
  return `<dict>${Object.entries(v).map(([k, x]) => `<key>${esc(k)}</key>${plist(x)}`).join('\n')}</dict>`;
}
const xml = v => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">${plist(v)}</plist>
`;

module.exports = { SPECS, spec, compile, xml };

if (require.main === module) {
  const from = path.join(ROOT, 'shortcuts', 'run-script.json');
  if (!fs.existsSync(from)) {
    console.error('shortcuts/run-script.json is missing: copy the Run Script step from a shortcut made on an iPhone (see the top of this file).');
    process.exit(1);
  }
  const out = process.argv[2] || path.join(ROOT, 'build', 'shortcuts');
  fs.mkdirSync(out, { recursive: true });
  for (const n of SPECS) {
    const s = spec(n), file = path.join(out, s.name + '.shortcut');
    fs.writeFileSync(file, xml(compile(s, JSON.parse(fs.readFileSync(from, 'utf8')))));
    console.log(file);
  }
}
