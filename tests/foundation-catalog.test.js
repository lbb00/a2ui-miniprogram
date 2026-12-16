/**
 * Tests for Foundation Catalog v1.0-alpha Extension, a2ui-foundation-node,
 * and examples/custom-chart-dispatcher.
 */

const path = require('path');
const assert = require('node:assert');
const { JSDOM } = require('jsdom');

let originalGlobals = null;

function setupDomEnvironment() {
  if (originalGlobals) return;
  originalGlobals = {
    window: global.window,
    document: global.document,
    Element: global.Element,
    HTMLElement: global.HTMLElement,
    Node: global.Node,
    navigator: global.navigator,
    Event: global.Event,
    CustomEvent: global.CustomEvent,
  };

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
}

function tick(ms = 25) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function teardownDomEnvironment() {
  if (!originalGlobals) return;
  for (const [key, value] of Object.entries(originalGlobals)) {
    if (value === undefined) {
      delete global[key];
    } else {
      global[key] = value;
    }
  }
  originalGlobals = null;
}

function testCatalogMetadataAndRegistration() {
  console.log('\n👉 [1/4] Testing Foundation Catalog metadata & registerFoundationCatalog');
  const { A2UIEngine } = require('../miniprogram/index');
  const {
    FOUNDATION_CATALOG_ID,
    FOUNDATION_COMPONENTS,
    FOUNDATION_CUSTOM_COMPONENTS,
    FOUNDATION_FUNCTIONS,
    FOUNDATION_NEW_FUNCTIONS,
    registerFoundationCatalog,
  } = require('../miniprogram/catalogs/foundation/index');

  assert.strictEqual(
    FOUNDATION_CATALOG_ID,
    'https://a2ui.org/specification/v1_0/catalogs/foundation/v1alpha/catalog.json'
  );
  assert.strictEqual(FOUNDATION_COMPONENTS.length, 26, 'Must export all 26 Foundation components');
  assert.strictEqual(FOUNDATION_CUSTOM_COMPONENTS.length, 14, 'Must export 14 Foundation custom components');
  assert.strictEqual(FOUNDATION_FUNCTIONS.length, 31, 'Must export all 31 Foundation functions');
  assert.strictEqual(FOUNDATION_NEW_FUNCTIONS.length, 17, 'Must export 17 new Foundation functions');

  // 1. Test with mock engine supporting addCatalog + registerFunction
  const mockRegistered = {
    catalogs: new Map(),
    components: new Set(),
    functions: new Map(),
  };
  const mockEngine = {
    addCatalog(id, def) {
      mockRegistered.catalogs.set(id, def);
      if (def && def.functionHandlers) {
        for (const [k, fn] of Object.entries(def.functionHandlers)) {
          mockRegistered.functions.set(k, fn);
        }
      }
    },
    registerComponent(name) {
      mockRegistered.components.add(name);
    },
    registerFunction(name, fn) {
      mockRegistered.functions.set(name, fn);
    },
  };

  registerFoundationCatalog(mockEngine);
  assert.ok(mockRegistered.catalogs.has(FOUNDATION_CATALOG_ID));
  for (const c of FOUNDATION_CUSTOM_COMPONENTS) {
    assert.ok(mockRegistered.components.has(c), `Mock engine missing component ${c}`);
  }
  for (const f of FOUNDATION_NEW_FUNCTIONS) {
    if (f === 'setValue' || f === 'toggleValue' || f === 'adjustValue') continue;
    assert.strictEqual(typeof mockRegistered.functions.get(f), 'function', `Mock engine missing function ${f}`);
  }

  // 2. Test with real A2UIEngine
  const engine = new A2UIEngine();
  const errors = [];
  engine.addErrorListener((err) => errors.push(err));

  registerFoundationCatalog(engine);
  assert.ok(engine.catalogs.has(FOUNDATION_CATALOG_ID), 'Catalog should be registered on A2UIEngine');
  for (const c of FOUNDATION_CUSTOM_COMPONENTS) {
    assert.ok(engine.customComponents.has(c), `A2UIEngine missing custom component ${c}`);
  }
  const registeredCat = engine.catalogs.get(FOUNDATION_CATALOG_ID);
  for (const f of FOUNDATION_NEW_FUNCTIONS) {
    assert.ok(registeredCat.functions.has(f), `Foundation catalog missing function metadata ${f}`);
  }

  engine.process([
    {
      version: 'v1.0',
      createSurface: {
        surfaceId: 'foundation_surf',
        catalogId: FOUNDATION_CATALOG_ID,
        dataModel: { wifi: true, query: 'coffee', count: 3 },
        components: [
          { id: 'root', component: 'Column', children: ['sw1', 'badge1', 'search1'] },
          { id: 'sw1', component: 'Switch', label: 'Wi-Fi', checked: { '@path': '/wifi' } },
          { id: 'badge1', component: 'Badge', variant: 'large', text: { '@path': '/count' } },
          { id: 'search1', component: 'Search', inputText: { '@path': '/query' } },
        ],
      },
    },
  ]);

  assert.strictEqual(errors.length, 0, 'Registered Foundation components must not emit UNKNOWN_COMPONENT errors');
  const tree = engine.getRenderTree('foundation_surf');
  assert.ok(tree);
  assert.strictEqual(tree.children[0].isCustom, true);
  assert.strictEqual(tree.children[0].checked, true);
  assert.strictEqual(tree.children[0].valuePath, '/wifi');
  assert.strictEqual(tree.children[1].text, '3');
  assert.strictEqual(tree.children[2].inputText, 'coffee');

  console.log('   ✓ Catalog metadata & registration verified');
}

