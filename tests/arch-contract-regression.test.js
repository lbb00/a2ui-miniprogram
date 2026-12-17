const assert = require('assert');
const path = require('path');
const { JSDOM } = require('jsdom');

const dom = new JSDOM('<!DOCTYPE html><html><head></head><body></body></html>', {
  url: 'https://miniprogram.simulate.local',
  referrer: 'https://miniprogram.simulate.local',
  contentType: 'text/html',
});
global.window = dom.window;
global.document = dom.window.document;
global.Element = dom.window.Element;
global.HTMLElement = dom.window.HTMLElement;
global.Node = dom.window.Node;
global.navigator = dom.window.navigator;
global.Event = dom.window.Event;
global.CustomEvent = dom.window.CustomEvent;

const simulate = require('miniprogram-simulate');
const { A2UIEngine, ErrorCodes } = require('../miniprogram/index');
const { registerFoundationCatalog } = require('../miniprogram/catalogs/foundation');

const SURFACE_PATH = path.resolve(__dirname, '../miniprogram/components/a2ui-surface/a2ui-surface');
const FOUNDATION_PATH = path.resolve(__dirname, '../miniprogram/components/a2ui-foundation-node/a2ui-foundation-node');

const ROOT_MP_PATH = path.resolve(__dirname, '../miniprogram');

function renderAttached(compId, props) {
  const comp = simulate.render(compId, props);
  const parent = document.createElement('div');
  comp.attach(parent);
  return comp;
}

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    passed++;
    console.log(`✓ ${name}`);
  } catch (err) {
    failed++;
    console.error(`✗ ${name}\n  -> ${err.message}`);
  }
}

// 1. State mutation functions (setValue/toggleValue/adjustValue) must NOT execute during render evaluation
check('1. State mutations (setValue/toggleValue/adjustValue) are blocked during render even after Foundation registration', () => {
  const engine = new A2UIEngine();
  registerFoundationCatalog(engine);
  let notifyCount = 0;
  engine.subscribe(() => { notifyCount++; });

  engine.process({
    createSurface: {
      surfaceId: 's_render_guard',
      dataModel: { count: 1, text: '${setValue(path: "/count", value: 99)}' },
      components: [
        { id: 'root', component: 'Text', text: '${setValue(path: "/count", value: 99)}' },
      ],
    },
  });

  const beforeNotifies = notifyCount;
  engine.getRenderTree('s_render_guard');
  assert.strictEqual(engine.surfaces.get('s_render_guard').dataModel.count, 1, 'Render evaluation must not mutate /count');
  assert.strictEqual(notifyCount, beforeNotifies, 'Render evaluation must not re-trigger notify()');

  // Agent RPC callRendererFunction must also NOT bypass user activation
  const rpcResp = engine.callRendererFunction({
    surfaceId: 's_render_guard',
    functionCallId: 'fc_mut',
    callFunction: { '@call': 'setValue', args: { path: '/count', value: 77 } },
  });
  assert.strictEqual(engine.surfaces.get('s_render_guard').dataModel.count, 1, 'Agent RPC must not mutate state via setValue');
  assert.ok(rpcResp && rpcResp.rendererFunctionResponse && rpcResp.rendererFunctionResponse.error, 'Agent RPC setValue should return error');
});

// 2. Catalog-scoped function resolution: Catalog B must not override Catalog A when @catalogId is specified
check('2. Catalog-scoped function resolution respects @catalogId / catalogId', () => {
  const engine = new A2UIEngine();
  engine.addCatalog('cat_A', {
    protocolVersion: '1.0',
    functions: ['price'],
    functionHandlers: { price: () => 'A-100' },
  });
  engine.addCatalog('cat_B', {
    protocolVersion: '1.0',
    functions: ['price'],
    functionHandlers: { price: () => 'B-200' },
  });

  engine.process({
    createSurface: {
      surfaceId: 's_cat_scope',
      catalogId: 'cat_A',
      protocolVersion: '1.0',
      components: [
        { id: 'root', component: 'Column', children: ['t_a', 't_b'] },
        { id: 't_a', component: 'Text', '@catalogId': 'cat_A', text: { '@call': 'price' } },
        { id: 't_b', component: 'Text', '@catalogId': 'cat_B', text: { '@call': 'price' } },
      ],
    },
  });

  const tree = engine.getRenderTree('s_cat_scope');
  assert.strictEqual(tree.children[0].text, 'A-100');
  assert.strictEqual(tree.children[1].text, 'B-200');
});

