/**
 * Round 11: A2UI Performance Optimization & Underlying Rendering Architecture Test Suite
 * Covers 6 core areas: P0.1, P0.2, P0.3, P1.1, P1.2, P2.
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { A2UIEngine } = require('../miniprogram/core/engine');
const { computeTreePatches, isShallowEqual, isDeepEqual } = require('../miniprogram/core/pointer');

console.log('================================================================');
console.log('⚡ Running Round 11: Performance Optimization & Architecture Tests');
console.log('================================================================');

// ====================================================================
// [1] P0.1: Smooth input, anti-jumping, silent flag & activeComponentId
// ====================================================================
console.log('\n👉 [1/6] Verify P0.1: Smooth input, silent flag & activeComponentId cursor protection');
{
  let componentDef = null;
  global.Component = (def) => { componentDef = def; };
  delete require.cache[require.resolve('../miniprogram/components/a2ui-surface/a2ui-surface.js')];
  require('../miniprogram/components/a2ui-surface/a2ui-surface.js');

  const engine = new A2UIEngine();
  const S = 'surf_p0_1';
  engine.process([
    {
      createSurface: {
        surfaceId: S,
        dataModel: { textVal: 'abcde' },
        components: [
          { id: 'root', component: 'Column', children: ['txt_in', 'btn_act'] },
          { id: 'txt_in', component: 'TextField', value: { '@path': '/textVal' } },
          {
            id: 'btn_act',
            component: 'Button',
            text: 'Submit',
            checks: [
              {
                condition: {
                  '@call': 'length',
                  args: { value: { '@path': '/textVal' }, min: 4 },
                },
                message: 'Must have at least 4 chars',
              },
            ],
          },
        ],
      },
    },
  ]);

  const tree = engine.getRenderTree(S);
  let setDataCalls = [];
  let triggeredEvents = [];
  let notifyCount = 0;

  engine.subscribe(() => {
    notifyCount++;
  });

  const instance = {
    data: {
      surfaceId: S,
      localRenderTree: JSON.parse(JSON.stringify(tree)),
      uiState: {},
    },
    engine,
    setData(d, cb) {
      setDataCalls.push(d);
      if (typeof cb === 'function') cb();
    },
    triggerEvent(name, detail) {
      triggeredEvents.push({ name, detail });
    },
    findNodeById: componentDef.methods.findNodeById,
  };
  Object.assign(instance, componentDef.methods);

  // 1. Focus TextField
  instance.handleInputFocus({
    currentTarget: { dataset: { id: 'txt_in' } },
  });
  assert.strictEqual(instance._currentActiveInputId, 'txt_in', 'Should record active input component ID upon focus');

  // 2. Simulate dispatchInputEvent typing "a" (length < 4, disables button)
  instance.dispatchInputEvent('txt_in', '/textVal', 'a');

  // Verify: with { silent: true }, engine.notify is not redundantly triggered
  assert.strictEqual(notifyCount, 0, 'dispatchInputEvent must write back silently to prevent redundant AST recompilation');
  assert.strictEqual(engine.surfaces.get(S).dataModel.textVal, 'a', 'Data model updated');

  // Verify: activeComponentId value omitted from patches, button disabled updated incrementally
  const lastSetData = setDataCalls[setDataCalls.length - 1];
  assert.ok(lastSetData, 'Must trigger targeted setData');
  assert.strictEqual(lastSetData['localRenderTree.children[0].value'], undefined, 'Active typing field value must not be in patches');
  assert.strictEqual(lastSetData['localRenderTree.children[1].disabled'], true, 'Affected button disabled status updated incrementally');

  // 3. Simulate external renderTree update while typing
  const externalNewTree = JSON.parse(JSON.stringify(tree));
  externalNewTree.children[0].value = 'server_overwritten_val';
  externalNewTree.children[1].text = 'Submit (Updated)';

  setDataCalls = [];
  componentDef.properties.renderTree.observer.call(instance, externalNewTree);

  // Verify: active input value protected from external overwrite
  const renderTreePatch = setDataCalls[0] || {};
  assert.strictEqual(renderTreePatch['localRenderTree.children[0].value'], undefined, 'External tree must not overwrite activeInput value while typing');
  assert.strictEqual(renderTreePatch['localRenderTree.children[1].text'], 'Submit (Updated)', 'Other properties update incrementally');

  // 4. Blur handleInputBlur
  instance.handleInputBlur();
  assert.strictEqual(instance._currentActiveInputId, null, 'Must clear _currentActiveInputId on blur');

  console.log('   ✓ P0.1 silent AST avoidance, focus tracking & cursor protection verified 100%');
}

// ====================================================================
// [2] P0.2: virtualHost & WXSS deduplication
// ====================================================================
console.log('\n👉 [2/6] Verify P0.2: virtualHost option, WXSS @import removal & animation isolation');
{
  let layerDef = null;
  global.Component = (def) => { layerDef = def; };
  delete require.cache[require.resolve('../miniprogram/components/a2ui-surface-layer/a2ui-surface-layer.js')];
  require('../miniprogram/components/a2ui-surface-layer/a2ui-surface-layer.js');

  // 1. Check virtualHost & styleIsolation (shared so deep layers inherit a2ui-surface.wxss without @import)
  assert.ok(layerDef.options, 'a2ui-surface-layer must configure options');
  assert.strictEqual(layerDef.options.virtualHost, true, 'virtualHost: true must be enabled');
  assert.strictEqual(layerDef.options.styleIsolation, 'shared', 'styleIsolation: shared must be enabled so depth>=5 layers receive .a2ui-* styles without @import');

  // 2. Check a2ui-surface-layer.wxss
  const layerWxssPath = path.resolve(__dirname, '../miniprogram/components/a2ui-surface-layer/a2ui-surface-layer.wxss');
  const layerWxss = fs.readFileSync(layerWxssPath, 'utf8');
  assert.ok(!layerWxss.includes('@import'), 'a2ui-surface-layer.wxss must remove @import');
  assert.ok(layerWxss.includes('display: contents'), 'a2ui-surface-layer must use display: contents');

  // 3. Check a2ui-surface.wxss animation scoped to .a2ui-surface
  const surfaceWxssPath = path.resolve(__dirname, '../miniprogram/components/a2ui-surface/a2ui-surface.wxss');
  const surfaceWxss = fs.readFileSync(surfaceWxssPath, 'utf8');
  assert.ok(!surfaceWxss.match(/:host\s*,\s*\.a2ui-surface\s*\{[^}]*animation:/), ':host must not declare animation');
  assert.ok(surfaceWxss.includes('.a2ui-surface {\n  width: 100%;\n  box-sizing: border-box;\n  animation: a2uiFadeIn'), '.a2ui-surface has entrance animation');

  console.log('   ✓ P0.2 virtualHost, WXSS deduplication & animation isolation verified 100%');
}

// ====================================================================
// [3] P0.3: Streaming batch frame scheduler (wx.nextTick / Batching)
// ====================================================================
console.log('\n👉 [3/6] Verify P0.3: Streaming batch frame scheduler');
{
  let componentDef = null;
  global.Component = (def) => { componentDef = def; };
  delete require.cache[require.resolve('../miniprogram/components/a2ui-surface/a2ui-surface.js')];
  require('../miniprogram/components/a2ui-surface/a2ui-surface.js');

  const instance = {
    data: { surfaceId: 'surf_batch', localRenderTree: null },
    setData: () => {},
    triggerEvent: () => {},
  };
  Object.assign(instance, componentDef.methods);

  assert.strictEqual(typeof instance._scheduleFrameRender, 'function', 'Must implement _scheduleFrameRender');

  // Simulate wx.nextTick
  let scheduledTasks = [];
  global.wx = {
    nextTick(cb) {
      scheduledTasks.push(cb);
    },
  };

  let executionCount = 0;
  let finalValue = 0;

  // Simulate 10 high-frequency streaming chunks
  for (let i = 1; i <= 10; i++) {
    const val = i;
    instance._scheduleFrameRender(() => {
      executionCount++;
      finalValue = val;
    });
  }

  // Verify only 1 nextTick scheduled
  assert.strictEqual(scheduledTasks.length, 1, '10 rapid calls must register only 1 nextTick callback');
  assert.strictEqual(executionCount, 0, 'No execution prior to nextTick');

  // Simulate nextTick execution
  scheduledTasks[0]();

  assert.strictEqual(executionCount, 1, 'Batching frame scheduler executes only 1 render');
  assert.strictEqual(finalValue, 10, 'Executed final batch state');

  delete global.wx;
  console.log('   ✓ P0.3 streaming batch frame scheduler verified');
}

// ====================================================================
// [4] P1.1: Delta patch optimization (incremental arrays, immutability)
// ====================================================================
console.log('\n👉 [4/6] Verify P1.1: Delta patch optimization & immutability');
{
  // 1. isShallowEqual & isDeepEqual
  assert.strictEqual(isShallowEqual({ a: 1, b: 'x' }, { a: 1, b: 'x' }), true);
  assert.strictEqual(isShallowEqual({ a: 1, b: 'x' }, { a: 1, b: 'y' }), false);
  assert.strictEqual(isShallowEqual([1, 2, 3], [1, 2, 3]), true);
  assert.strictEqual(isShallowEqual([1, 2], [1, 2, 3]), false);

  assert.strictEqual(isDeepEqual({ a: { b: [1, 2] } }, { a: { b: [1, 2] } }), true);
  assert.strictEqual(isDeepEqual({ a: { b: [1, 2] } }, { a: { b: [1, 3] } }), false);

  // 2. Array append optimization
  const oldTree = {
    id: 'root',
    component: 'Column',
    children: [
      { id: 'c1', component: 'Text', text: 'Msg 1' },
      { id: 'c2', component: 'Text', text: 'Msg 2' },
    ],
  };

  const newTree = {
    id: 'root',
    component: 'Column',
    children: [
      { id: 'c1', component: 'Text', text: 'Msg 1' },
      { id: 'c2', component: 'Text', text: 'Msg 2' },
      { id: 'c3', component: 'Text', text: 'Msg 3 (New Streaming Chunk)' },
    ],
  };

  const oldTreeSnapshot = JSON.stringify(oldTree);
  const patches = computeTreePatches(oldTree, newTree, 'localRenderTree');

  // Verify: do not replace entire children array
  assert.strictEqual(patches['localRenderTree.children'], undefined, 'Must not transmit whole children array on append');

  // Verify: only index patch children[2]
  assert.deepStrictEqual(patches['localRenderTree.children[2]'], {
    id: 'c3',
    component: 'Text',
    text: 'Msg 3 (New Streaming Chunk)',
  }, 'Must transmit index patch children[2]');

  // Verify immutability
  assert.strictEqual(JSON.stringify(oldTree), oldTreeSnapshot, 'computeTreePatches must not mutate oldTree');

  console.log('   ✓ P1.1 incremental index patch & tree immutability verified');
}

// ====================================================================
// [5] P1.2: _applyTreeUpdate unified delta updating
// ====================================================================
console.log('\n👉 [5/6] Verify P1.2: _applyTreeUpdate unified delta update mechanism');
{
  let componentDef = null;
  global.Component = (def) => { componentDef = def; };
  delete require.cache[require.resolve('../miniprogram/components/a2ui-surface/a2ui-surface.js')];
  require('../miniprogram/components/a2ui-surface/a2ui-surface.js');

  const engine = new A2UIEngine();
  let setDataCalls = [];
  let renderedEvents = [];

  const instance = {
    data: {
      surfaceId: 'surf_apply',
      localRenderTree: null,
    },
    engine,
    setData(d, cb) {
      setDataCalls.push(d);
      if (typeof cb === 'function') cb();
    },
    triggerEvent(name, detail) {
      if (name === 'rendered') renderedEvents.push(detail);
    },
  };
  Object.assign(instance, componentDef.methods);

  // 1. Initial full render fallback
  const initialTree = { id: 'root', component: 'Column', children: [] };
  instance._applyTreeUpdate(null, initialTree, 'surf_apply');

  assert.strictEqual(setDataCalls.length, 1);
  assert.deepStrictEqual(setDataCalls[0], { localRenderTree: initialTree });
  assert.strictEqual(renderedEvents.length, 1);
  assert.strictEqual(renderedEvents[0].surfaceId, 'surf_apply');

  // 2. Incremental patches with oldTree
  setDataCalls = [];
  renderedEvents = [];
  const updatedTree = {
    id: 'root',
    component: 'Column',
    children: [{ id: 'item_1', component: 'Text', text: 'Hello' }],
  };

  instance._applyTreeUpdate(initialTree, updatedTree, 'surf_apply');

  assert.strictEqual(setDataCalls.length, 1);
  assert.ok('localRenderTree.children' in setDataCalls[0] || 'localRenderTree.children[0]' in setDataCalls[0], 'Must update via delta patches');
  assert.strictEqual(instance.data.localRenderTree, updatedTree, 'Local reference maintained');
  assert.strictEqual(renderedEvents.length, 1);

  // 3. Clear on null
  setDataCalls = [];
  instance._applyTreeUpdate(updatedTree, null, 'surf_apply');
  assert.deepStrictEqual(setDataCalls[0], { localRenderTree: null });

  console.log('   ✓ P1.2 _applyTreeUpdate full fallback & incremental patching verified');
}

// ====================================================================
// [6] P2: Media & scroll improvements (webp, enhanced scroll-view)
// ====================================================================
console.log('\n👉 [6/6] Verify P2: Image native webp and horizontal enhanced scroll-view');
{
  const tmplPath = path.resolve(__dirname, '../miniprogram/components/a2ui-surface/templates.wxml');
  const tmplContent = fs.readFileSync(tmplPath, 'utf8');

  // 1. Image webp="true"
  assert.ok(tmplContent.includes('webp="true"'), 'templates.wxml must configure webp="true" on image tags');

  // 2. Scroll-view attributes
  assert.ok(tmplContent.includes('enhanced="true"'), 'templates.wxml must configure enhanced="true" on horizontal scroll-view');
  assert.ok(tmplContent.includes('show-scrollbar="false"'), 'templates.wxml must configure show-scrollbar="false"');
  assert.ok(tmplContent.includes('fast-deceleration="true"'), 'templates.wxml must configure fast-deceleration="true"');

  console.log('   ✓ P2 webp="true" and enhanced scroll-view properties verified');
}

// ====================================================================
// [7] Blue Team Defensive Architecture Hardening Verification
// ====================================================================
console.log('\n👉 [7/7] Verify Blue Team Defensive Architecture Hardening');
{
  // 1. WeChat setData ignoring undefined: property deletions
  const oldCompTree = {
    id: 'root',
    component: 'Column',
    children: [
      {
        id: 'input_field',
        component: 'TextField',
        value: 'test',
        disabled: true,
        validationError: 'Field is invalid',
        weight: 2,
        triggerNode: { id: 'trig', component: 'Text', text: 'T' },
        options: ['opt1', 'opt2'],
      },
    ],
  };

  const newCompTree = {
    id: 'root',
    component: 'Column',
    children: [
      {
        id: 'input_field',
        component: 'TextField',
        value: 'test',
        // disabled, validationError, weight, triggerNode, options deleted
      },
    ],
  };

  const delPatches = computeTreePatches(oldCompTree, newCompTree, 'localRenderTree');

  // Verify: NO patch value is undefined (WeChat bridge drops undefined)
  for (const [k, v] of Object.entries(delPatches)) {
    assert.notStrictEqual(v, undefined, `Patch value for ${k} must not be undefined`);
  }

  // Verify: boolean disabled defaults to false
  assert.strictEqual(
    delPatches['localRenderTree.children[0].disabled'],
    false,
    'Deleted disabled property must patch to false so button/field re-enables'
  );

  // Verify: string validationError defaults to empty string
  assert.strictEqual(
    delPatches['localRenderTree.children[0].validationError'],
    '',
    'Deleted validationError must patch to empty string to dismiss error banner'
  );

  // Verify: object triggerNode defaults to null
  assert.strictEqual(
    delPatches['localRenderTree.children[0].triggerNode'],
    null,
    'Deleted triggerNode object must patch to null'
  );

  // Verify: array options defaults to empty array
  assert.deepStrictEqual(
    delPatches['localRenderTree.children[0].options'],
    [],
    'Deleted options array must patch to empty array'
  );

  // Verify: number weight defaults to null
  assert.strictEqual(
    delPatches['localRenderTree.children[0].weight'],
    null,
    'Deleted number weight must patch to null'
  );

  // 2. Array shrinkage replaces entire children array to truncate in WeChat
  const oldShrinkTree = {
    id: 'root',
    component: 'Column',
    children: [
      { id: 'c1', component: 'Text', text: '1' },
      { id: 'c2', component: 'Text', text: '2' },
      { id: 'c3', component: 'Text', text: '3' },
    ],
  };
  const newShrinkTree = {
    id: 'root',
    component: 'Column',
    children: [
      { id: 'c1', component: 'Text', text: '1' },
    ],
  };
  const shrinkPatches = computeTreePatches(oldShrinkTree, newShrinkTree, 'localRenderTree');
  assert.ok(
    'localRenderTree.children' in shrinkPatches,
    'Shrunk array must transmit whole children array to ensure WeChat truncates dangling items'
  );
  assert.strictEqual(shrinkPatches['localRenderTree.children'].length, 1);

  // 3. Active input cursor protection vs external programmatic resets
  const typingOld = {
    id: 'root',
    component: 'Column',
    children: [{ id: 'active_input', component: 'TextField', value: 'old' }],
  };
  const typingNew = {
    id: 'root',
    component: 'Column',
    children: [{ id: 'active_input', component: 'TextField', value: 'typed' }],
  };

  // While typing: cursor protection suppresses value patch
  const typingPatches = computeTreePatches(typingOld, typingNew, 'localRenderTree', {
    activeComponentId: 'active_input',
  });
  assert.strictEqual(
    typingPatches['localRenderTree.children[0].value'],
    undefined,
    'Active user typing must suppress value patch to avoid cursor jumping'
  );

  // Programmatic reset (forceValueUpdate: true): value patch is included
  const resetPatches = computeTreePatches(typingOld, typingNew, 'localRenderTree', {
    activeComponentId: 'active_input',
    forceValueUpdate: true,
  });
  assert.strictEqual(
    resetPatches['localRenderTree.children[0].value'],
    'typed',
    'Programmatic reset with forceValueUpdate must update active input value'
  );

  // 4. Component unmount safety in frame scheduler and tree updates
  let compDef = null;
  global.Component = (def) => { compDef = def; };
  delete require.cache[require.resolve('../miniprogram/components/a2ui-surface/a2ui-surface.js')];
  require('../miniprogram/components/a2ui-surface/a2ui-surface.js');

  let setDataInvoked = 0;
  const compInstance = {
    data: { surfaceId: 'surf_unmount', localRenderTree: null },
    setData(d) {
      setDataInvoked++;
    },
    triggerEvent: () => {},
  };
  Object.assign(compInstance, compDef.methods);

  // Simulate attach
  compDef.lifetimes.attached.call(compInstance);
  assert.strictEqual(compInstance._isUnmounted, false);

  // Simulate detach
  compDef.lifetimes.detached.call(compInstance);
  assert.strictEqual(compInstance._isUnmounted, true);
  assert.strictEqual(compInstance._currentActiveInputId, null);

  // Calls after detach must safely no-op without invoking setData
  compInstance._scheduleFrameRender(() => {
    setDataInvoked++;
  });
  compInstance._applyTreeUpdate({ id: 'r' }, { id: 'r2' }, 'surf_unmount');
  assert.strictEqual(setDataInvoked, 0, 'No setData or frame render must occur on unmounted component');

  console.log('   ✓ Blue Team defensive hardening: deletions, array shrinkage, input reset & unmount safety verified');
}

// ====================================================================
// [7] P1/P2: subscribeInvalidation, single-build coalescing & lazy instances
// ====================================================================
console.log('\n👉 [7/7] Verify subscribeInvalidation, single-build coalescing & lazy instances');
{
  const invEngine = new A2UIEngine();
  const invEvents = [];
  const unsubInv = invEngine.subscribeInvalidation((sid, meta) => {
    invEvents.push({ sid, meta });
  });

  invEngine.process([
    {
      createSurface: {
        surfaceId: 'surf_lazy',
        dataModel: {
          items: [
            { label: 'Alpha', tag: 'A' },
            { label: 'Beta', tag: 'B' },
          ],
        },
        components: [
          { id: 'root', component: 'Column', children: { '@path': '/items', '@componentId': 'btn_row' } },
          {
            id: 'btn_row',
            component: 'Button',
            text: { '@path': 'label' },
            action: { event: { name: 'pick', context: { itemTag: { '@path': 'tag' } } } },
          },
        ],
      },
    },
  ]);

  // 1. Lazy surface.instances materialization without eager subscribe()
  let eagerBuilds = 0;
  const origGetTree = invEngine.getRenderTree.bind(invEngine);
  invEngine.getRenderTree = (id) => {
    eagerBuilds++;
    return origGetTree(id);
  };

  invEngine.process([
    {
      updateDataModel: {
        surfaceId: 'surf_lazy',
        path: '/items',
        value: [
          { label: 'Alpha', tag: 'A' },
          { label: 'Beta-2', tag: 'B2' },
          { label: 'Gamma', tag: 'G3' },
        ],
      },
    },
  ]);
  assert.strictEqual(eagerBuilds, 0, 'notify() must not eagerly build render tree without tree listeners');

  const lazyAction = invEngine.createActionMessage('surf_lazy', 'btn_row_items:2');
  assert.strictEqual(eagerBuilds, 1, '_resolveComponentInstance must lazily materialize dirty instances once');
  assert.strictEqual(lazyAction.renderer_to_agent.action.context.itemTag, 'G3');

  // 2. subscribeInvalidation deletion notifications & destroy cleanup
  assert.deepStrictEqual(invEvents[0], { sid: 'surf_lazy', meta: { deleted: false } });
  invEngine.process([{ deleteSurface: { surfaceId: 'surf_lazy' } }]);
  assert.deepStrictEqual(invEvents[invEvents.length - 1], { sid: 'surf_lazy', meta: { deleted: true } });

  invEngine.process([
    {
      createSurface: {
        surfaceId: 'surf_clear',
        components: [{ id: 'root', component: 'Text', text: 'hi' }],
      },
    },
  ]);
  invEngine.clear();
  assert.deepStrictEqual(invEvents[invEvents.length - 1], { sid: 'surf_clear', meta: { deleted: true } });

  // destroy() clears active subscriptions while listeners are still registered
  const countBeforeDestroy = invEvents.length;
  assert.strictEqual(invEngine.invalidationListeners.size, 1);
  invEngine.destroy();
  assert.strictEqual(invEngine.invalidationListeners.size, 0, 'destroy() must clear active invalidationListeners');
  invEngine.process([{ createSurface: { surfaceId: 'after_destroy', components: [{ id: 'root', component: 'Text', text: 'x' }] } }]);
  assert.strictEqual(invEvents.length, countBeforeDestroy, 'Destroyed engine must not emit invalidation events');
  unsubInv();

  // 3. Attached <a2ui-surface> 50-msg burst coalesces to 1 getRenderTree build and 1 setData call
  let surfaceDef = null;
  global.Component = (def) => { surfaceDef = def; };
  delete require.cache[require.resolve('../miniprogram/components/a2ui-surface/a2ui-surface.js')];
  require('../miniprogram/components/a2ui-surface/a2ui-surface.js');

  function applyPatchToView(viewObj, patch) {
    for (const [rawPath, val] of Object.entries(patch || {})) {
      const tokens = [];
      rawPath.replace(/([^.[\]]+)|\[(\d+)\]/g, (_, prop, idx) => {
        tokens.push(idx !== undefined ? Number(idx) : prop);
      });
      let cur = viewObj;
      for (let i = 0; i < tokens.length - 1; i++) {
        cur = cur[tokens[i]];
      }
      cur[tokens[tokens.length - 1]] = val;
    }
  }

  const scheduledCallbacks = [];
  const prevWx = global.wx;
  global.wx = { nextTick(cb) { scheduledCallbacks.push(cb); } };
  try {
    const burstEngine = new A2UIEngine();
    burstEngine.process([
      {
        createSurface: {
          surfaceId: 'surf_burst',
          dataModel: { text: '0' },
          components: [
            { id: 'root', component: 'Column', children: ['md_txt'] },
            { id: 'md_txt', component: 'Markdown', text: { '@path': '/text' } },
          ],
        },
      },
    ]);

    let treeBuilds = 0;
    const origBurstTree = burstEngine.getRenderTree.bind(burstEngine);
    burstEngine.getRenderTree = (id) => {
      treeBuilds++;
      return origBurstTree(id);
    };

    let setDataCalls = 0;
    let lastPatch = null;
    const simulatedView = { localRenderTree: null, uiState: {} };
    const surfaceInst = {
      data: { surfaceId: 'surf_burst', localRenderTree: null, uiState: {} },
      setData(patch, cb) {
        setDataCalls++;
        lastPatch = patch;
        applyPatchToView(simulatedView, patch);
        if (patch && patch.localRenderTree !== undefined) {
          this.data.localRenderTree = patch.localRenderTree;
        }
        if (typeof cb === 'function') cb();
      },
      triggerEvent: () => {},
    };
    Object.assign(surfaceInst, surfaceDef.methods);
    surfaceDef.lifetimes.attached.call(surfaceInst);
    surfaceInst.setEngine(burstEngine);

    // Reset counters after initial setEngine sync
    treeBuilds = 0;
    setDataCalls = 0;
    lastPatch = null;

    for (let i = 1; i <= 50; i++) {
      burstEngine.process([
        { updateDataModel: { surfaceId: 'surf_burst', path: '/text', value: `Chunk **${i}**` } },
      ]);
    }
    assert.strictEqual(treeBuilds, 0, 'Streaming burst must not build trees before frame tick');
    assert.strictEqual(scheduledCallbacks.length, 1, '50 messages must schedule only 1 wx.nextTick');
    scheduledCallbacks[0]();
    assert.strictEqual(treeBuilds, 1, 'Coalesced frame must build render tree once');
    assert.strictEqual(setDataCalls, 1, 'Coalesced frame must issue only 1 setData');
    assert.strictEqual(lastPatch['localRenderTree.children[0].text'], 'Chunk **50**', 'Exact delta patch key must carry final chunk');
    assert.strictEqual(simulatedView.localRenderTree.children[0].text, 'Chunk **50**', 'Simulated view tree updated by patch');

    // Verify tracked overlay uiState reconciliation still syncs _open changes
    surfaceInst.data.uiState = { dlg_open: false };
    simulatedView.uiState = { dlg_open: false };
    const overlayOld = { id: 'root', component: 'Column', children: [{ id: 'dlg', uiKey: 'dlg', component: 'Modal', open: false }] };
    const overlayNew = { id: 'root', component: 'Column', children: [{ id: 'dlg', uiKey: 'dlg', component: 'Modal', open: true }] };
    surfaceInst._applyTreeUpdate(overlayOld, overlayNew, 'surf_burst');
    assert.strictEqual(lastPatch['uiState.dlg_open'], true, 'Tracked modal _open state must still synchronize');
    assert.strictEqual(simulatedView.uiState.dlg_open, true);
    surfaceDef.lifetimes.detached.call(surfaceInst);
    assert.strictEqual(burstEngine.invalidationListeners.size, 0, 'Detaching surface must unsubscribe invalidation listener');
    burstEngine.destroy();
  } finally {
    global.wx = prevWx;
  }

  // 4. Relative .. and ~0/~1 RFC 6901 pointer edge cases under resolveSegs
  const { resolveSegs, parsePointer } = require('../miniprogram/core/pointer');
  assert.deepStrictEqual(parsePointer('/a~1b/c~0d'), ['a/b', 'c~d']);
  assert.deepStrictEqual(parsePointer('single'), ['single']);
  assert.deepStrictEqual(resolveSegs('done', { base: ['items', '0'] }), ['items', '0', 'done']);
  assert.deepStrictEqual(resolveSegs('label', { base: ['a', '..', '0'] }), ['0', 'label']);
  assert.deepStrictEqual(resolveSegs('../global', { base: ['items', '0'] }), ['items', 'global']);

  console.log('   ✓ P1/P2 subscribeInvalidation, single-build coalescing, lazy instances & pointer edges verified');
}

// ====================================================================
// [8] Adversarial Edge Cases: Atomic Instances, Reentrancy, Errors, Sparse & DAG
// ====================================================================
console.log('\n👉 [8/8] Verify atomic instance commit, reentrancy guards, error dedup, sparse arrays & DAG depth');
{
  const { resolveDeep } = require('../miniprogram/core/data-model');

  // 1. P1-1: Throw during lazy getRenderTree keeps instancesDirty, reports error, aborts wrong-scope fallback, recovers cleanly
  {
    const e = new A2UIEngine();
    let shouldFail = true;
    e.registerFunction('maybeBoom', () => {
      if (shouldFail) throw new Error('render_boom');
      return 'OK';
    });
    const errs = [];
    e.addErrorListener((err) => errs.push(err));
    e.process([
      {
        createSurface: {
          surfaceId: 's_err',
          dataModel: { items: [{ tag: 'row0' }] },
          components: [
            { id: 'root', component: 'Column', children: ['hdr', 'list'] },
            { id: 'hdr', component: 'Text', text: { '@call': 'maybeBoom' } },
            { id: 'list', component: 'Column', children: { path: '/items', componentId: 'btn' } },
            { id: 'btn', component: 'Button', text: 'Go', action: { functionCall: { '@call': 'setValue', args: { path: 'tag', value: 'MUTATED' } } } },
          ],
        },
      },
    ]);
    assert.strictEqual(errs.length, 1, 'onError-only engine must report initial render error once');
    // Failed executeAction must NOT corrupt instancesDirty or fall back to root-level '/tag'
    assert.strictEqual(e.executeAction('s_err', 'btn_items:0'), null);
    assert.strictEqual(e.surfaces.get('s_err').dataModel.tag, undefined, 'Must not mutate wrong root scope /tag');
    assert.strictEqual(e.surfaces.get('s_err').instancesDirty, true, 'Failed build must retain instancesDirty=true');
    assert.strictEqual(errs.length, 1, 'Duplicate render error for unchanged mutationVersion must be deduplicated');

    shouldFail = false;
    e.executeAction('s_err', 'btn_items:0');
    assert.strictEqual(e.surfaces.get('s_err').dataModel.items[0].tag, 'MUTATED', 'Recovered lazy build must resolve row scope');
    assert.strictEqual(e.surfaces.get('s_err').instancesDirty, false);
    e.destroy();
  }

  // 2. P1-2: Deleting surface reentrantly inside lazy getRenderTree aborts action execution
  {
    const e = new A2UIEngine();
    let sideEffects = 0;
    e.registerFunction('selfDelete', () => {
      e.process([{ deleteSurface: { surfaceId: 's_del' } }]);
      return 'gone';
    });
    e.registerFunction('sideEffectFn', () => {
      sideEffects++;
      return 1;
    });
    e.process([
      {
        createSurface: {
          surfaceId: 's_del',
          components: [
            { id: 'root', component: 'Column', children: ['t', 'b'] },
            { id: 't', component: 'Text', text: { '@call': 'selfDelete' } },
            { id: 'b', component: 'Button', text: 'Run', action: { functionCall: { '@call': 'sideEffectFn' } } },
          ],
        },
      },
    ]);
    const res = e.executeAction('s_del', 'b');
    assert.strictEqual(res, null);
    assert.strictEqual(sideEffects, 0, 'Action must not execute on surface deleted mid-build');
    e.destroy();
  }

  // 3. P2-1: clear() reentrancy creating same surfaceId must not emit trailing { deleted: true }
  {
    const e = new A2UIEngine();
    e.process([{ createSurface: { surfaceId: 's_re', components: [{ id: 'root', component: 'Text', text: '1' }] } }]);
    const invSeq = [];
    e.subscribe((sid, tree) => {
      if (sid === 's_re' && tree === null) {
        e.process([{ createSurface: { surfaceId: 's_re', components: [{ id: 'root', component: 'Text', text: '2' }] } }]);
      }
    });
    e.subscribeInvalidation((sid, meta) => {
      invSeq.push({ sid, deleted: meta.deleted });
    });
    e.clear();
    assert.deepStrictEqual(invSeq, [{ sid: 's_re', deleted: false }], 'Re-created surface must not be followed by stale deleted:true');
    e.destroy();
  }

  // 4. P1-3 & P2-2: Error dedup across subscribe + multiple surfaces, plus engine swap during build & input while dirty
  {
    let surfaceDef = null;
    global.Component = (def) => { surfaceDef = def; };
    delete require.cache[require.resolve('../miniprogram/components/a2ui-surface/a2ui-surface.js')];
    require('../miniprogram/components/a2ui-surface/a2ui-surface.js');

    const prevWx = global.wx;
    const queue = [];
    global.wx = { nextTick(cb) { queue.push(cb); } };
    try {
      const e1 = new A2UIEngine();
      e1.registerFunction('boom', () => { throw new Error('boom_err'); });
      const errCounts = [];
      e1.onError((err) => errCounts.push(err));
      e1.subscribe(() => {}); // Eager subscriber

      const createSurf = (compDef, sid, engine) => {
        const inst = {
          data: { surfaceId: sid, localRenderTree: null, uiState: {} },
          setData(p) { if (p && p.localRenderTree !== undefined) this.data.localRenderTree = p.localRenderTree; },
          triggerEvent() {},
        };
        Object.assign(inst, compDef.methods);
        compDef.lifetimes.attached.call(inst);
        inst.setEngine(engine);
        return inst;
      };

      const s1 = createSurf(surfaceDef, 's_dup', e1);
      const s2 = createSurf(surfaceDef, 's_dup', e1);

      e1.process([
        {
          createSurface: {
            surfaceId: 's_dup',
            dataModel: { v: 'a' },
            components: [
              { id: 'root', component: 'Column', children: ['in1', 't_boom'] },
              { id: 'in1', component: 'TextField', value: { '@path': '/v' } },
              { id: 't_boom', component: 'Text', text: { '@call': 'boom' } },
            ],
          },
        },
      ]);
      while (queue.length > 0) queue.shift()();
      assert.strictEqual(errCounts.length, 1, 'subscribe + 2 attached surfaces must report error exactly once per version');

      // dispatchInputEvent while error persists increments mutationVersion -> 1 more clean report, no uncaught throw
      s1.dispatchInputEvent('in1', '/v', 'b');
      assert.strictEqual(errCounts.length, 2, 'Uncaught throw must not escape dispatchInputEvent');
      assert.ok(s1, 'surface s1 alive');
      assert.ok(s2, 'surface s2 alive');

      // P2-2: setEngine mid-getRenderTree drops stale tree from old engine
      const oldEng = new A2UIEngine();
      const newEng = new A2UIEngine();
      newEng.process([{ createSurface: { surfaceId: 's_swap', components: [{ id: 'root', component: 'Text', text: 'NEW_TEXT' }] } }]);
      let holder = null;
      oldEng.registerFunction('swapNow', () => {
        holder.setEngine(newEng);
        return 'OLD_TEXT';
      });
      oldEng.process([{ createSurface: { surfaceId: 's_swap', components: [{ id: 'root', component: 'Text', text: { '@call': 'swapNow' } }] } }]);

      holder = createSurf(surfaceDef, 's_swap', newEng);
      holder._applyLiveTree(oldEng, 's_swap', holder._sessionEpoch, holder._renderGen);
      assert.strictEqual(holder.engine, newEng);
      assert.strictEqual(holder.data.localRenderTree.text, 'NEW_TEXT', 'Old engine finishing mid-swap must not clobber new engine view');

      surfaceDef.lifetimes.detached.call(s1);
      surfaceDef.lifetimes.detached.call(s2);
      surfaceDef.lifetimes.detached.call(holder);
      e1.destroy();
      oldEng.destroy();
      newEng.destroy();
    } finally {
      global.wx = prevWx;
    }
  }

  // 5. P1-4 & P2-5: Sparse array list ignores holes (no 5000 phantom rows) and escapes ~ in scope paths
  {
    const e = new A2UIEngine();
    e.process([
      {
        createSurface: {
          surfaceId: 's_sparse',
          dataModel: { items: [], 'a:b': [{ n: 'COL1' }], 'a~1b': [{ n: 'TILDE1' }] },
          components: [
            { id: 'root', component: 'Column', children: ['sparse_box', 'l1', 'l2'] },
            { id: 'sparse_box', component: 'Column', children: { path: '/items', componentId: 'row_txt' } },
            { id: 'row_txt', component: 'Text', text: { '@path': 'tag' } },
            { id: 'l1', component: 'Column', children: { path: '/a:b', componentId: 'b_share' } },
            { id: 'l2', component: 'Column', children: { path: '/a~01b', componentId: 'b_share' } },
            { id: 'b_share', component: 'Button', text: { '@path': 'n' }, action: { event: { name: 'tap', context: { n: { '@path': 'n' } } } } },
          ],
        },
      },
    ]);
    e.process([{ updateDataModel: { surfaceId: 's_sparse', path: '/items/5000', value: { tag: 'REAL_5000' } } }]);
    const tree = e.getRenderTree('s_sparse');
    assert.strictEqual(tree.children[0].children.length, 1, 'Sparse array /items/5000 must render only index 5000, not 5000 holes');
    assert.strictEqual(tree.children[0].children[0].text, 'REAL_5000');

    const b1 = tree.children[1].children[0];
    const b2 = tree.children[2].children[0];
    assert.notStrictEqual(b1.id, b2.id, '/a:b and /a~01b must produce distinct instanceIds');
    assert.strictEqual(e.createActionMessage('s_sparse', b1.id).action.context.n, 'COL1');
    assert.strictEqual(e.createActionMessage('s_sparse', b2.id).action.context.n, 'TILDE1');
    e.destroy();
  }

  // 6. P1-5 & P2-3: resolveDeep stops bindings beyond depth 32 and resolves shared DAG siblings while guarding cycles
  {
    let deepNode = { '@call': 'add', args: { a: 1, b: 2 } };
    for (let d = 0; d <= 32; d++) {
      deepNode = { nested: deepNode };
    }
    const resDeep = resolveDeep(deepNode, {}, null, 0, undefined, {});
    let cur = resDeep;
    for (let d = 0; d <= 32; d++) cur = cur.nested;
    assert.deepStrictEqual(cur, { '@call': 'add', args: { a: 1, b: 2 } }, 'resolveDeep must not evaluate function call beyond depth 32');

    const shared = { label: { '@path': '/name' } };
    const dagOut = resolveDeep({ left: shared, right: shared }, { name: 'Alice' });
    assert.strictEqual(dagOut.left.label, 'Alice');
    assert.strictEqual(dagOut.right.label, 'Alice', 'Shared sibling DAG containers must both resolve');

    const cyclic = { label: { '@path': '/name' } };
    cyclic.self = cyclic;
    const cycOut = resolveDeep(cyclic, { name: 'Bob' });
    assert.strictEqual(cycOut.label, 'Bob');
    assert.strictEqual(cycOut.self, cyclic, 'True ancestor cycle must terminate cleanly');
  }

  console.log('   ✓ All adversarial P1/P2 edge cases verified');
}

console.log('\n================================================================');
console.log('🎉 All Round 11 & Blue Team architecture tests passed 100%!');
console.log('================================================================\n');