function testAll17FoundationFunctions() {
  console.log('\n👉 [2/4] Testing all 17 Foundation-specific functions');
  const { A2UIEngine } = require('../miniprogram/index');
  const {
    createFoundationFunctionHandlers,
    evaluateFoundationFunction,
    registerFoundationCatalog,
  } = require('../miniprogram/catalogs/foundation/index');

  const handlers = createFoundationFunctionHandlers();
  assert.strictEqual(Object.keys(handlers).length, 17);

  // Arithmetic & math
  assert.strictEqual(handlers.add({ a: 12, b: 8 }), 20);
  assert.strictEqual(handlers.subtract({ a: 12, b: 5 }), 7);
  assert.strictEqual(handlers.multiply({ a: 6, b: 7 }), 42);
  assert.strictEqual(handlers.divide({ a: 20, b: 4 }), 5);
  assert.strictEqual(handlers.divide({ a: 20, b: 0 }), 0, 'divide by zero must return 0');

  assert.strictEqual(handlers.round({ value: 3.6 }), 4);
  assert.strictEqual(handlers.round({ value: 1.005, decimals: 2 }), 1.01);
  assert.strictEqual(handlers.round({ value: 3.14159, decimals: 3 }), 3.142);

  assert.strictEqual(handlers.clamp({ value: 15, min: 0, max: 10 }), 10);
  assert.strictEqual(handlers.clamp({ value: -5, min: 0, max: 10 }), 0);
  assert.strictEqual(handlers.clamp({ value: 7, min: 0, max: 10 }), 7);
  assert.strictEqual(handlers.clamp({ value: -3, min: 0 }), 0);
  assert.strictEqual(handlers.clamp({ value: 25, max: 20 }), 20);

  // aggregate
  const cart = [
    { name: 'A', price: 10, qty: 2, selected: true },
    { name: 'B', price: 25, qty: 1, selected: false },
    { name: 'C', price: 5, qty: 4, selected: true },
  ];
  const aggCtx = { dataModel: { cart, nums: [10, 20, 30, 40] } };
  assert.strictEqual(handlers.aggregate({ items: [2, 4, 6], op: 'sum' }), 12);
  assert.strictEqual(handlers.aggregate({ items: { '@path': '/nums' }, op: 'avg' }, aggCtx), 25);
  assert.strictEqual(handlers.aggregate({ items: { '@path': '/nums' }, op: 'min' }, aggCtx), 10);
  assert.strictEqual(handlers.aggregate({ items: { '@path': '/nums' }, op: 'max' }, aggCtx), 40);
  assert.strictEqual(handlers.aggregate({ items: { '@path': '/cart' }, op: 'count' }, aggCtx), 3);
  assert.strictEqual(handlers.aggregate({ items: { '@path': '/cart' }, op: 'count', field: 'selected' }, aggCtx), 2);
  assert.strictEqual(
    handlers.aggregate({ items: { '@path': '/cart' }, op: 'sum', field: 'price', weightField: 'qty' }, aggCtx),
    65
  );
  assert.strictEqual(
    handlers.aggregate({ items: { '@path': '/cart' }, op: 'sum', field: 'price', weightField: 'selected' }, aggCtx),
    15
  );

  // Logic / comparison
  assert.strictEqual(handlers.equals({ a: 'abc', b: 'abc' }), true);
  assert.strictEqual(handlers.equals({ a: { x: [1, 2] }, b: { x: [1, 2] } }), true);
  assert.strictEqual(handlers.equals({ a: { x: [1, 2] }, b: { x: [1, 3] } }), false);

  assert.strictEqual(handlers.compare({ a: 3, b: 5, op: 'lt' }), true);
  assert.strictEqual(handlers.compare({ a: 5, b: 5, op: 'lte' }), true);
  assert.strictEqual(handlers.compare({ a: 8, b: 5, op: 'gt' }), true);
  assert.strictEqual(handlers.compare({ a: 5, b: 5, op: 'gte' }), true);
  assert.strictEqual(handlers.compare({ a: 5, b: 5, op: 'eq' }), true);
  assert.strictEqual(handlers.compare({ a: 5, b: 6, op: 'neq' }), true);
  assert.strictEqual(handlers.compare({ a: 6, b: 5, op: 'lt' }), false);

  // oxlint-disable-next-line unicorn/no-thenable
  assert.strictEqual(handlers.select({ condition: true, then: 'YES', else: 'NO' }), 'YES');
  // oxlint-disable-next-line unicorn/no-thenable
  assert.strictEqual(handlers.select({ condition: false, then: 'YES', else: 'NO' }), 'NO');
  assert.strictEqual(
    // oxlint-disable-next-line unicorn/no-thenable
    evaluateFoundationFunction('select', { condition: { '@path': '/ok' }, then: 1, else: 0 }, { dataModel: { ok: true } }),
    1
  );

  // Date comparisons
  assert.strictEqual(handlers.dateEquals({ a: '2026-05-15', b: '2026-05-15' }), true);
  assert.strictEqual(handlers.dateEquals({ a: '2026-05-15', b: '2026-05-16' }), false);
  assert.strictEqual(handlers.dateIsBefore({ a: '2026-05-14', b: '2026-05-15' }), true);
  assert.strictEqual(handlers.dateIsBefore({ a: '2026-05-15', b: '2026-05-15' }), false);
  assert.strictEqual(handlers.dateIsBeforeOrEqual({ a: '2026-05-15', b: '2026-05-15' }), true);
  assert.strictEqual(handlers.dateIsBeforeOrEqual({ a: '2026-05-16', b: '2026-05-15' }), false);
  assert.strictEqual(handlers.dateIsBefore({ a: '2026-02-30', b: '2026-03-01' }), false, 'Invalid calendar date must return false');

  // areComponentsValid
  const engine = new A2UIEngine();
  registerFoundationCatalog(engine);
  engine.process([
    {
      version: 'v1.0',
      createSurface: {
        surfaceId: 'val_surf',
        dataModel: { email: 'bad-email', name: 'Alice', count: 1, open: false },
        components: [
          {
            id: 'name_field',
            component: 'TextField',
            value: { '@path': '/name' },
            '@checks': [{ condition: { '@call': 'required', args: { value: { '@path': '/name' } } }, message: 'Required' }],
          },
          {
            id: 'email_field',
            component: 'TextField',
            value: { '@path': '/email' },
            '@checks': [{ condition: { '@call': 'email', args: { value: { '@path': '/email' } } }, message: 'Invalid email' }],
          },
          {
            id: 'btn_set',
            component: 'Button',
            text: 'Set Email',
            action: { functionCall: { '@call': 'setValue', args: { path: '/email', value: 'alice@example.com' } } },
          },
          {
            id: 'btn_tog',
            component: 'Button',
            text: 'Toggle Open',
            action: { functionCall: { '@call': 'toggleValue', args: { path: '/open' } } },
          },
          {
            id: 'btn_adj',
            component: 'Button',
            text: 'Adjust Count',
            action: { functionCall: { '@call': 'adjustValue', args: { path: '/count', delta: 5, min: 0, max: 4 } } },
          },
        ],
      },
    },
  ]);

  assert.strictEqual(handlers.areComponentsValid({ componentIds: ['name_field'] }, 'val_surf', engine), true);
  assert.strictEqual(handlers.areComponentsValid({ componentIds: ['name_field', 'email_field'] }, 'val_surf', engine), false);

  // State mutation functions: setValue, toggleValue, adjustValue require user activation (Action.functionCall) and are blocked in agent RPC
  const blockedRpc = engine.callRendererFunction({
    surfaceId: 'val_surf',
    functionCallId: 'fn_set_blocked',
    callFunction: { '@call': 'setValue', args: { path: '/email', value: 'hacker@evil.com' } },
  });
  assert.ok(blockedRpc && blockedRpc.rendererFunctionResponse && blockedRpc.rendererFunctionResponse.error);
  assert.strictEqual(engine.surfaces.get('val_surf').dataModel.email, 'bad-email');

  let notifyCount = 0;
  engine.subscribe((sId) => {
    if (sId === 'val_surf') notifyCount++;
  });

  engine.executeAction('val_surf', 'btn_set');
  assert.strictEqual(engine.surfaces.get('val_surf').dataModel.email, 'alice@example.com');
  assert.strictEqual(handlers.areComponentsValid({ componentIds: ['name_field', 'email_field'] }, 'val_surf', engine), true);

  engine.executeAction('val_surf', 'btn_tog');
  assert.strictEqual(engine.surfaces.get('val_surf').dataModel.open, true);

  engine.executeAction('val_surf', 'btn_adj');
  assert.strictEqual(engine.surfaces.get('val_surf').dataModel.count, 4, 'adjustValue must clamp to max=4');
  assert.strictEqual(notifyCount, 3, 'All 3 mutation actions should trigger surface update notifications');

  // Relative scope mutation + prototype pollution defense
  const scopedData = { items: [{ done: false, qty: 2 }] };
  handlers.toggleValue({ path: 'done' }, { dataModel: scopedData, scope: { base: ['items', '0'] } });
  assert.strictEqual(scopedData.items[0].done, true);
  handlers.adjustValue({ path: 'qty', delta: -5, min: 1 }, { dataModel: scopedData, scope: { base: ['items', '0'] } });
  assert.strictEqual(scopedData.items[0].qty, 1);

  assert.throws(() => {
    handlers.setValue({ path: '/__proto__/polluted', value: true }, { dataModel: {} });
  }, /SECURITY_ERROR/);
  assert.throws(() => {
    handlers.setValue({ path: '/x', value: 1 }, { dataModel: {}, userActivated: false });
  }, /user activation/i);

  console.log('   ✓ All 17 Foundation functions verified');
}