// 3. strictCatalog atomic component validation: rejected update must not overwrite existing component
check('3. strictCatalog rejected component update preserves existing component atomically', () => {
  const engine = new A2UIEngine({ strictCatalog: true });
  engine.addCatalog('cat_v1', { protocolVersion: '1.0', components: ['Text'] });
  engine.addCatalog('cat_v09', { protocolVersion: '0.9', components: ['Text'] });

  const errors = [];
  engine.onError((e) => errors.push(e));

  engine.process({
    createSurface: {
      surfaceId: 's_atomic',
      catalogId: 'cat_v1',
      protocolVersion: '1.0',
      components: [{ id: 'root', component: 'Text', text: 'Original' }],
    },
  });

  engine.process({
    updateComponents: {
      surfaceId: 's_atomic',
      components: [{ id: 'root', component: 'Text', '@catalogId': 'cat_v09', text: 'Corrupted' }],
    },
  });

  assert.ok(errors.length > 0, 'Incompatible catalog update should emit error');
  assert.strictEqual(engine.getRenderTree('s_atomic').text, 'Original', 'Failed update must preserve old component');
});

// 4. areComponentsValid shares engine validation context (works with Foundation functions in @checks)
check('4. areComponentsValid shares engine extension function context with @checks', () => {
  const engine = new A2UIEngine();
  registerFoundationCatalog(engine);

  engine.process({
    createSurface: {
      surfaceId: 's_valid_ctx',
      dataModel: { n: 5 },
      components: [
        { id: 'root', component: 'Column', children: ['fld', 'btn'] },
        {
          id: 'fld',
          component: 'TextField',
          label: 'Num',
          value: { '@path': '/n' },
          '@checks': [{ condition: { '@call': 'equals', args: { a: { '@path': '/n' }, b: 5 } }, message: 'Must equal 5' }],
        },
        {
          id: 'btn',
          component: 'Button',
          text: 'Submit',
          '@checks': [{ condition: { '@call': 'areComponentsValid', args: { componentIds: ['fld'] } }, message: 'Fix fields' }],
        },
      ],
    },
  });

  const tree = engine.getRenderTree('s_valid_ctx');
  assert.strictEqual(tree.children[0].validationError, undefined);
  assert.ok(!tree.children[1].disabled, 'Button using areComponentsValid should be enabled when fld equals(5,5) passes');
});

// 5. Single-pass function argument evaluation (literal data "${/other}" must not double-evaluate)
check('5. Function arguments evaluate once: literal "${/other}" in dataModel is not re-evaluated by Foundation functions', () => {
  const engine = new A2UIEngine();
  registerFoundationCatalog(engine);

  engine.process({
    createSurface: {
      surfaceId: 's_once',
      dataModel: { rawText: '${/other}', other: 'SECRET' },
      components: [
        { id: 'root', component: 'Text', text: { '@call': 'equals', args: { a: { '@path': '/rawText' }, b: { '@path': '/other' } } } },
      ],
    },
  });

  assert.strictEqual(engine.getRenderTree('s_once').text, 'false');
});

// 6. @accessibility binding must not mutate dataModel object in place
check('6. @accessibility bound to dataModel object does not mutate source dataModel in place', () => {
  const engine = new A2UIEngine();
  const a11yObj = { label: 42, description: false };
  engine.process({
    createSurface: {
      surfaceId: 's_a11y_imm',
      dataModel: { a11y: a11yObj },
      components: [
        { id: 'root', component: 'Text', text: 'Hi', '@accessibility': { '@path': '/a11y' } },
      ],
    },
  });

  const tree = engine.getRenderTree('s_a11y_imm');
  assert.strictEqual(tree.accessibility.label, '42');
  assert.strictEqual(a11yObj.label, 42, 'Original dataModel object label must stay number 42');
  assert.strictEqual(a11yObj.description, false, 'Original dataModel object description must stay boolean false');
});

