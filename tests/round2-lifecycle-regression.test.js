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
global.Event = dom.window.Event;
global.CustomEvent = dom.window.CustomEvent;

const simulate = require('miniprogram-simulate');
const { A2UIEngine, computeTreePatches } = require('../miniprogram/index');
const { encodeUiKey } = require('../miniprogram/core/engine');
const { registerFoundationCatalog, FOUNDATION_CATALOG_ID } = require('../miniprogram/catalogs/foundation');

const ROOT_MP_PATH = path.resolve(__dirname, '../miniprogram');
const SURFACE_PATH = path.resolve(ROOT_MP_PATH, 'components/a2ui-surface/a2ui-surface');
const FOUNDATION_PATH = path.resolve(ROOT_MP_PATH, 'components/a2ui-foundation-node/a2ui-foundation-node');

let passed = 0;
let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`✓ ${name}`);
  } catch (err) {
    failed++;
    console.error(`✗ ${name}\n  -> ${err && err.stack ? err.stack : err}`);
  }
}

function tick(ms = 30) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function loadSurfaceWithMocks(audioStubFactory) {
  const prevNextTick = global.wx && global.wx.nextTick;
  const prevAudio = global.wx && global.wx.createInnerAudioContext;
  if (!global.wx) global.wx = {};
  global.wx.nextTick = (fn) => setTimeout(fn, 15);
  if (audioStubFactory) {
    global.wx.createInnerAudioContext = audioStubFactory;
  }

  const surfaceId = simulate.load(SURFACE_PATH, { rootPath: ROOT_MP_PATH });
  const comp = simulate.render(surfaceId, {});
  const parent = document.createElement('div');
  comp.attach(parent);

  return {
    comp,
    surfaceCompId: surfaceId,
    cleanup() {
      comp.detach();
      if (prevNextTick) global.wx.nextTick = prevNextTick;
      if (prevAudio) global.wx.createInnerAudioContext = prevAudio;
    },
  };
}