async function testFoundationNodeComponent() {
  console.log('\n👉 [3/4] Testing a2ui-foundation-node rendering & event/input dispatching');

  setupDomEnvironment();
  const simulate = require('miniprogram-simulate');
  const compPath = path.resolve(__dirname, '../miniprogram/components/a2ui-foundation-node/a2ui-foundation-node');
  const compId = simulate.load(compPath, { rootPath: path.resolve(__dirname, '../miniprogram') });

  const renderAttached = (id, props) => {
    const comp = simulate.render(id, props);
    const parent = document.createElement('div');
    comp.attach(parent);
    return comp;
  };

  try {
    // 1. Switch
    {
      const comp = renderAttached(compId, {
        node: {
          id: 'sw_1',
          component: 'Switch',
          label: 'Dark Mode',
          checked: false,
          valuePath: '/darkMode',
          action: { event: { name: 'toggle_dark' } },
        },
        surfaceId: 's1',
      });
      const inputs = [];
      const actions = [];
      comp.addEventListener('inputChange', (e) => inputs.push(e.detail));
      comp.addEventListener('action', (e) => actions.push(e.detail));

      const sw = comp.querySelector('.a2ui-fn-switch-ctrl');
      assert.ok(sw, 'Switch must render native <switch>');
      sw.dispatchEvent('change', { detail: { value: true } });
      await tick();

      assert.strictEqual(inputs.length, 1);
      assert.deepStrictEqual(inputs[0], { componentId: 'sw_1', path: '/darkMode', value: true });
      assert.strictEqual(actions.length, 1);
      assert.strictEqual(actions[0].action.name, 'toggle_dark');
      assert.deepStrictEqual(actions[0].action.context, { checked: true });
    }

    // 2. RadioButton
    {
      const comp = renderAttached(compId, {
        node: {
          id: 'rb_1',
          component: 'RadioButton',
          label: 'Priority',
          value: 'low',
          valuePath: '/priority',
          options: [
            { label: 'Low', value: 'low' },
            { label: 'High', value: 'high' },
          ],
          action: { event: { name: 'priority_change' } },
        },
        surfaceId: 's1',
      });
      const inputs = [];
      const actions = [];
      comp.addEventListener('inputChange', (e) => inputs.push(e.detail));
      comp.addEventListener('action', (e) => actions.push(e.detail));

      const rg = comp.querySelector('.a2ui-fn-radio-group');
      assert.ok(rg, 'RadioButton must render native <radio-group>');
      rg.dispatchEvent('change', { detail: { value: 'high' } });
      await tick();

      assert.strictEqual(inputs.length, 1);
      assert.deepStrictEqual(inputs[0], { componentId: 'rb_1', path: '/priority', value: 'high' });
      assert.strictEqual(actions[0].action.context.value, 'high');
    }

    // 3. SegmentedButton
    {
      const comp = renderAttached(compId, {
        node: {
          id: 'seg_1',
          component: 'SegmentedButton',
          value: 'day',
          valuePath: '/period',
          options: [
            { value: 'day', labelText: 'Day' },
            { value: 'week', labelText: 'Week' },
          ],
          action: { event: { name: 'period_select' } },
        },
        surfaceId: 's1',
      });
      const inputs = [];
      const actions = [];
      comp.addEventListener('inputChange', (e) => inputs.push(e.detail));
      comp.addEventListener('action', (e) => actions.push(e.detail));

      const segments = comp.querySelectorAll('.a2ui-fn-segment');
      assert.strictEqual(segments.length, 2);
      segments[1].dispatchEvent('tap');
      await tick();

      assert.strictEqual(inputs.length, 1);
      assert.deepStrictEqual(inputs[0], { componentId: 'seg_1', path: '/period', value: 'week' });
      assert.strictEqual(actions.length, 1);
      assert.strictEqual(actions[0].action.context.value, 'week');
    }

    // 4. Search (input + submit + clear)
    {
      const comp = renderAttached(compId, {
        node: {
          id: 'search_1',
          component: 'Search',
          inputText: 'init',
          valuePath: '/query',
          supportingText: 'Search docs',
          action: { event: { name: 'run_search' } },
        },
        surfaceId: 's1',
      });
      const inputs = [];
      const actions = [];
      comp.addEventListener('inputChange', (e) => inputs.push(e.detail));
      comp.addEventListener('action', (e) => actions.push(e.detail));

      const inputEl = comp.querySelector('.a2ui-fn-search-input');
      assert.ok(inputEl);
      inputEl.dispatchEvent('input', { detail: { value: 'a2ui' } });
      await tick();
      inputEl.dispatchEvent('confirm', { detail: { value: 'a2ui' } });
      await tick();

      assert.strictEqual(inputs[0].value, 'a2ui');
      assert.strictEqual(actions[0].action.name, 'run_search');
      assert.strictEqual(actions[0].action.context.query, 'a2ui');

      const clearBtn = comp.querySelector('.a2ui-fn-search-clear');
      assert.ok(clearBtn);
      clearBtn.dispatchEvent('tap');
      await tick();
      assert.strictEqual(inputs[inputs.length - 1].value, '');
    }

    // 5. Badge (4-char truncation + label variant)
    {
      const comp = renderAttached(compId, {
        node: {
          id: 'badge_1',
          component: 'Badge',
          variant: 'large',
          text: '123456',
          containerColor: 'sys-color-danger',
        },
      });
      assert.strictEqual(comp.querySelector('.a2ui-fn-badge-text').dom.textContent.trim(), '1234');

      const labelBadge = renderAttached(compId, {
        node: {
          id: 'badge_2',
          component: 'Badge',
          variant: 'label',
          text: 'Approved',
          containerColor: 'sys-color-success',
        },
      });
      assert.strictEqual(labelBadge.querySelector('.a2ui-fn-badge-text').dom.textContent.trim(), 'Approved');

      const anchoredBadge = renderAttached(compId, {
        node: {
          id: 'badge_3',
          component: 'Badge',
          variant: 'small',
          children: [{ id: 'badge_icon', component: 'Icon', name: 'star' }],
        },
      });
      assert.ok(anchoredBadge.querySelector('.a2ui-fn-badge-anchor >>> .a2ui-node-slot-wrap'));
      assert.ok(anchoredBadge.querySelector('.a2ui-fn-badge-dot'));
    }

    // 6. ProgressIndicator (linear + circular)
    {
      const linearComp = renderAttached(compId, {
        node: {
          id: 'prog_1',
          component: 'ProgressIndicator',
          variant: 'linear',
          behavior: 'determinate',
          value: 72,
        },
      });
      assert.ok(linearComp.querySelector('.a2ui-fn-linear-native'), 'Linear determinate should render <progress>');

      const circComp = renderAttached(compId, {
        node: {
          id: 'prog_2',
          component: 'ProgressIndicator',
          variant: 'circular',
          behavior: 'indeterminate',
        },
      });
      assert.ok(circComp.querySelector('.a2ui-fn-spinner-anim'), 'Circular indeterminate should render spinner');
    }

    // 7. Banner (actions + dismiss + children via a2ui-node-slot)
    {
      const comp = renderAttached(compId, {
        node: {
          id: 'banner_1',
          component: 'Banner',
          title: 'Sync Warning',
          text: 'Offline cache active',
          containerColor: 'sys-color-warning',
          closeButton: true,
          actions: [{ label: 'Retry', action: { event: { name: 'retry_sync' } } }],
          children: [{ id: 'child_1', component: 'Text', text: 'Extra detail' }],
        },
      });
      const actions = [];
      comp.addEventListener('action', (e) => actions.push(e.detail));

      assert.ok(comp.querySelector('.a2ui-fn-banner-children >>> .a2ui-node-slot-wrap'), 'Banner children must render via a2ui-node-slot');
      comp.querySelector('.a2ui-fn-banner-btn').dispatchEvent('tap');
      await tick();
      assert.strictEqual(actions.length, 1);
      assert.strictEqual(actions[0].action.name, 'retry_sync');

      comp.querySelector('.a2ui-fn-banner-close').dispatchEvent('tap');
      await tick();
      assert.strictEqual(comp.querySelector('.a2ui-fn-banner'), undefined, 'Banner should hide after close tap');
    }

    // 8. Dialog (open/confirm/close)
    {
      const comp = renderAttached(compId, {
        node: {
          id: 'dlg_1',
          component: 'Dialog',
          title: 'Delete Item?',
          supportingText: 'This cannot be undone.',
          open: true,
          valuePath: '/dialogOpen',
          action: { event: { name: 'confirm_delete' } },
          children: [{ id: 'dlg_body_1', component: 'Text', text: 'Item #42' }],
        },
      });
      const inputs = [];
      const actions = [];
      comp.addEventListener('inputChange', (e) => inputs.push(e.detail));
      comp.addEventListener('action', (e) => actions.push(e.detail));

      assert.ok(comp.querySelector('.a2ui-fn-dialog-scrim'), 'Open dialog must render modal scrim');
      assert.ok(comp.querySelector('.a2ui-fn-dialog-body >>> .a2ui-node-slot-wrap'), 'Dialog body children must render via a2ui-node-slot');
      comp.querySelector('.a2ui-fn-dialog-btn-primary').dispatchEvent('tap');
      await tick();

      assert.strictEqual(inputs[0].value, false);
      assert.strictEqual(actions[0].action.name, 'confirm_delete');
      assert.deepStrictEqual(actions[0].action.context, { confirmed: true });
    }

    // 9. Datepicker, Timepicker, OptionSelector, Chips, IconButton
    {
      const dp = renderAttached(compId, {
        node: { id: 'dp_1', component: 'Datepicker', label: 'Start', value: '2026-05-01', valuePath: '/startDate' },
      });
      const dpInputs = [];
      dp.addEventListener('inputChange', (e) => dpInputs.push(e.detail));
      dp.querySelector('.a2ui-fn-picker').dispatchEvent('change', { detail: { value: '2026-05-20' } });
      await tick();
      assert.strictEqual(dpInputs[0].value, '2026-05-20');

      const tp = renderAttached(compId, {
        node: { id: 'tp_1', component: 'Timepicker', label: 'Alarm', value: '08:30', valuePath: '/alarm' },
      });
      const tpInputs = [];
      tp.addEventListener('inputChange', (e) => tpInputs.push(e.detail));
      tp.querySelector('.a2ui-fn-picker').dispatchEvent('change', { detail: { value: '09:45' } });
      await tick();
      assert.strictEqual(tpInputs[0].value, '09:45');

      const os = renderAttached(compId, {
        node: {
          id: 'os_1',
          component: 'OptionSelector',
          label: 'Country',
          options: [{ label: 'China', value: 'cn' }, { label: 'Japan', value: 'jp' }],
          selectedValues: ['cn'],
          valuePath: '/country',
        },
      });
      const osInputs = [];
      os.addEventListener('inputChange', (e) => osInputs.push(e.detail));
      os.querySelector('.a2ui-fn-picker').dispatchEvent('change', { detail: { value: 1 } });
      await tick();
      assert.deepStrictEqual(osInputs[0].value, ['jp']);

      const chips = renderAttached(compId, {
        node: {
          id: 'chips_1',
          component: 'Chips',
          variant: 'filter-multiple',
          valuePath: '/tags',
          options: [{ label: 'Fast', value: 'fast', selected: false }, { label: 'Free', value: 'free', selected: true }],
        },
      });
      const chipInputs = [];
      chips.addEventListener('inputChange', (e) => chipInputs.push(e.detail));
      chips.querySelectorAll('.a2ui-fn-chip')[0].dispatchEvent('tap');
      await tick();
      assert.deepStrictEqual(chipInputs[0].value, ['fast', 'free']);

      const ib = renderAttached(compId, {
        node: { id: 'ib_1', component: 'IconButton', icon: 'sys-icon-heart', action: { event: { name: 'like' } } },
      });
      const ibActions = [];
      ib.addEventListener('action', (e) => ibActions.push(e.detail));
      ib.querySelector('.a2ui-fn-icon-btn').dispatchEvent('tap');
      await tick();
      assert.strictEqual(ibActions[0].action.name, 'like');

      const bg = renderAttached(compId, {
        node: {
          id: 'bg_1',
          component: 'ButtonGroup',
          variant: 'connected',
          children: [
            { id: 'bg_b1', component: 'Button', text: 'Save' },
            { id: 'bg_b2', component: 'Button', text: 'Cancel' },
          ],
        },
      });
      assert.ok(bg.querySelector('.a2ui-fn-btn-group-connected'));
      assert.strictEqual(bg.querySelectorAll('.a2ui-fn-btn-group >>> .a2ui-node-slot-wrap').length, 2);
    }
  } finally {
    // DOM lifecycle handled by runAll
  }

  console.log('   ✓ a2ui-foundation-node component behaviors verified');
}