// 7. dispatchAction & Foundation IconButton executeAction unification
check('7. dispatchAction and executeAction handle Action.functionCall uniformly', () => {
  const engine = new A2UIEngine();
  const outbound = [];
  engine.onOutboundMessage((m) => outbound.push(m));
  engine.process({
    createSurface: {
      surfaceId: 's_act_uni',
      dataModel: { done: false },
      components: [
        { id: 'root', component: 'Button', text: 'Done', action: { functionCall: { '@call': 'setValue', args: { path: '/done', value: true } } } },
      ],
    },
  });

  const res = engine.dispatchAction('s_act_uni', 'root');
  assert.strictEqual(engine.surfaces.get('s_act_uni').dataModel.done, true);
  assert.strictEqual(outbound.length, 0, 'Local Action.functionCall should not emit outbound click event');
  assert.strictEqual(res.type, 'functionCall');
});

// 8 & 9. a2ui-surface unified engine wiring: internalEngine updates view on setValue & single outbound/a2uiEvent emission
async function check8And9() {
  const surfaceId = simulate.load(SURFACE_PATH, { rootPath: ROOT_MP_PATH });

  // 8a. Internal engine (messages-driven): setValue updates DOM/localRenderTree + single outbound/a2uiEvent on event button
  const compInternal = renderAttached(surfaceId, {
    surfaceId: 's_internal',
    messages: [
      {
        version: '1.0',
        createSurface: {
          surfaceId: 's_internal',
          dataModel: { count: 0 },
          components: [
            { id: 'root', component: 'Column', children: ['lbl', 'btn_inc', 'btn_save'] },
            { id: 'lbl', component: 'Text', text: '${/count}' },
            { id: 'btn_inc', component: 'Button', text: 'Inc', action: { functionCall: { '@call': 'setValue', args: { path: '/count', value: 5 } } } },
            { id: 'btn_save', component: 'Button', text: 'Save', action: { event: { name: 'save', context: {} } } },
          ],
        },
      },
    ],
  });
  let intA2uiCount = 0;
  let intOutboundCount = 0;
  compInternal.addEventListener('a2uiEvent', () => { intA2uiCount++; });
  compInternal.addEventListener('outbound', () => { intOutboundCount++; });
  compInternal.instance._processMessages(compInternal.data.messages);
  const initTree = compInternal.instance.internalEngine.getRenderTree('s_internal');
  compInternal.instance._applyTreeUpdate(null, initTree, 's_internal');

  compInternal.instance.dispatchTapEvent('btn_inc');
  await new Promise((r) => setTimeout(r, 40));
  assert.strictEqual(compInternal.instance.internalEngine.surfaces.get('s_internal').dataModel.count, 5);
  assert.strictEqual(compInternal.data.localRenderTree.children[0].text, '5', 'Internal engine mode must update view after setValue');

  compInternal.instance.dispatchTapEvent('btn_save');
  assert.strictEqual(intA2uiCount, 1, 'Internal engine mode must emit a2uiEvent exactly once');
  assert.strictEqual(intOutboundCount, 1, 'Internal engine mode must emit outbound exactly once');
  compInternal.detach();

  // 9b. External engine mode
  const extEngine = new A2UIEngine();
  extEngine.process({
    createSurface: {
      surfaceId: 's_ext',
      components: [
        { id: 'root', component: 'Button', text: 'Save', action: { event: { name: 'save', context: {} } } },
      ],
    },
  });
  const compExt = renderAttached(surfaceId, { surfaceId: 's_ext' });
  let extA2uiCount = 0;
  let extOutboundCount = 0;
  compExt.addEventListener('a2uiEvent', () => { extA2uiCount++; });
  compExt.addEventListener('outbound', () => { extOutboundCount++; });
  compExt.instance.setEngine(extEngine);
  compExt.instance.dispatchTapEvent('root');
  assert.strictEqual(extA2uiCount, 1, 'External engine mode must emit a2uiEvent exactly once');
  assert.strictEqual(extOutboundCount, 1, 'External engine mode must emit outbound exactly once');
  compExt.detach();
}