async function run() {
  console.log('================================================================');
  console.log('🧪 Round 2 Lifecycle, Concurrency & Event Propagation Tests');
  console.log('================================================================\n');

  await check('1. Stale nextTick frame dropped on surfaceId switch and after dispatchInputEvent', async () => {
    const h = loadSurfaceWithMocks();
    try {
      const engine = new A2UIEngine();
      engine.process([
        {
          createSurface: {
            surfaceId: 's1',
            dataModel: { text: 'from_s1' },
            components: [
              { id: 'root', component: 'Column', children: ['t1'] },
              { id: 't1', component: 'TextField', value: { '@path': '/text' } },
            ],
          },
        },
        {
          createSurface: {
            surfaceId: 's2',
            dataModel: { text: 'from_s2' },
            components: [
              { id: 'root', component: 'Column', children: ['t2'] },
              { id: 't2', component: 'Text', text: { '@path': '/text' } },
            ],
          },
        },
      ]);

      h.comp.setData({ surfaceId: 's1' });
      h.comp.instance.setEngine(engine);
      await tick(25);
      assert.strictEqual(h.comp.data.localRenderTree.children[0].id, 't1');

      // Queue an s1 update in nextTick, then immediately switch surfaceId to s2
      engine.process([{ updateDataModel: { surfaceId: 's1', path: '/text', value: 'stale_s1' } }]);
      h.comp.setData({ surfaceId: 's2' });
      await tick(40);
      assert.strictEqual(h.comp.data.localRenderTree.children[0].id, 't2');
      assert.strictEqual(h.comp.data.localRenderTree.children[0].text, 'from_s2');

      // Now queue a tree refresh then synchronously commit newer user input
      h.comp.instance.setData({ surfaceId: 's1' });
      engine.process([{ updateDataModel: { surfaceId: 's1', path: '/text', value: 'old_server' } }]);
      h.comp.instance.dispatchInputEvent('t1', '/text', 'user_latest');
      await tick(40);
      assert.strictEqual(engine.surfaces.get('s1').dataModel.text, 'user_latest');
      assert.strictEqual(h.comp.data.localRenderTree.children[0].value, 'user_latest');
    } finally {
      h.cleanup();
    }
  });

  await check('2. engine.clear() tears down mounted AudioPlayer contexts and notifies null', async () => {
    const createdCtxs = [];
    const h = loadSurfaceWithMocks(() => {
      const ctx = {
        src: '',
        stopped: 0,
        destroyed: 0,
        _onEnded: null,
        _onError: null,
        _onStop: null,
        onEnded(fn) { this._onEnded = fn; },
        onError(fn) { this._onError = fn; },
        onStop(fn) { this._onStop = fn; },
        play() {},
        pause() {},
        stop() { this.stopped++; },
        destroy() { this.destroyed++; },
      };
      createdCtxs.push(ctx);
      return ctx;
    });

    try {
      const engine = new A2UIEngine();
      engine.process([
        {
          createSurface: {
            surfaceId: 'audio_clear',
            components: [
              { id: 'root', component: 'Column', children: ['ap1'] },
              { id: 'ap1', component: 'AudioPlayer', url: 'https://cdn.example.com/1.mp3', description: 'Track 1' },
            ],
          },
        },
      ]);
      h.comp.setData({ surfaceId: 'audio_clear' });
      h.comp.instance.setEngine(engine);

      const uikey = encodeUiKey('ap1');
      h.comp.instance._toggleAudio('ap1', 'https://cdn.example.com/1.mp3', uikey);
      assert.strictEqual(createdCtxs.length, 1);
      assert.strictEqual(h.comp.data.uiState[`${uikey}_playing`], true);

      engine.clear();
      await tick(35);
      assert.strictEqual(createdCtxs[0].stopped >= 1, true);
      assert.strictEqual(createdCtxs[0].destroyed >= 1, true);
      assert.strictEqual(h.comp.instance._audioContexts.size, 0);
      assert.strictEqual(h.comp.data.localRenderTree, null);
      assert.strictEqual(Boolean(h.comp.data.uiState[`${uikey}_playing`]), false);
    } finally {
      h.cleanup();
    }
  });

  await check('3. AudioPlayer URL swap & empty URL destroy old ctx and ignore late callbacks', async () => {
    const createdCtxs = [];
    const h = loadSurfaceWithMocks(() => {
      const ctx = {
        src: '',
        stopped: 0,
        destroyed: 0,
        _onEnded: null,
        onEnded(fn) { this._onEnded = fn; },
        onError(fn) { this._onError = fn; },
        onStop(fn) { this._onStop = fn; },
        play() {},
        pause() {},
        stop() { this.stopped++; },
        destroy() { this.destroyed++; },
      };
      createdCtxs.push(ctx);
      return ctx;
    });

    try {
      const engine = new A2UIEngine();
      engine.process([
        {
          createSurface: {
            surfaceId: 'audio_swap',
            dataModel: { track: 'https://cdn.example.com/a.mp3' },
            components: [
              { id: 'root', component: 'Column', children: ['ap'] },
              { id: 'ap', component: 'AudioPlayer', url: { '@path': '/track' }, description: 'Track' },
            ],
          },
        },
      ]);
      h.comp.setData({ surfaceId: 'audio_swap' });
      h.comp.instance.setEngine(engine);
      const uikey = encodeUiKey('ap');

      h.comp.instance._toggleAudio('ap', 'https://cdn.example.com/a.mp3', uikey);
      assert.strictEqual(h.comp.data.uiState[`${uikey}_playing`], true);
      const ctx1 = createdCtxs[0];

      // Changing URL to empty string via data model must stop & destroy ctx1 and reset playing UI
      engine.process([{ updateDataModel: { surfaceId: 'audio_swap', path: '/track', value: '' } }]);
      await tick(35);
      assert.strictEqual(ctx1.destroyed >= 1, true);
      assert.strictEqual(h.comp.data.uiState[`${uikey}_playing`], false);

      // Play new URL -> ctx2, then fire stale ctx1.onEnded -> ctx2 playing state must NOT flip false
      h.comp.instance._toggleAudio('ap', 'https://cdn.example.com/b.mp3', uikey);
      assert.strictEqual(createdCtxs.length, 2);
      assert.strictEqual(h.comp.data.uiState[`${uikey}_playing`], true);
      ctx1._onEnded();
      assert.strictEqual(h.comp.data.uiState[`${uikey}_playing`], true);
    } finally {
      h.cleanup();
    }
  });

  await check('4. uiKey injective encoding isolates voice-a vs voice_a', async () => {
    assert.notStrictEqual(encodeUiKey('voice-a'), encodeUiKey('voice_a'));
    const h = loadSurfaceWithMocks();
    try {
      const engine = new A2UIEngine();
      engine.process([
        {
          createSurface: {
            surfaceId: 'uikey_iso',
            components: [
              { id: 'root', component: 'Column', children: ['voice-a', 'voice_a'] },
              { id: 'voice-a', component: 'AudioPlayer', url: 'https://a.mp3', description: 'A' },
              { id: 'voice_a', component: 'AudioPlayer', url: 'https://b.mp3', description: 'B' },
            ],
          },
        },
      ]);
      h.comp.setData({ surfaceId: 'uikey_iso' });
      h.comp.instance.setEngine(engine);

      const tree = h.comp.data.localRenderTree;
      const keyDash = tree.children[0].uiKey;
      const keyUnder = tree.children[1].uiKey;
      assert.notStrictEqual(keyDash, keyUnder);

      h.comp.instance._toggleAudio('voice-a', 'https://a.mp3', keyDash);
      assert.strictEqual(h.comp.data.uiState[`${keyDash}_playing`], true);
      assert.strictEqual(Boolean(h.comp.data.uiState[`${keyUnder}_playing`]), false);
    } finally {
      h.cleanup();
    }
  });

  await check('5. Async executeAction drops stale resolution after resetSession and avoids double outbound', async () => {
    const h = loadSurfaceWithMocks();
    try {
      const outbounds = [];
      const actions = [];
      h.comp.addEventListener('outbound', (e) => outbounds.push(e.detail));
      h.comp.addEventListener('action', (e) => actions.push(e.detail));

      let resolveFirst;
      const engine = new A2UIEngine();
      engine.process([
        {
          createSurface: {
            surfaceId: 'async_act',
            components: [
              { id: 'root', component: 'Column', children: ['b1', 'b2'] },
              { id: 'b1', component: 'Button', text: 'B1', action: { event: { name: 'ev1' } } },
              { id: 'b2', component: 'Button', text: 'B2', action: { event: { name: 'ev2' } } },
            ],
          },
        },
      ]);
      h.comp.setData({ surfaceId: 'async_act' });
      h.comp.instance.setEngine(engine);

      const origExec = engine.executeAction.bind(engine);
      engine.executeAction = (sId, cId, ctx) => {
        if (cId === 'b1') {
          return new Promise((resolve) => {
            resolveFirst = () => resolve({ handled: true, outbound: { version: '1.0', action: { name: 'late' } } });
          });
        }
        if (cId === 'b2') {
          return Promise.resolve().then(() => origExec(sId, cId, ctx));
        }
        return origExec(sId, cId, ctx);
      };

      // Trigger async b1, resetSession before it resolves -> late resolution must be dropped
      h.comp.instance.dispatchTapEvent('b1');
      h.comp.instance.resetSession();
      resolveFirst();
      await tick(25);
      assert.strictEqual(outbounds.length, 0);
      assert.strictEqual(actions.length, 0);

      // Trigger async b2 where origExec calls dispatchOutbound before resolving -> outbound fires once, action fires once
      h.comp.instance.dispatchTapEvent('b2');
      await tick(25);
      assert.strictEqual(outbounds.length, 1);
      assert.strictEqual(actions.length, 1);
      assert.strictEqual(actions[0].componentId, 'b2');
    } finally {
      h.cleanup();
    }
  });

  await check('6. In-flight callRendererFunction resists >1000-call eviction and drops late/cleared completion', async () => {
    let finishSlow;
    let slowCount = 0;
    const engine = new A2UIEngine();
    engine.registerRendererFunction('slowFn', () => {
      slowCount++;
      return new Promise((r) => { finishSlow = r; });
    });
    engine.registerRendererFunction('fastFn', (args) => args.n);
    const outbounds = [];
    engine.addOutboundListener((m) => outbounds.push(m));
    engine.process([{ createSurface: { surfaceId: 'rpc_s', dataModel: {} } }]);

    const pSlow = engine.callRendererFunction({
      surfaceId: 'rpc_s',
      functionCallId: 'c_slow',
      callFunction: { call: 'slowFn', args: { x: 1 } },
    });
    for (let i = 0; i < 1050; i++) {
      engine.callRendererFunction({
        surfaceId: 'rpc_s',
        functionCallId: `c_${i}`,
        callFunction: { call: 'fastFn', args: { n: i } },
      });
    }
    // Re-calling c_slow while still in-flight (after >1000 completed calls) must stay deduplicated!
    const dup = engine.callRendererFunction({
      surfaceId: 'rpc_s',
      functionCallId: 'c_slow',
      callFunction: { call: 'slowFn', args: { x: 1 } },
    });
    assert.strictEqual(dup, null);
    assert.strictEqual(slowCount, 1);

    finishSlow('ok_slow');
    await pSlow;
    assert.ok(outbounds.some((m) => m.rendererFunctionResponse && m.rendererFunctionResponse.functionCallId === 'c_slow' && m.rendererFunctionResponse.value === 'ok_slow'));

    // Late async resolution AND sync completion after engine.clear() must be dropped
    let finishCleared;
    const engine2 = new A2UIEngine();
    engine2.registerRendererFunction('slowFn', () => new Promise((r) => { finishCleared = r; }));
    engine2.registerRendererFunction('clearingSync', () => { engine2.clear(); return 'sync_dropped'; });
    const outbounds2 = [];
    engine2.addOutboundListener((m) => outbounds2.push(m));
    engine2.process([{ createSurface: { surfaceId: 'rpc_clear', dataModel: {} } }]);
    const pDrop = engine2.callRendererFunction({
      surfaceId: 'rpc_clear',
      functionCallId: 'c_drop',
      callFunction: { call: 'slowFn', args: {} },
    });
    engine2.clear();
    finishCleared('should_drop');
    const rDrop = await pDrop;
    assert.strictEqual(rDrop, null);

    engine2.process([{ createSurface: { surfaceId: 'rpc_clear2', dataModel: {} } }]);
    const rSync = engine2.callRendererFunction({
      surfaceId: 'rpc_clear2',
      functionCallId: 'c_sync_drop',
      callFunction: { call: 'clearingSync', args: {} },
    });
    assert.strictEqual(rSync, null);
    assert.strictEqual(outbounds2.length, 0);
  });

  await check('7. Filtered ChoicePicker multi-select preserves hidden selections, numeric [0], and Switch patch is not suppressed', () => {
    const h = loadSurfaceWithMocks();
    try {
      const engine = new A2UIEngine();
      engine.process([
        {
          createSurface: {
            surfaceId: 'choice_s',
            dataModel: { selected: ['alpha', 'gamma'], numSel: [], sw: false },
            components: [
              { id: 'root', component: 'Column', children: ['cp1', 'cp_num', 'sw1'] },
              {
                id: 'cp1',
                component: 'ChoicePicker',
                filterable: true,
                mutuallyExclusive: false,
                options: [
                  { label: 'Alpha', value: 'alpha' },
                  { label: 'Beta', value: 'beta' },
                  { label: 'Gamma', value: 'gamma' },
                ],
                value: { '@path': '/selected' },
              },
              {
                id: 'cp_num',
                component: 'ChoicePicker',
                mutuallyExclusive: false,
                options: [
                  { label: 'OptZeroIdx', value: 99 },
                  { label: 'OptValZero', value: 0 },
                ],
                value: { '@path': '/numSel' },
              },
              {
                id: 'sw1',
                component: 'Switch',
                value: { '@path': '/sw' },
              },
            ],
          },
        },
      ]);
      h.comp.setData({ surfaceId: 'choice_s' });
      h.comp.instance.setEngine(engine);

      const uikey = encodeUiKey('cp1');
      h.comp.setData({ [`uiState.${uikey}_filter`]: 'beta' });
      h.comp.instance.handleInput({
        currentTarget: { dataset: { id: 'cp1', path: '/selected', kind: 'choice-multi', uikey } },
        detail: { value: ['beta'] },
      });
      assert.deepStrictEqual(engine.surfaces.get('choice_s').dataModel.selected, ['alpha', 'gamma', 'beta']);

      // Nested deep checkbox numeric [0] passed with resolved: true must keep [0], not replace with options[0].value (99)
      h.comp.instance.onDeepNodeInput({
        detail: { componentId: 'cp_num', path: '/numSel', value: [0], kind: 'choice-multi', resolved: true },
      });
      assert.deepStrictEqual(engine.surfaces.get('choice_s').dataModel.numSel, [0]);

      // computeTreePatches must NOT suppress value patches for activeComponentId when node is Switch/ChoicePicker
      const tOld = engine.getRenderTree('choice_s');
      const tNew = JSON.parse(JSON.stringify(tOld));
      tNew.children[2].value = true;
      const patches = computeTreePatches(tOld, tNew, 'localRenderTree', { activeComponentId: 'sw1' });
      assert.strictEqual(patches['localRenderTree.children[2].value'], true);
    } finally {
      h.cleanup();
    }
  });

  await check('8. Foundation node: dismissed Banner with children stays hidden, instance reuse resets state, bound Chips and Search IME work', () => {
    const fnId = simulate.load(FOUNDATION_PATH, { rootPath: ROOT_MP_PATH });
    const comp = simulate.render(fnId, {
      surfaceId: 's1',
      node: {
        id: 'b1',
        component: 'Banner',
        message: 'Alert',
        dismissible: true,
        children: [{ id: 'c1', component: 'Text', text: 'Banner child' }],
      },
    });
    const parent = document.createElement('div');
    comp.attach(parent);

    // Dismiss banner -> must stay hidden (no fallback to generic wx:else children)
    comp.instance.onBannerClose();
    assert.strictEqual(comp.data.bannerDismissed, true);
    assert.strictEqual(comp.dom.querySelectorAll('.a2ui-fn-banner').length, 0);
    assert.strictEqual(comp.dom.textContent.includes('Banner child'), false);

    // Reusing same component instance for a new Banner node id/surfaceId must reset bannerDismissed
    comp.setData({
      surfaceId: 's2',
      node: { id: 'b2', component: 'Banner', message: 'Alert 2', dismissible: true },
    });
    assert.strictEqual(comp.data.bannerDismissed, false);

    // Bound Chips: static o.selected: true must not override bound node.value = ['b']
    comp.setData({
      node: {
        id: 'chips1',
        component: 'Chips',
        variant: 'filter-multiple',
        value: ['b'],
        boundPaths: { value: '/chips' },
        options: [
          { label: 'A', value: 'a', selected: true },
          { label: 'B', value: 'b', selected: false },
        ],
      },
    });
    assert.strictEqual(comp.data.normalizedOptions[0].selected, false);
    assert.strictEqual(comp.data.normalizedOptions[1].selected, true);

    // Search IME: external reset during composition must invalidate late compositionend
    const inputs = [];
    comp.addEventListener('inputChange', (e) => inputs.push(e.detail));
    comp.setData({
      node: { id: 'srch1', component: 'Search', inputText: 'hello', valuePath: '/q' },
    });
    assert.strictEqual(comp.data.searchQuery, 'hello');
    comp.instance.onCompositionStart();
    // External reset sets inputText to ''
    comp.setData({
      node: { id: 'srch1', component: 'Search', inputText: '', valuePath: '/q' },
    });
    assert.strictEqual(comp.data.searchQuery, '');
    comp.instance.onSearchCompositionEnd({ detail: { value: 'nihao' } });
    assert.strictEqual(comp.data.searchQuery, '');
    assert.strictEqual(inputs.length, 0);
  });

  await check('9. Deep ButtonGroup -> Basic Column -> nested slot renders Column & catch:action prevents double bubbling', async () => {
    const fs = require('fs');
    const prevNextTick = global.wx && global.wx.nextTick;
    if (!global.wx) global.wx = {};
    global.wx.nextTick = (fn) => setTimeout(fn, 15);

    // 9a. Static WXML/JSON wiring checks for generic propagation across slot/layer/foundation boundaries
    const slotJson = JSON.parse(fs.readFileSync(path.resolve(ROOT_MP_PATH, 'components/a2ui-node-slot/a2ui-node-slot.json'), 'utf8'));
    assert.strictEqual(slotJson.usingComponents['a2ui-node-slot'], './a2ui-node-slot');
    assert.strictEqual(slotJson.usingComponents['a2ui-surface-layer'], '../a2ui-surface-layer/a2ui-surface-layer');
    assert.ok(slotJson.componentGenerics && slotJson.componentGenerics['a2ui-custom-node']);

    const fnJson = JSON.parse(fs.readFileSync(path.resolve(ROOT_MP_PATH, 'components/a2ui-foundation-node/a2ui-foundation-node.json'), 'utf8'));
    assert.strictEqual(fnJson.usingComponents['a2ui-foundation-node'], './a2ui-foundation-node');

    const slotWxml = fs.readFileSync(path.resolve(ROOT_MP_PATH, 'components/a2ui-node-slot/a2ui-node-slot.wxml'), 'utf8');
    assert.ok(slotWxml.includes('catch:action="onRelayAction"'));
    assert.ok(slotWxml.includes('catch:inputChange="onRelayInput"'));
    assert.ok(slotWxml.includes('catch:uiStateChange="onRelayUIState"'));

    const templatesWxml = fs.readFileSync(path.resolve(ROOT_MP_PATH, 'components/a2ui-surface/templates.wxml'), 'utf8');
    assert.ok(templatesWxml.includes('generic:a2ui-custom-node="a2ui-custom-node"'));
    assert.ok(!templatesWxml.includes('<a2ui-node-slot node="{{i}}" surfaceId="{{surfaceId}}" uiState="{{uiState}}" bind:action='));

    // 9b. Runtime ButtonGroup -> a2ui-node-slot -> Basic Column -> nested a2ui-node-slot rendering
    const fnCompId = simulate.load(FOUNDATION_PATH, { rootPath: ROOT_MP_PATH });
    const bgComp = simulate.render(fnCompId, {
      surfaceId: 'deep_bg',
      node: {
        id: 'root',
        component: 'ButtonGroup',
        children: [
          {
            id: 'col_inner',
            component: 'Column',
            children: [{ id: 'sw_deep', component: 'Switch', label: 'Deep Switch' }],
          },
        ],
      },
    });
    const bgParent = document.createElement('div');
    bgComp.attach(bgParent);
    const btnGroupEl = bgComp.querySelector('.a2ui-fn-btn-group');
    assert.ok(btnGroupEl && btnGroupEl.dom.innerHTML.includes('a2ui-column'), 'ButtonGroup -> a2ui-node-slot must render nested Basic Column');

    // 9c. Runtime relay: a2ui-node-slot.onRelayAction inside wrapped host view fires host action once, and static catch:action is enforced
    const slotCompId = simulate.load(path.resolve(ROOT_MP_PATH, 'components/a2ui-node-slot/a2ui-node-slot'), { rootPath: ROOT_MP_PATH });
    const surfaceCompId = simulate.load(SURFACE_PATH, { rootPath: ROOT_MP_PATH });
    const hostId = simulate.load({
      template: '<a2ui-surface id="surf" surface-id="{{surfaceId}}" bind:action="onHostAction" />',
      usingComponents: { 'a2ui-surface': surfaceCompId, 'a2ui-node-slot': slotCompId },
      data: { surfaceId: 'deep_bg' },
      methods: {
        onHostAction(e) {
          this.data.hostActions = this.data.hostActions || [];
          this.data.hostActions.push(e.detail);
        },
      },
    });
    const host = simulate.render(hostId, {});
    host.attach(document.createElement('div'));
    const surf = host.querySelector('#surf');
    try {
      const slotComp = simulate.render(slotCompId, {
        surfaceId: 'deep_bg',
        node: { id: 'sw_deep', component: 'Switch', action: { event: { name: 'deep_switch_toggled' } } },
      });
      const relayHost = document.createElement('div');
      slotComp.attach(relayHost);
      const relayed = [];
      slotComp.addEventListener('action', (e) => relayed.push(e.detail));
      slotComp.instance.onRelayAction({ detail: { componentId: 'sw_deep', action: { name: 'deep_switch_toggled' } } });
      await tick(20);
      assert.strictEqual(relayed.length, 1, 'a2ui-node-slot.onRelayAction must emit action once');
      assert.strictEqual(relayed[0].componentId, 'sw_deep');

      const engine = new A2UIEngine();
      registerFoundationCatalog(engine);
      engine.process([
        {
          createSurface: {
            surfaceId: 'deep_bg',
            catalogId: FOUNDATION_CATALOG_ID,
            components: [
              { id: 'root', component: 'ButtonGroup', children: ['col_inner'] },
              { id: 'col_inner', component: 'Column', children: ['sw_deep'] },
              { id: 'sw_deep', component: 'Switch', label: 'Deep Switch', action: { event: { name: 'deep_switch_toggled' } } },
            ],
          },
        },
      ]);
      surf.instance.setEngine(engine);
      await tick(25);
      surf.instance.onCustomAction({ detail: { componentId: 'sw_deep', action: { name: 'deep_switch_toggled' } } });
      await tick(20);
      assert.strictEqual((host.data.hostActions || []).length, 1, 'a2ui-surface must deliver custom action to host exactly once');
    } finally {
      host.detach();
      if (prevNextTick) global.wx.nextTick = prevNextTick;
    }
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