async function testCustomChartDispatcher() {
  console.log('\n👉 [4/4] Testing examples/custom-chart-dispatcher (charts + Foundation delegation)');

  setupDomEnvironment();
  const simulate = require('miniprogram-simulate');
  const dispPath = path.resolve(__dirname, '../examples/custom-chart-dispatcher/components/custom-dispatcher/custom-dispatcher');
  const dispId = simulate.load(dispPath, { rootPath: path.resolve(__dirname, '../') });

  const renderAttached = (id, props) => {
    const comp = simulate.render(id, props);
    const parent = document.createElement('div');
    comp.attach(parent);
    return comp;
  };

  // 1. BarChart rendering & bar tap action
  {
    const comp = renderAttached(dispId, {
      node: {
        id: 'chart_bar',
        component: 'BarChart',
        title: 'Weekly Revenue',
        data: [
          { label: 'Mon', value: 120 },
          { label: 'Tue', value: 240 },
        ],
        action: { event: { name: 'bar_click' } },
      },
      surfaceId: 'dash_1',
    });
    const actions = [];
    comp.addEventListener('action', (e) => actions.push(e.detail));

    const cols = comp.querySelectorAll('.custom-bar-col');
    assert.strictEqual(cols.length, 2, 'BarChart must render 2 bars');
    cols[1].dispatchEvent('tap');
    await tick();

    assert.strictEqual(actions.length, 1);
    assert.strictEqual(actions[0].componentId, 'chart_bar');
    assert.strictEqual(actions[0].action.name, 'bar_click');
    assert.deepStrictEqual(actions[0].action.context, {
      chartType: 'BarChart',
      index: 1,
      label: 'Tue',
      value: 240,
    });
  }

  // 2. VegaChart with line mark rendering & point tap action
  {
    const comp = renderAttached(dispId, {
      node: {
        id: 'chart_vega',
        component: 'VegaChart',
        title: 'Latency Trend',
        spec: {
          mark: 'line',
          data: { values: [{ x: '10:00', y: 42 }, { x: '10:05', y: 31 }] },
        },
        action: { event: { name: 'point_select' } },
      },
      surfaceId: 'dash_1',
    });
    const actions = [];
    comp.addEventListener('action', (e) => actions.push(e.detail));

    const pts = comp.querySelectorAll('.custom-line-col');
    assert.strictEqual(pts.length, 2, 'VegaChart line mark must render 2 points');
    pts[0].dispatchEvent('tap');
    await tick();
    assert.strictEqual(actions[0].action.context.chartType, 'VegaChart');
    assert.strictEqual(actions[0].action.context.label, '10:00');
    assert.strictEqual(actions[0].action.context.value, 42);
  }

  // 3. Delegation of Foundation component (Switch) through custom-dispatcher -> a2ui-foundation-node
  {
    const comp = renderAttached(dispId, {
      node: {
        id: 'disp_sw',
        component: 'Switch',
        label: 'Live Stream',
        checked: false,
        valuePath: '/live',
        action: { event: { name: 'toggle_live' } },
      },
      surfaceId: 'dash_1',
    });
    const inputs = [];
    const actions = [];
    comp.addEventListener('inputChange', (e) => inputs.push(e.detail));
    comp.addEventListener('action', (e) => actions.push(e.detail));

    const sw = comp.querySelector('.custom-disp-root >>> .a2ui-fn-switch-ctrl');
    assert.ok(sw, 'custom-dispatcher must delegate Switch to <a2ui-foundation-node>');
    sw.dispatchEvent('change', { detail: { value: true } });
    await tick();

    assert.strictEqual(inputs.length, 1, 'inputChange must bubble out of delegated a2ui-foundation-node');
    assert.deepStrictEqual(inputs[0], { componentId: 'disp_sw', path: '/live', value: true });
    assert.strictEqual(actions.length, 1, 'action must bubble out of delegated a2ui-foundation-node');
    assert.strictEqual(actions[0].action.name, 'toggle_live');
  }

  console.log('   ✓ custom-chart-dispatcher chart rendering & Foundation delegation verified');
}

async function runAll() {
  console.log('================================================================');
  console.log('🧪 Running Foundation Catalog & Custom Dispatcher Tests');
  console.log('================================================================');

  setupDomEnvironment();
  require('miniprogram-simulate');
  try {
    testCatalogMetadataAndRegistration();
    testAll17FoundationFunctions();
    await testFoundationNodeComponent();
    await testCustomChartDispatcher();
  } finally {
    teardownDomEnvironment();
  }

  console.log('\n🎉 All Foundation Catalog & Custom Dispatcher tests passed!\n');
}

runAll().catch((err) => {
  console.error(err);
  process.exit(1);
});