// 10. Per-property writable binding paths (Search.inputText, SegmentedButton.selectedValues, Dialog.open)
check('10. Custom components with inputText / selectedValues / open bindings preserve boundPaths and write back', () => {
  const engine = new A2UIEngine();
  registerFoundationCatalog(engine);
  engine.process({
    createSurface: {
      surfaceId: 's_bound_props',
      dataModel: { query: 'tea', tab: 'day', open: false },
      components: [
        { id: 'root', component: 'Column', children: ['srch', 'seg', 'dlg'] },
        { id: 'srch', component: 'Search', inputText: { '@path': '/query' } },
        { id: 'seg', component: 'SegmentedButton', selectedValues: { '@path': '/tab' }, options: [{ label: 'Day', value: 'day' }, { label: 'Week', value: 'week' }] },
        { id: 'dlg', component: 'Dialog', title: 'Confirm', open: { '@path': '/open' } },
      ],
    },
  });

  const tree = engine.getRenderTree('s_bound_props');
  const [srch, seg, dlg] = tree.children;
  assert.strictEqual(srch.boundPaths.inputText, '/query');
  assert.strictEqual(seg.boundPaths.selectedValues, '/tab');
  assert.strictEqual(dlg.boundPaths.open, '/open');

  const fnId = simulate.load(FOUNDATION_PATH, { rootPath: ROOT_MP_PATH });
  const srchComp = renderAttached(fnId, { node: srch, surfaceId: 's_bound_props' });
  const inputs = [];
  srchComp.addEventListener('inputChange', (e) => inputs.push(e.detail));
  srchComp.instance.onSearchInput({ detail: { value: 'coffee' } });
  assert.strictEqual(inputs.length, 1);
  assert.strictEqual(inputs[0].path, '/query');
  assert.strictEqual(inputs[0].value, 'coffee');
});

// 11. Foundation containers (ButtonGroup / Banner / Dialog) render Basic child components via a2ui-node-slot
check('11. Foundation ButtonGroup renders Basic Button child cleanly via a2ui-node-slot', () => {
  const engine = new A2UIEngine();
  registerFoundationCatalog(engine);
  engine.process({
    createSurface: {
      surfaceId: 's_btngrp',
      components: [
        { id: 'root', component: 'ButtonGroup', children: ['b1'] },
        { id: 'b1', component: 'Button', text: 'Confirm', action: { event: { name: 'confirm' } } },
      ],
    },
  });
  const tree = engine.getRenderTree('s_btngrp');
  const fnId = simulate.load(FOUNDATION_PATH, { rootPath: ROOT_MP_PATH });
  const comp = renderAttached(fnId, { node: tree, surfaceId: 's_btngrp' });
  const jsonStr = JSON.stringify(comp.toJSON());
  assert.ok(jsonStr.includes('Confirm'), 'ButtonGroup must render Basic Button text');
  assert.ok(comp.querySelector('.a2ui-fn-root >>> .a2ui-btn'), 'ButtonGroup must render real .a2ui-btn Basic button template');
});

// 12. Deep ChoicePicker numeric option value 0 must not be re-indexed by onDeepNodeInput
async function check12() {
  const surfaceId = simulate.load(SURFACE_PATH, { rootPath: ROOT_MP_PATH });
  const engine = new A2UIEngine();
  engine.process({
    createSurface: {
      surfaceId: 's_deep_cp',
      dataModel: { pick: [] },
      components: [
        { id: 'root', component: 'Column', children: ['c1'] },
        { id: 'c1', component: 'Column', children: ['c2'] },
        { id: 'c2', component: 'Column', children: ['c3'] },
        { id: 'c3', component: 'Column', children: ['c4'] },
        { id: 'c4', component: 'Column', children: ['cp'] },
        {
          id: 'cp',
          component: 'ChoicePicker',
          label: 'Color',
          filterable: true,
          value: { '@path': '/pick' },
          options: [
            { label: 'Red', value: 1 },
            { label: 'Blue', value: 0 },
          ],
        },
      ],
    },
  });

  const comp = renderAttached(surfaceId, { surfaceId: 's_deep_cp' });
  comp.instance.setEngine(engine);
  comp.instance.setData({ uiState: { cp_filter: 'blue' } });
  const deepPicker = comp.querySelector('.a2ui-surface >>> .a2ui-choice-picker');
  assert.ok(deepPicker, 'Deep ChoicePicker element must render');
  deepPicker.dispatchEvent('change', { detail: { value: 0 } });
  await new Promise((r) => setTimeout(r, 30));
  assert.deepStrictEqual(engine.surfaces.get('s_deep_cp').dataModel.pick, [0], 'Filtered Blue (value=0) must write [0], not [1]');
  comp.detach();
}

// 13. AudioPlayer context cleanup on surfaceId switch
check('13. AudioPlayer stops and destroys InnerAudioContext when switching surfaceId', () => {
  let stopCalls = 0;
  let destroyCalls = 0;
  const origCreateAudio = global.wx && global.wx.createInnerAudioContext;
  if (!global.wx) global.wx = {};
  global.wx.createInnerAudioContext = () => ({
    src: '',
    play() {},
    pause() {},
    stop() { stopCalls++; },
    destroy() { destroyCalls++; },
    onEnded() {},
    onError() {},
    onStop() {},
  });

  try {
    const surfaceId = simulate.load(SURFACE_PATH, { rootPath: ROOT_MP_PATH });
    const engine = new A2UIEngine();
    engine.process([
      {
        createSurface: {
          surfaceId: 's_aud_1',
          components: [{ id: 'root', component: 'AudioPlayer', url: 'https://cdn.example.com/1.mp3', description: 'Track 1' }],
        },
      },
      {
        createSurface: {
          surfaceId: 's_aud_2',
          components: [{ id: 'root', component: 'AudioPlayer', url: 'https://cdn.example.com/2.mp3', description: 'Track 2' }],
        },
      },
    ]);

    const comp = renderAttached(surfaceId, { surfaceId: 's_aud_1' });
    comp.instance.setEngine(engine);
    comp.instance.onAudioToggle({
      currentTarget: { dataset: { id: 'root', url: 'https://cdn.example.com/1.mp3', uikey: 'root' } },
    });
    assert.strictEqual(comp.instance._audioContexts.size, 1);

    comp.setData({ surfaceId: 's_aud_2' });
    assert.strictEqual(comp.instance._audioContexts.size, 0, 'Audio contexts must be cleared on surfaceId switch');
    assert.strictEqual(stopCalls, 1, 'Previous audio context must be stopped');
    assert.strictEqual(destroyCalls, 1, 'Previous audio context must be destroyed');
    comp.detach();
  } finally {
    if (origCreateAudio) {
      global.wx.createInnerAudioContext = origCreateAudio;
    } else {
      delete global.wx.createInnerAudioContext;
    }
  }
});

async function main() {
  try {
    await check8And9();
    passed++;
    console.log('✓ 8 & 9. a2ui-surface internalEngine updates tree on Action.functionCall and emits outbound + a2uiEvent once in both modes');
  } catch (err) {
    failed++;
    console.error(`✗ 8 & 9. a2ui-surface internalEngine updates tree on Action.functionCall and emits outbound + a2uiEvent once in both modes\n  -> ${err.message}`);
  }
  try {
    await check12();
    passed++;
    console.log('✓ 12. Deep filtered ChoicePicker with numeric option values resolves exact value instead of re-indexing');
  } catch (err) {
    failed++;
    console.error(`✗ 12. Deep filtered ChoicePicker with numeric option values resolves exact value instead of re-indexing\n  -> ${err.message}`);
  }
  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    process.exit(1);
  }
}

main();
