const assert = require('assert');
const fs = require('fs');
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
const { A2UIEngine, ErrorCodes } = require('../miniprogram/index');
const { evaluateFunction, isPathBinding } = require('../miniprogram/core/data-model');
const { hasMarkdown, parseMarkdown } = require('../miniprogram/core/markdown');
const { computeDateTimeValue } = require('../miniprogram/core/a2ui-node-events-behavior');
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

async function run() {
  console.log('================================================================');
  console.log('🧪 Round 3 Security, Normalization & Neighbor Regression Tests');
  console.log('================================================================\n');

  await check('1. Property eval blocks agent-only and requiresUserActivation functions under strictCatalog', () => {
    const engine = new A2UIEngine({ strictCatalog: true });
    let agentFnCalls = 0;
    let actFnCalls = 0;
    engine.addCatalog('cat_sec', {
      protocolVersion: '1.0',
      components: ['Text'],
      functions: [
        { name: 'agentOnlyFn', allowedCallers: ['agent'] },
        { name: 'needsActFn', allowedCallers: ['renderer'], requiresUserActivation: true },
      ],
      functionHandlers: {
        agentOnlyFn: () => { agentFnCalls++; return 'SECRET'; },
        needsActFn: () => { actFnCalls++; return 'ACTIVATED'; },
      },
    });
    engine.process({
      version: '1.0',
      createSurface: {
        surfaceId: 's_prop_auth',
        catalogId: 'cat_sec',
        components: [
          { id: 'root', component: 'Column', children: ['t1', 't2', 't3'] },
          { id: 't1', component: 'Text', text: { '@call': 'agentOnlyFn' } },
          { id: 't2', component: 'Text', text: { '@call': 'needsActFn' } },
          { id: 't3', component: 'Text', text: '${agentOnlyFn()}' },
        ],
      },
    });
    const tree = engine.getRenderTree('s_prop_auth');
    assert.ok(tree);
    assert.strictEqual(agentFnCalls, 0);
    assert.strictEqual(actFnCalls, 0);
  });

  await check('2. strictCatalog RPC verifies actual catalog ownership, version, and blocks nested @catalogId smuggling', () => {
    const engine = new A2UIEngine({ strictCatalog: true });
    let ranWrong = 0;
    engine.addCatalog('cat_v1', {
      protocolVersion: '1.0',
      functions: [{ name: 'okRpc', allowedCallers: ['agent'] }],
    });
    engine.addCatalog('cat_v09', {
      protocolVersion: '0.9',
      functions: [{ name: 'v09Fn', allowedCallers: ['agent'] }],
      functionHandlers: { v09Fn: () => { ranWrong++; return 'v09'; } },
    });
    engine.addCatalog('cat_other', {
      protocolVersion: '1.0',
      functions: [{ name: 'secretRendererFn', allowedCallers: ['renderer'] }],
    });
    engine.registerRendererFunction('okRpc', (args) => args);
    engine.registerRendererFunction('undeclaredFn', () => { ranWrong++; return 'bad'; });

    engine.process({
      version: '1.0',
      createSurface: { surfaceId: 's_rpc', catalogId: 'cat_v1' },
    });

    // Undeclared RPC in strict catalog rejected
    const errUndeclared = engine.callRendererFunction({
      surfaceId: 's_rpc',
      functionCallId: 'c1',
      callFunction: { '@call': 'undeclaredFn' },
    });
    assert.strictEqual(errUndeclared.rendererFunctionResponse.error.code, ErrorCodes.INVALID_FUNCTION_CALL);

    // Explicit wrong catalog rejected even for declared function
    const errWrongCat = engine.callRendererFunction({
      surfaceId: 's_rpc',
      functionCallId: 'c2',
      callFunction: { '@call': 'okRpc', '@catalogId': 'cat_other' },
    });
    assert.strictEqual(errWrongCat.rendererFunctionResponse.error.code, ErrorCodes.INVALID_FUNCTION_CALL);

    // Version mismatch catalog rejected
    const errVersion = engine.callRendererFunction({
      surfaceId: 's_rpc',
      functionCallId: 'c3',
      callFunction: { '@call': 'v09Fn', '@catalogId': 'cat_v09' },
    });
    assert.strictEqual(errVersion.rendererFunctionResponse.error.code, ErrorCodes.INVALID_FUNCTION_CALL);

    // Nested @call smuggling unknown catalog in args rejected
    const errNestedSmuggle = engine.callRendererFunction({
      surfaceId: 's_rpc',
      functionCallId: 'c4',
      callFunction: {
        '@call': 'okRpc',
        args: { bad: { '@call': 'v09Fn', '@catalogId': 'unknown_cat' } },
      },
    });
    assert.strictEqual(errNestedSmuggle.rendererFunctionResponse.error.code, ErrorCodes.INVALID_FUNCTION_CALL);
    assert.strictEqual(ranWrong, 0);
  });

  await check('3. Interpolation args do not re-evaluate model strings/objects as expressions', () => {
    const engine = new A2UIEngine();
    let probeCalls = 0;
    engine.registerFunction('probe', () => { probeCalls++; return 'PWNED'; });
    engine.registerFunction('echo', (args) => JSON.stringify(args.v));

    engine.process({
      createSurface: {
        surfaceId: 's_interp_once',
        dataModel: {
          userStr: '${probe()}',
          userObj: { '@call': 'probe' },
        },
        components: [
          { id: 'root', component: 'Column', children: ['t1', 't2'] },
          { id: 't1', component: 'Text', text: '${formatString(value: /userStr)}' },
          { id: 't2', component: 'Text', text: '${echo(v: /userObj)}' },
        ],
      },
    });
    const tree = engine.getRenderTree('s_interp_once');
    assert.strictEqual(tree.children[0].text, '${probe()}');
    assert.strictEqual(tree.children[1].text, '{"@call":"probe"}');
    assert.strictEqual(probeCalls, 0);
  });

  await check('4. evaluateFunction ignores __proto__ keys in args without mutating prototype', () => {
    const maliciousArgs = JSON.parse('{"__proto__":{"pollutedProp":"evil"},"value":"ok"}');
    let observedPolluted;
    const res = evaluateFunction('customEcho', maliciousArgs, {}, null, {
      customFunctions: {
        customEcho: (args) => {
          observedPolluted = args.pollutedProp;
          return args.value;
        },
      },
    });
    assert.strictEqual(res, 'ok');
    assert.strictEqual(observedPolluted, undefined);
    assert.strictEqual(({}).pollutedProp, undefined);
  });

  await check('5. Invalid @path bindings do not produce root "/" valuePath or wipe dataModel', () => {
    assert.strictEqual(isPathBinding({ '@path': null }), false);
    assert.strictEqual(isPathBinding({ '@path': 123 }), false);
    assert.strictEqual(isPathBinding({ path: {} }), false);

    const engine = new A2UIEngine();
    engine.process({
      createSurface: {
        surfaceId: 's_bad_ptr',
        dataModel: { safe: 'keep_me' },
        components: [
          { id: 'root', component: 'Column', children: ['tf1', 'tf2', 'tf3'] },
          { id: 'tf1', component: 'TextField', value: { '@path': null } },
          { id: 'tf2', component: 'TextField', value: { '@path': 123 } },
          { id: 'tf3', component: 'TextField', value: { '@path': '' } },
        ],
      },
    });
    const tree = engine.getRenderTree('s_bad_ptr');
    assert.strictEqual(tree.children[0].valuePath, undefined);
    assert.strictEqual(tree.children[1].valuePath, undefined);
    assert.strictEqual(tree.children[2].valuePath, undefined);
  });

  await check('6. Message envelope version populates surface.protocolVersion for strictCatalog checks', () => {
    const engine = new A2UIEngine({ strictCatalog: true });
    const errors = [];
    engine.onError((e) => errors.push(e));
    engine.addCatalog('cat_09', { protocolVersion: '0.9', components: ['Text'] });
    engine.process([
      {
        version: '1.0',
        createSurface: {
          surfaceId: 's_env_ver',
          components: [{ id: 'root', component: 'Text', '@catalogId': 'cat_09', text: 'Nope' }],
        },
      },
    ]);
    assert.strictEqual(engine.surfaces.get('s_env_ver').protocolVersion, '1.0');
    assert.ok(errors.some((e) => e.error && String(e.error.message).includes('Incompatible')));
  });

  await check('7. Nested throwing RPC arg does not trap functionCallId in inFlightFunctionCalls', () => {
    const engine = new A2UIEngine();
    engine.registerRendererFunction('okFn', (a) => a);
    engine.registerFunction('boomFn', () => { throw new Error('arg exploded'); });
    const outbounds = [];
    engine.addOutboundListener((m) => outbounds.push(m));
    engine.process({ createSurface: { surfaceId: 's_throw_arg', dataModel: {} } });

    const resp = engine.callRendererFunction({
      surfaceId: 's_throw_arg',
      functionCallId: 'fc_boom',
      callFunction: { '@call': 'okFn', args: { x: { '@call': 'boomFn' } } },
    });
    assert.strictEqual(engine.inFlightFunctionCalls.size, 0);
    assert.ok(resp && resp.rendererFunctionResponse && resp.rendererFunctionResponse.error);
    assert.strictEqual(outbounds.length, 1);
  });

  await check('8. Foundation Chips/Banner/Dialog item action functionCall stays deferred until tap', () => {
    const engine = new A2UIEngine({ strictCatalog: true });
    registerFoundationCatalog(engine);
    let pickedCount = 0;
    engine.addCatalog('cat_fx', {
      protocolVersion: '1.0',
      functions: [{ name: 'pickItem', allowedCallers: ['renderer'], requiresUserActivation: true }],
      functionHandlers: {
        pickItem: (args) => { pickedCount++; return args.item; },
      },
    });
    engine.process({
      version: '1.0',
      createSurface: {
        surfaceId: 's_act_item',
        catalogId: FOUNDATION_CATALOG_ID,
        catalogIds: ['cat_fx'],
        components: [
          {
            id: 'root',
            component: 'Banner',
            message: 'Notice',
            actions: [
              {
                label: 'Run',
                action: { functionCall: { '@call': 'pickItem', '@catalogId': 'cat_fx', args: { item: 'one' } } },
              },
            ],
          },
        ],
      },
    });
    const tree = engine.getRenderTree('s_act_item');
    assert.strictEqual(pickedCount, 0, 'Render must not invoke Banner item functionCall');
    assert.ok(tree.actions[0].action.functionCall, 'Render tree must preserve action.functionCall');

    const prevNextTick = global.wx && global.wx.nextTick;
    if (!global.wx) global.wx = {};
    global.wx.nextTick = (fn) => setTimeout(fn, 15);
    const surfId = simulate.load(SURFACE_PATH, { rootPath: ROOT_MP_PATH });
    const surf = simulate.render(surfId, { surfaceId: 's_act_item' });
    surf.attach(document.createElement('div'));
    try {
      surf.instance.setEngine(engine);
      surf.instance.onCustomAction({
        detail: {
          componentId: 'root',
          useComponentAction: true,
          actionOverride: tree.actions[0].action,
        },
      });
      assert.strictEqual(pickedCount, 1, 'Tap must execute item functionCall with user activation');
    } finally {
      surf.detach();
      if (prevNextTick) global.wx.nextTick = prevNextTick;
    }
  });

  await check('9. Markdown parser handles long unclosed bracket sequences in linear time', () => {
    const hostile = '['.repeat(30000);
    const start = Date.now();
    assert.strictEqual(hasMarkdown(hostile), false);
    const html = parseMarkdown(hostile);
    const elapsed = Date.now() - start;
    assert.ok(html.includes(hostile));
    assert.ok(elapsed < 100, `Expected linear runtime <100ms, got ${elapsed}ms`);
  });

  await check('10. addCatalog compatibleCatalogIds works regardless of registration order', () => {
    const engine = new A2UIEngine({ strictCatalog: true });
    engine.addCatalog('base_cat', { protocolVersion: '1.0', components: ['Column', 'Text'] });
    // Register compatible extension BEFORE createSurface
    engine.addCatalog('ext_cat', { compatibleCatalogIds: ['base_cat'], components: ['ExtraWidget'] });
    engine.process({
      version: '1.0',
      createSurface: {
        surfaceId: 's_compat',
        catalogId: 'base_cat',
        components: [{ id: 'root', component: 'ExtraWidget', label: 'Ok' }],
      },
    });
    const tree = engine.getRenderTree('s_compat');
    assert.ok(tree && tree.component === 'ExtraWidget');
  });

  await check('11. Cross-day DateTimeInput omits inverted time bounds on middle day and clamps boundary switch', () => {
    const engine = new A2UIEngine();
    engine.process({
      createSurface: {
        surfaceId: 's_dt',
        dataModel: { dt: '2026-05-16T12:00:00' },
        components: [
          {
            id: 'root',
            component: 'DateTimeInput',
            enableDate: true,
            enableTime: true,
            value: { '@path': '/dt' },
            min: '2026-05-15T18:00:00',
            max: '2026-05-17T09:00:00',
          },
        ],
      },
    });
    const tree = engine.getRenderTree('s_dt');
    assert.strictEqual(tree.dateValue, '2026-05-16');
    assert.strictEqual(tree.minTime, '');
    assert.strictEqual(tree.maxTime, '');

    // Switching date to maxDate 2026-05-17 while time was 12:00 must clamp time to 09:00
    const clampedIso = computeDateTimeValue(tree, 'date', '2026-05-17');
    const clampedDt = new Date(clampedIso);
    assert.strictEqual(clampedDt.getFullYear(), 2026);
    assert.strictEqual(clampedDt.getMonth(), 4);
    assert.strictEqual(clampedDt.getDate(), 17);
    assert.strictEqual(clampedDt.getHours(), 9);
    assert.strictEqual(clampedDt.getMinutes(), 0);
  });

  await check('12. SegmentedButton & OptionSelector bind array node.value cleanly without "a,b" join', () => {
    const fnId = simulate.load(FOUNDATION_PATH, { rootPath: ROOT_MP_PATH });
    const comp = simulate.render(fnId, {
      surfaceId: 's_multi',
      node: {
        id: 'opt_1',
        component: 'OptionSelector',
        variant: 'multiple',
        value: ['a', 'b'],
        options: [
          { label: 'Opt A', value: 'a' },
          { label: 'Opt B', value: 'b' },
          { label: 'Opt C', value: 'c' },
        ],
      },
    });
    comp.attach(document.createElement('div'));
    assert.deepStrictEqual(comp.data.selectedValues, ['a', 'b']);
    assert.strictEqual(comp.data.normalizedOptions[0].selected, true);
    assert.strictEqual(comp.data.normalizedOptions[1].selected, true);
    assert.strictEqual(comp.data.normalizedOptions[2].selected, false);

    comp.setData({
      node: {
        id: 'seg_1',
        component: 'SegmentedButton',
        multiSelect: true,
        value: ['a', 'b'],
        options: ['a', 'b', 'c'],
      },
    });
    assert.deepStrictEqual(comp.data.selectedValues, ['a', 'b']);
  });

  await check('13. Range Datepicker literal start + bound endDate does not overwrite /end when start changes', () => {
    const engine = new A2UIEngine();
    registerFoundationCatalog(engine);
    engine.process({
      createSurface: {
        surfaceId: 's_dp',
        catalogId: FOUNDATION_CATALOG_ID,
        dataModel: { end: '2026-05-20' },
        components: [
          {
            id: 'root',
            component: 'Datepicker',
            variant: 'range',
            value: '2026-05-01',
            endDate: { '@path': '/end' },
          },
        ],
      },
    });
    const tree = engine.getRenderTree('s_dp');
    assert.strictEqual(tree.valuePath, undefined);
    assert.strictEqual(tree.boundPaths.endDate, '/end');

    const fnId = simulate.load(FOUNDATION_PATH, { rootPath: ROOT_MP_PATH });
    const comp = simulate.render(fnId, { surfaceId: 's_dp', node: tree });
    comp.attach(document.createElement('div'));
    const inputs = [];
    comp.addEventListener('inputChange', (e) => inputs.push(e.detail));
    comp.instance.onDateChange({ detail: { value: '2026-05-05' } });
    assert.strictEqual(inputs.length, 0, 'Unbound start date must not write endDate path');
  });

  await check('14. Triggerless Dialog with open: true renders contentNode in dialogBodyChildren', () => {
    const engine = new A2UIEngine();
    registerFoundationCatalog(engine);
    engine.process({
      createSurface: {
        surfaceId: 's_dlg',
        catalogId: FOUNDATION_CATALOG_ID,
        components: [
          { id: 'root', component: 'Dialog', title: 'Confirm', open: true, content: 'dlg_body' },
          { id: 'dlg_body', component: 'Text', text: 'Body inside contentNode' },
        ],
      },
    });
    const tree = engine.getRenderTree('s_dlg');
    const fnId = simulate.load(FOUNDATION_PATH, { rootPath: ROOT_MP_PATH });
    const comp = simulate.render(fnId, { surfaceId: 's_dlg', node: tree });
    comp.attach(document.createElement('div'));
    assert.strictEqual(comp.data.dialogOpen, true);
    assert.strictEqual(comp.data.dialogBodyChildren.length, 1);
    assert.strictEqual(comp.data.dialogBodyChildren[0].text, 'Body inside contentNode');
  });

  await check('15. Disabled Search blocks input, compositionend, submit, and clear', () => {
    const fnId = simulate.load(FOUNDATION_PATH, { rootPath: ROOT_MP_PATH });
    const comp = simulate.render(fnId, {
      surfaceId: 's_srch_dis',
      node: { id: 'srch', component: 'Search', disabled: true, inputText: 'locked', valuePath: '/q', action: { event: { name: 'search' } } },
    });
    comp.attach(document.createElement('div'));
    const inputs = [];
    const actions = [];
    comp.addEventListener('inputChange', (e) => inputs.push(e.detail));
    comp.addEventListener('action', (e) => actions.push(e.detail));

    assert.strictEqual(comp.querySelectorAll('.a2ui-fn-search-clear').length, 0);
    comp.instance.onSearchInput({ detail: { value: 'hacked' } });
    comp.instance.onSearchClear();
    comp.instance.onSearchSubmit({ detail: { value: 'hacked' } });
    assert.strictEqual(comp.data.searchQuery, 'locked');
    assert.strictEqual(inputs.length, 0);
    assert.strictEqual(actions.length, 0);
  });

  await check('16. Slider preserves valid 0 max/min values', () => {
    const engine = new A2UIEngine();
    engine.process({
      createSurface: {
        surfaceId: 's_slider',
        components: [{ id: 'root', component: 'Slider', min: -10, max: 0, value: -5 }],
      },
    });
    const tree = engine.getRenderTree('s_slider');
    assert.strictEqual(tree.min, -10);
    assert.strictEqual(tree.max, 0);
  });

  await check('17. Foundation container & example custom-dispatcher preserve dispatcher generic propagation', () => {
    const fnJson = JSON.parse(fs.readFileSync(path.resolve(ROOT_MP_PATH, 'components/a2ui-foundation-node/a2ui-foundation-node.json'), 'utf8'));
    assert.strictEqual(fnJson.componentGenerics['a2ui-custom-node'].default, './a2ui-foundation-node');

    const fnWxml = fs.readFileSync(path.resolve(ROOT_MP_PATH, 'components/a2ui-foundation-node/a2ui-foundation-node.wxml'), 'utf8');
    assert.ok(!fnWxml.includes('generic:a2ui-custom-node="a2ui-foundation-node"'));
    assert.ok(fnWxml.includes('generic:a2ui-custom-node="a2ui-custom-node"'));

    const dispWxml = fs.readFileSync(path.resolve(__dirname, '../examples/custom-chart-dispatcher/components/custom-dispatcher/custom-dispatcher.wxml'), 'utf8');
    assert.ok(dispWxml.includes('generic:a2ui-custom-node="custom-dispatcher"'));
  });

  await check('18. Foundation dateEquals parses ISO timezone offsets in UTC accurately', () => {
    const engine = new A2UIEngine();
    registerFoundationCatalog(engine);
    const fn = engine.catalogs.get(FOUNDATION_CATALOG_ID).functionHandlers.get('dateEquals');
    assert.strictEqual(fn({ a: '2026-05-15T23:00:00-02:00', b: '2026-05-16' }), true);
    assert.strictEqual(fn({ a: '2026-02-30T00:00:00Z', b: '2026-03-02' }), false);
  });

  await check('19. TypeScript executeAction signature & root/miniprogram index.d.ts parity', () => {
    const rootDts = fs.readFileSync(path.resolve(__dirname, '../index.d.ts'), 'utf8');
    const mpDts = fs.readFileSync(path.resolve(ROOT_MP_PATH, 'index.d.ts'), 'utf8');
    assert.strictEqual(rootDts, mpDts);
    assert.ok(mpDts.includes('actionOverride?: Record<string, any> | null'));
    assert.ok(mpDts.includes('Promise<'));
  });

  await check('20. Round 4 checks: Chips option functionCall stays deferred, array envelope preserves version, cross-catalog nested action succeeds', () => {
    const engine = new A2UIEngine({ strictCatalog: true });
    registerFoundationCatalog(engine);
    let chipClicks = 0;
    engine.addCatalog('catA', {
      protocolVersion: '1.0',
      functions: [{ name: 'outerA', allowedCallers: ['renderer'], requiresUserActivation: true }],
      functionHandlers: { outerA: (args) => `A:${args.inner}` },
    });
    engine.addCatalog('catB', {
      protocolVersion: '1.0',
      functions: [{ name: 'innerB', allowedCallers: ['renderer'], requiresUserActivation: true }],
      functionHandlers: { innerB: (args) => `B(${args.v})` },
    });
    engine.addCatalog('catChip', {
      protocolVersion: '1.0',
      functions: [{ name: 'chipPick', allowedCallers: ['renderer'], requiresUserActivation: true }],
      functionHandlers: { chipPick: () => { chipClicks++; return 'picked'; } },
    });

    // Array agent_to_renderer envelope must propagate top-level version: '1.0'
    engine.process({
      version: '1.0',
      agent_to_renderer: [
        {
          createSurface: {
            surfaceId: 's_r4',
            catalogId: FOUNDATION_CATALOG_ID,
            catalogIds: ['catA', 'catB', 'catChip'],
            components: [
              { id: 'root', component: 'Column', children: ['chips_r4', 'btn_r4'] },
              {
                id: 'chips_r4',
                component: 'Chips',
                options: [
                  { label: 'Tag', value: 'tag1', action: { functionCall: { '@call': 'chipPick', '@catalogId': 'catChip' } } },
                ],
              },
              {
                id: 'btn_r4',
                component: 'Button',
                text: 'Go',
                action: {
                  functionCall: {
                    '@call': 'outerA',
                    '@catalogId': 'catA',
                    args: { inner: { '@call': 'innerB', '@catalogId': 'catB', args: { v: 7 } } },
                  },
                },
              },
            ],
          },
        },
      ],
    });

    assert.strictEqual(engine.surfaces.get('s_r4').protocolVersion, '1.0');
    const tree1 = engine.getRenderTree('s_r4');
    const tree2 = engine.getRenderTree('s_r4');
    assert.strictEqual(chipClicks, 0, 'Repeated getRenderTree must never invoke Chips option functionCall');
    assert.ok(tree2.children[0].options[0].action.functionCall, 'Chips option must keep raw action.functionCall');

    const chipTapRes = engine.executeAction('s_r4', 'chips_r4', null, tree1.children[0].options[0].action);
    assert.strictEqual(chipClicks, 1);
    assert.strictEqual(chipTapRes.result, 'picked');

    const crossCatRes = engine.executeAction('s_r4', 'btn_r4');
    assert.ok(crossCatRes && crossCatRes.result === 'A:B(7)', `Expected cross-catalog nested result A:B(7), got ${JSON.stringify(crossCatRes)}`);

    // Inherited parent @catalogId on nested call + unqualified action on component with @catalogId
    const e2 = new A2UIEngine({ strictCatalog: true });
    e2.addCatalog('A', {
      components: ['Button'],
      functions: [{ name: 'label', allowedCallers: ['agent'] }],
      functionHandlers: { label: () => 'A' },
    });
    e2.addCatalog('B', {
      functions: [
        { name: 'label', allowedCallers: ['renderer'] },
        { name: 'display', allowedCallers: ['renderer'] },
      ],
      functionHandlers: { label: () => 'B', display: (args) => args.text },
    });
    e2.process({
      createSurface: {
        surfaceId: 's_inherit',
        catalogId: 'A',
        catalogIds: ['B'],
        components: [
          {
            id: 'root',
            component: 'Button',
            '@catalogId': 'A',
            action: { functionCall: { '@call': 'display', '@catalogId': 'B', args: { text: { '@call': 'label' } } } },
          },
          {
            id: 'b_unq',
            component: 'Button',
            '@catalogId': 'A',
            action: { functionCall: { '@call': 'display', args: { text: 'ok' } } },
          },
        ],
      },
    });
    assert.strictEqual(e2.executeAction('s_inherit', 'root').result, 'B');
    assert.strictEqual(e2.executeAction('s_inherit', 'b_unq').result, 'ok');
  });

  await check('21. Cyclic, deep-chain, and diamond-DAG areComponentsValid checks stay bounded & linear', () => {
    const engine = new A2UIEngine();
    registerFoundationCatalog(engine);
    engine.process({
      createSurface: {
        surfaceId: 's_cycle',
        components: [
          {
            id: 'root',
            component: 'Button',
            text: 'Go',
            checks: [{ condition: { '@call': 'areComponentsValid', args: { componentIds: ['root'] } }, message: 'Cycle' }],
          },
        ],
      },
    });
    const tree = engine.getRenderTree('s_cycle');
    assert.ok(tree);
    assert.strictEqual(tree.disabled, true);

    // 500-node linear check chain must not overflow stack
    const chainComps = [{ id: 'root', component: 'Button', text: 'Chain', checks: [{ condition: { '@call': 'areComponentsValid', args: { componentIds: ['c0'] } }, message: 'chain' }] }];
    for (let i = 0; i < 499; i++) {
      chainComps.push({
        id: `c${i}`,
        component: 'TextField',
        checks: [{ condition: { '@call': 'areComponentsValid', args: { componentIds: [`c${i + 1}`] } }, message: 'chain' }],
      });
    }
    chainComps.push({ id: 'c499', component: 'TextField', checks: [{ condition: true, message: 'ok' }] });
    engine.process({ createSurface: { surfaceId: 's_chain', components: chainComps } });
    const chainTree = engine.getRenderTree('s_chain');
    assert.ok(chainTree, '500-node check chain must not throw RangeError');

    // 40-node branching diamond DAG must finish in linear < 50ms via memoization
    const dagComps = [
      { id: 'root', component: 'Button', text: 'DAG', checks: [{ condition: { '@call': 'areComponentsValid', args: { componentIds: ['d0'] } }, message: 'dag' }] },
    ];
    for (let i = 0; i < 38; i++) {
      dagComps.push({
        id: `d${i}`,
        component: 'TextField',
        checks: [{ condition: { '@call': 'areComponentsValid', args: { componentIds: [`d${i + 1}`, `d${i + 2}`] } }, message: 'dag' }],
      });
    }
    dagComps.push({ id: 'd38', component: 'TextField', checks: [{ condition: true, message: 'ok' }] });
    dagComps.push({ id: 'd39', component: 'TextField', checks: [{ condition: true, message: 'ok' }] });
    engine.process({ createSurface: { surfaceId: 's_dag', components: dagComps } });
    const t0 = Date.now();
    const dagTree = engine.getRenderTree('s_dag');
    const elapsed = Date.now() - t0;
    assert.ok(dagTree);
    assert.strictEqual(dagTree.disabled, true);
    assert.ok(elapsed < 100, `Diamond DAG check must run linearly (<100ms), got ${elapsed}ms`);
  });

  await check('22. Foundation registration does not override non-Foundation surface openUrl or strict renderer RPC permissions', () => {
    const strictEng = new A2UIEngine({ strictCatalog: true });
    strictEng.registerRendererFunction('myFn', () => 42);
    strictEng.process({ createSurface: { surfaceId: 's_host' } });
    registerFoundationCatalog(strictEng);
    const rpcRes = strictEng.callRendererFunction({
      surfaceId: 's_host',
      functionCallId: 'fc_myfn',
      callFunction: { '@call': 'myFn' },
    });
    assert.strictEqual(rpcRes.rendererFunctionResponse.value, 42);

    const defEng = new A2UIEngine();
    registerFoundationCatalog(defEng);
    defEng.process({
      createSurface: {
        surfaceId: 's_basic',
        components: [{ id: 'root', component: 'Text', text: '${openUrl(url: "https://example.com")}' }],
      },
    });
    assert.strictEqual(defEng.getRenderTree('s_basic').text, 'https://example.com');
  });

  await check('23. addCatalog does not overwrite undeclared surface.catalogId', () => {
    const engine = new A2UIEngine();
    engine.process({ createSurface: { surfaceId: 's_nocat', components: [{ id: 'root', component: 'Text', text: 'hi' }] } });
    registerFoundationCatalog(engine);
    assert.strictEqual(engine.surfaces.get('s_nocat').catalogId, undefined);
    assert.ok(engine.surfaces.get('s_nocat').catalogIds.has(FOUNDATION_CATALOG_ID));
  });

  await check('24. callAgentFunction evaluates catalog functions in args via _buildEvalCtx', async () => {
    const engine = new A2UIEngine();
    registerFoundationCatalog(engine);
    const outbounds = [];
    engine.addOutboundListener((m) => outbounds.push(m));
    engine.process({ createSurface: { surfaceId: 's_ag', catalogId: FOUNDATION_CATALOG_ID, dataModel: {} } });
    const p = engine.callAgentFunction('s_ag', { '@call': 'searchDb', args: { sum: { '@call': 'add', args: { a: 1, b: 2 } } } });
    const sent = outbounds.find((m) => m.callAgentFunction);
    assert.strictEqual(sent.callAgentFunction.callFunction.args.sum, 3);
    engine.handleAgentFunctionResponse({ surfaceId: 's_ag', functionCallId: sent.callAgentFunction.functionCallId, value: 'done' });
    assert.strictEqual(await p, 'done');
  });

  await check('25. Sync throwing functionCall action emits error instead of throwing uncaught', () => {
    const engine = new A2UIEngine();
    engine.addCatalog('cat_throw', {
      functions: [{ name: 'explode', allowedCallers: ['renderer'] }],
      functionHandlers: { explode: () => { throw new Error('boom'); } },
    });
    const engineErrs = [];
    engine.addErrorListener((e) => engineErrs.push(e));
    engine.process({
      createSurface: {
        surfaceId: 's_sync_err',
        catalogId: 'cat_throw',
        components: [{ id: 'root', component: 'Button', text: 'Boom', action: { functionCall: { '@call': 'explode' } } }],
      },
    });
    assert.strictEqual(engine.executeAction('s_sync_err', 'root'), null);
    assert.ok(engineErrs.some((e) => e.error && String(e.error.message).includes('boom')));

    const prevNextTick = global.wx && global.wx.nextTick;
    if (!global.wx) global.wx = {};
    global.wx.nextTick = (fn) => setTimeout(fn, 15);
    const surfId = simulate.load(SURFACE_PATH, { rootPath: ROOT_MP_PATH });
    const surf = simulate.render(surfId, { surfaceId: 's_sync_err' });
    surf.attach(document.createElement('div'));
    try {
      const surfErrs = [];
      surf.addEventListener('error', (e) => surfErrs.push(e.detail));
      surf.instance.setEngine({
        executeAction: () => { throw new Error('boom_sync'); },
        surfaces: engine.surfaces,
        getRenderTree: () => ({ id: 'root', component: 'Button', text: 'B' }),
      });
      surf.instance.dispatchTapEvent('root');
      assert.strictEqual(surfErrs.length, 1);
    } finally {
      surf.detach();
      if (prevNextTick) global.wx.nextTick = prevNextTick;
    }
  });

  await check('26. encodeUiKey avoids c_filter vs encodeUiKey("c") + "_filter" suffix collision', () => {
    const { encodeUiKey } = require('../miniprogram/core/engine');
    assert.strictEqual(encodeUiKey('deep_audio'), 'deep_audio');
    assert.strictEqual(encodeUiKey('cp_pick'), 'cp_pick');
    assert.notStrictEqual(`${encodeUiKey('c')}_filter`, encodeUiKey('c_filter'));
    assert.notStrictEqual(`${encodeUiKey('m')}_open`, encodeUiKey('m_open'));
    assert.notStrictEqual(`${encodeUiKey('a')}_playing`, encodeUiKey('a_playing'));
    assert.notStrictEqual(`${encodeUiKey('c.')}_filter`, encodeUiKey('c.filter'));
  });

  await check('27. AudioPlayer inside Modal or Tabs stops when Modal closes or Tab switches', () => {
    const prevAudio = global.wx && global.wx.createInnerAudioContext;
    const prevNextTick = global.wx && global.wx.nextTick;
    if (!global.wx) global.wx = {};
    const ctxs = [];
    global.wx.nextTick = (fn) => setTimeout(fn, 15);
    global.wx.createInnerAudioContext = () => {
      const c = { src: '', stopped: 0, destroyed: 0, onEnded() {}, onError() {}, onStop() {}, play() {}, pause() {}, stop() { c.stopped++; }, destroy() { c.destroyed++; } };
      ctxs.push(c);
      return c;
    };

    const { encodeUiKey } = require('../miniprogram/core/engine');
    const surfId = simulate.load(SURFACE_PATH, { rootPath: ROOT_MP_PATH });
    const surf = simulate.render(surfId, { surfaceId: 's_modal_aud' });
    surf.attach(document.createElement('div'));
    try {
      const engine = new A2UIEngine();
      engine.process({
        createSurface: {
          surfaceId: 's_modal_aud',
          components: [
            { id: 'root', component: 'Modal', title: 'M', trigger: 't_btn', content: 'm_aud' },
            { id: 't_btn', component: 'Button', text: 'Open' },
            { id: 'm_aud', component: 'AudioPlayer', url: 'https://cdn.example.com/m.mp3', description: 'M' },
          ],
        },
      });
      surf.instance.setEngine(engine);
      const modalKey = encodeUiKey('root');
      const audKey = encodeUiKey('m_aud__modal_cnt');
      surf.instance.onModalOpen({ currentTarget: { dataset: { id: 'root', uikey: modalKey } } });
      surf.instance._toggleAudio('m_aud__modal_cnt', 'https://cdn.example.com/m.mp3', audKey);
      assert.strictEqual(surf.data.uiState[`${audKey}_playing`], true);

      surf.instance.onModalClose({ currentTarget: { dataset: { id: 'root', uikey: modalKey } } });
      assert.strictEqual(ctxs[0].destroyed >= 1, true);
      assert.strictEqual(surf.data.uiState[`${audKey}_playing`], false);
    } finally {
      surf.detach();
      if (prevAudio) global.wx.createInnerAudioContext = prevAudio;
      if (prevNextTick) global.wx.nextTick = prevNextTick;
    }
  });

  await check('28. Undeclared Search/SegmentedButton/Chips do not send custom_action outbound to Agent', () => {
    const fnId = simulate.load(FOUNDATION_PATH, { rootPath: ROOT_MP_PATH });
    const comp = simulate.render(fnId, {
      surfaceId: 's_noact',
      node: { id: 'srch_noact', component: 'Search', inputText: 'q', valuePath: '/q' },
    });
    comp.attach(document.createElement('div'));
    const compActions = [];
    comp.addEventListener('action', (e) => compActions.push(e.detail));
    comp.instance.onSearchSubmit({ detail: { value: 'hello' } });
    assert.strictEqual(compActions.length, 1);
    assert.strictEqual(compActions[0].localOnly, true);

    const prevNextTick = global.wx && global.wx.nextTick;
    if (!global.wx) global.wx = {};
    global.wx.nextTick = (fn) => setTimeout(fn, 15);
    const surfId = simulate.load(SURFACE_PATH, { rootPath: ROOT_MP_PATH });
    const surf = simulate.render(surfId, { surfaceId: 's_noact' });
    surf.attach(document.createElement('div'));
    try {
      const engine = new A2UIEngine();
      registerFoundationCatalog(engine);
      const outbounds = [];
      engine.addOutboundListener((m) => outbounds.push(m));
      engine.process({ createSurface: { surfaceId: 's_noact', catalogId: FOUNDATION_CATALOG_ID, components: [{ id: 'root', component: 'Search', inputText: 'q' }] } });
      surf.instance.setEngine(engine);
      surf.instance.onCustomAction({ detail: compActions[0] });
      assert.strictEqual(outbounds.length, 0, 'localOnly action must not send custom_action to Agent outbound');
    } finally {
      surf.detach();
      if (prevNextTick) global.wx.nextTick = prevNextTick;
    }
  });

  await check('29. custom-dispatcher.json declares self component in usingComponents for generic resolution', () => {
    const json = JSON.parse(fs.readFileSync(
      path.resolve(__dirname, '../examples/custom-chart-dispatcher/components/custom-dispatcher/custom-dispatcher.json'),
      'utf8'
    ));
    assert.strictEqual(json.usingComponents['custom-dispatcher'], './custom-dispatcher');
  });

  await check('30. Validation cache key separates /a~1b from /a/b scope paths', () => {
    const engine = new A2UIEngine();
    registerFoundationCatalog(engine);
    engine.process({
      createSurface: {
        surfaceId: 's_scope_key',
        dataModel: {
          'a/b': [{ valid: true }],
          a: { b: [{ valid: false }] },
        },
        components: [
          { id: 'root', component: 'Column', children: ['list1', 'list2'] },
          { id: 'list1', component: 'List', children: { componentId: 'item_tpl', '@path': '/a~1b' } },
          { id: 'list2', component: 'List', children: { componentId: 'item_tpl', '@path': '/a/b' } },
          { id: 'item_tpl', component: 'Row', children: ['item_field', 'btn_tpl'] },
          {
            id: 'item_field',
            component: 'TextField',
            label: 'Item',
            '@checks': [{ condition: { '@path': 'valid' }, message: 'Invalid' }],
          },
          {
            id: 'btn_tpl',
            component: 'Button',
            text: 'Save',
            '@checks': [{ condition: { '@call': 'areComponentsValid', args: { componentIds: ['item_field'] } }, message: 'Fix item' }],
          },
        ],
      },
    });
    const tree = engine.getRenderTree('s_scope_key');
    const btn1 = tree.children[0].children[0].children[1];
    const btn2 = tree.children[1].children[0].children[1];
    assert.ok(!btn1.disabled, 'First scope (/a~1b/0) has valid=true so button stays enabled');
    assert.strictEqual(btn2.disabled, true, 'Second scope (/a/b/0) has valid=false so button must be disabled');
  });

  await check('31. strictCatalog ignores quoted parenthesized words inside ${...} expressions', () => {
    const engine = new A2UIEngine({ strictCatalog: true });
    engine.addCatalog('cat_quote', {
      protocolVersion: '1.0',
      functions: [{ name: 'rpcWithArgs', allowedCallers: ['agent'] }],
    });
    engine.registerRendererFunction('rpcWithArgs', (args) => args);
    engine.process({
      version: '1.0',
      createSurface: { surfaceId: 's_quote', catalogId: 'cat_quote' },
    });

    const okResp = engine.callRendererFunction({
      surfaceId: 's_quote',
      functionCallId: 'fc_quote_ok',
      callFunction: {
        '@call': 'rpcWithArgs',
        args: {
          doubleQ: '${formatString(value: "Total (USD)")}',
          singleQ: "${formatString(value: 'Price (EUR)')}",
          escapedQ: '${formatString(value: "Say \\"hi()\\"")}',
        },
      },
    });
    assert.ok(okResp && okResp.rendererFunctionResponse, 'Expected rendererFunctionResponse');
    assert.strictEqual(okResp.rendererFunctionResponse.error, undefined, `Unexpected error: ${JSON.stringify(okResp.rendererFunctionResponse.error)}`);
    assert.deepStrictEqual(okResp.rendererFunctionResponse.value, {
      doubleQ: 'Total (USD)',
      singleQ: 'Price (EUR)',
      escapedQ: 'Say "hi()"',
    });

    const blockedResp = engine.callRendererFunction({
      surfaceId: 's_quote',
      functionCallId: 'fc_quote_bad',
      callFunction: {
        '@call': 'rpcWithArgs',
        args: {
          bad: '${formatString(value: evilFn(x: "Total (USD)"))}',
        },
      },
    });
    assert.strictEqual(blockedResp.rendererFunctionResponse.error.code, ErrorCodes.INVALID_FUNCTION_CALL);
  });

  await check('32. Stale async renderer RPC settling after clear() does not poison new session calls', async () => {
    const engine = new A2UIEngine();
    let resolveOld;
    let resolveNew;
    let phase = 'old';
    const outbounds = [];
    engine.addOutboundListener((m) => outbounds.push(m));
    engine.registerRendererFunction('asyncProbe', () => new Promise((resolve) => {
      if (phase === 'old') resolveOld = resolve;
      else resolveNew = resolve;
    }));

    engine.process({ createSurface: { surfaceId: 's_epoch' } });
    const oldPromise = engine.callRendererFunction({
      surfaceId: 's_epoch',
      functionCallId: 'fc_shared',
      callFunction: { '@call': 'asyncProbe' },
    });

    // Simulate session reset before the old async handler settles
    engine.clear();
    phase = 'new';
    engine.process({ createSurface: { surfaceId: 's_epoch_2' } });
    const newPromise = engine.callRendererFunction({
      surfaceId: 's_epoch_2',
      functionCallId: 'fc_shared',
      callFunction: { '@call': 'asyncProbe' },
    });

    // Settle the stale call while the new call with the same ID is still in flight
    resolveOld('stale_val');
    assert.strictEqual(await oldPromise, null);
    assert.strictEqual(engine.inFlightFunctionCalls.has('fc_shared'), true, 'Stale settlement must not remove new session in-flight ID');
    assert.strictEqual(engine.executedFunctionCalls.has('fc_shared'), false, 'Stale settlement must not mark new session call executed');
    assert.strictEqual(outbounds.length, 0);

    // Duplicate dispatch of the active call ID must still be suppressed while in flight
    const dup = engine.callRendererFunction({
      surfaceId: 's_epoch_2',
      functionCallId: 'fc_shared',
      callFunction: { '@call': 'asyncProbe' },
    });
    assert.strictEqual(dup, null);

    resolveNew('fresh_val');
    const freshResp = await newPromise;
    assert.strictEqual(freshResp.rendererFunctionResponse.value, 'fresh_val');
    assert.strictEqual(outbounds.length, 1);

    // Also verify a stale call settling after clear() before a reused ID starts does not pre-populate executedFunctionCalls
    let resolveOrphan;
    engine.registerRendererFunction('orphanProbe', (args) => args.tag === 'first'
      ? new Promise((r) => { resolveOrphan = r; })
      : 'second_ok');
    const orphanPromise = engine.callRendererFunction({
      surfaceId: 's_epoch_2',
      functionCallId: 'fc_reuse_after_settle',
      callFunction: { '@call': 'orphanProbe', args: { tag: 'first' } },
    });
    engine.clear();
    resolveOrphan('orphan_val');
    await orphanPromise;
    assert.strictEqual(engine.executedFunctionCalls.has('fc_reuse_after_settle'), false);
    const reuseResp = engine.callRendererFunction({
      functionCallId: 'fc_reuse_after_settle',
      callFunction: { '@call': 'orphanProbe', args: { tag: 'second' } },
    });
    assert.strictEqual(reuseResp.rendererFunctionResponse.value, 'second_ok');
  });

  await check('33. strictCatalog recognizes built-in Basic Catalog on surfaces and components', () => {
    const strictEngine = new A2UIEngine({ strictCatalog: true });
    const errors = [];
    strictEngine.onError((e) => errors.push(e));

    const scaffold = JSON.parse(fs.readFileSync(
      path.resolve(__dirname, '../fixtures/v1-conformance/examples/scaffold-simple-text.json'),
      'utf8'
    ));
    strictEngine.process(scaffold.messages);
    assert.strictEqual(errors.length, 0, `Expected 0 errors on Basic Catalog scaffold, got: ${JSON.stringify(errors)}`);
    const tree = strictEngine.getRenderTree('gallery-simple-text');
    assert.ok(tree && tree.component === 'Text', 'Basic Catalog scaffold must render under strictCatalog: true');

    // Explicit Basic Catalog on component-level @catalogId is accepted for Basic components, rejected for unknown components
    strictEngine.process({
      version: '1.0',
      updateComponents: {
        surfaceId: 'gallery-simple-text',
        components: [
          {
            id: 'root',
            component: 'Column',
            '@catalogId': 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json',
            children: ['bad_comp'],
          },
          {
            id: 'bad_comp',
            component: 'NotARealComponent',
            '@catalogId': 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json',
          },
        ],
      },
    });
    assert.ok(errors.some((e) => e.error && e.error.code === ErrorCodes.UNKNOWN_COMPONENT));
    const updatedTree = strictEngine.getRenderTree('gallery-simple-text');
    assert.strictEqual(updatedTree.component, 'Column');
    assert.strictEqual(updatedTree.children.length, 0);

    // Explicit addCatalog for Basic Catalog remains callable on a strictCatalog engine
    strictEngine.addCatalog('https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json', {
      protocolVersion: '1.0',
      components: ['Text', 'Column'],
    });
    assert.ok(strictEngine.catalogs.has('https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json'));
  });

  await check('34. Foundation Dialog close (both unbound trigger & data-bound open) stops descendant AudioPlayer and supports reopening', async () => {
    const prevAudio = global.wx && global.wx.createInnerAudioContext;
    const prevNextTick = global.wx && global.wx.nextTick;
    if (!global.wx) global.wx = {};
    const ctxs = [];
    global.wx.nextTick = (fn) => setTimeout(fn, 15);
    global.wx.createInnerAudioContext = () => {
      const c = { src: '', stopped: 0, destroyed: 0, onEnded() {}, onError() {}, onStop() {}, play() {}, pause() {}, stop() { c.stopped++; }, destroy() { c.destroyed++; } };
      ctxs.push(c);
      return c;
    };

    const { encodeUiKey } = require('../miniprogram/core/engine');
    const surfCompId = simulate.load(SURFACE_PATH, { rootPath: ROOT_MP_PATH });
    const fnCompId = simulate.load(FOUNDATION_PATH, { rootPath: ROOT_MP_PATH });
    const surf = simulate.render(surfCompId, { surfaceId: 's_fn_dlg' });
    surf.attach(document.createElement('div'));
    const dlgComp = simulate.render(fnCompId, { surfaceId: 's_fn_dlg', node: null, uiState: {} });
    dlgComp.attach(document.createElement('div'));
    try {
      const engine = new A2UIEngine();
      registerFoundationCatalog(engine);
      const syncChildFromSurface = () => {
        dlgComp.setData({
          node: surf.data.localRenderTree,
          uiState: surf.data.uiState,
        });
      };
      dlgComp.addEventListener('uiStateChange', (e) => {
        surf.instance.onCustomUIStateChange(e);
        syncChildFromSurface();
      });
      dlgComp.addEventListener('inputChange', (e) => {
        surf.instance.onCustomInput(e);
        syncChildFromSurface();
      });

      engine.process({
        version: '1.0',
        createSurface: {
          surfaceId: 's_fn_dlg',
          catalogId: FOUNDATION_CATALOG_ID,
          dataModel: { dlgOpen: true },
          components: [
            { id: 'root', component: 'Dialog', title: 'Player', open: { '@path': '/dlgOpen' }, trigger: 'open_btn', content: 'dlg_aud' },
            { id: 'open_btn', component: 'Button', text: 'Open' },
            { id: 'dlg_aud', component: 'AudioPlayer', url: 'https://cdn.example.com/dlg.mp3', description: 'Track' },
          ],
        },
      });
      surf.instance.setEngine(engine);
      syncChildFromSurface();
      await new Promise((r) => setTimeout(r, 30));

      assert.ok(dlgComp.querySelector('.a2ui-fn-dialog-scrim'), 'Bound open:true Dialog starts open');

      const audKey = encodeUiKey('dlg_aud__modal_cnt');
      surf.instance._toggleAudio('dlg_aud__modal_cnt', 'https://cdn.example.com/dlg.mp3', audKey);
      syncChildFromSurface();
      assert.strictEqual(surf.data.uiState[`${audKey}_playing`], true);
      assert.strictEqual(ctxs.length, 1);

      // Closing bound Dialog via real WXML tap must stop audio AND set model /dlgOpen=false
      dlgComp.querySelector('.a2ui-fn-dialog-close').dispatchEvent('tap');
      await new Promise((r) => setTimeout(r, 30));
      assert.strictEqual(engine.surfaces.get('s_fn_dlg').dataModel.dlgOpen, false);
      assert.strictEqual(ctxs[0].destroyed >= 1, true, 'Closing bound Dialog via UI must stop/destroy AudioPlayer');
      assert.strictEqual(surf.data.uiState[`${audKey}_playing`], false);

      // Reopening Dialog via backend updateDataModel must reopen Dialog even after earlier UI close
      engine.process({ version: '1.0', updateDataModel: { surfaceId: 's_fn_dlg', path: '/dlgOpen', value: true } });
      await new Promise((r) => setTimeout(r, 30));
      syncChildFromSurface();
      assert.ok(dlgComp.querySelector('.a2ui-fn-dialog-scrim'), 'Backend updateDataModel(/dlgOpen=true) must reopen Dialog');

      // Closing via backend updateDataModel(/dlgOpen=false) must also stop AudioPlayer
      surf.instance._toggleAudio('dlg_aud__modal_cnt', 'https://cdn.example.com/dlg.mp3', audKey);
      syncChildFromSurface();
      assert.strictEqual(surf.data.uiState[`${audKey}_playing`], true);
      engine.process({ version: '1.0', updateDataModel: { surfaceId: 's_fn_dlg', path: '/dlgOpen', value: false } });
      await new Promise((r) => setTimeout(r, 30));
      syncChildFromSurface();
      assert.strictEqual(ctxs[1].destroyed >= 1, true, 'Backend closing bound Dialog must stop/destroy AudioPlayer');
      assert.strictEqual(surf.data.uiState[`${audKey}_playing`], false);

      // Unbound Dialog (no open binding) must also stop audio when closed via trigger/close taps
      engine.process({
        version: '1.0',
        updateComponents: {
          surfaceId: 's_fn_dlg',
          components: [
            { id: 'root', component: 'Dialog', title: 'Unbound', trigger: 'open_btn', content: 'dlg_aud' },
          ],
        },
      });
      await new Promise((r) => setTimeout(r, 30));
      syncChildFromSurface();
      dlgComp.querySelector('.a2ui-fn-dialog-trigger').dispatchEvent('tap');
      await new Promise((r) => setTimeout(r, 30));
      assert.ok(dlgComp.querySelector('.a2ui-fn-dialog-scrim'), 'Unbound Dialog must open on trigger tap');
      surf.instance._toggleAudio('dlg_aud__modal_cnt', 'https://cdn.example.com/dlg.mp3', audKey);
      syncChildFromSurface();
      assert.strictEqual(surf.data.uiState[`${audKey}_playing`], true);
      dlgComp.querySelector('.a2ui-fn-dialog-close').dispatchEvent('tap');
      await new Promise((r) => setTimeout(r, 30));
      assert.strictEqual(ctxs[2].destroyed >= 1, true, 'Closing unbound Dialog must stop/destroy AudioPlayer');
      assert.strictEqual(surf.data.uiState[`${audKey}_playing`], false);
    } finally {
      surf.detach();
      if (prevAudio) global.wx.createInnerAudioContext = prevAudio;
      if (prevNextTick) global.wx.nextTick = prevNextTick;
    }
  });

  await check('35. Dismissing Foundation Banner or hiding node (visible: false) stops descendant AudioPlayer', () => {
    const prevAudio = global.wx && global.wx.createInnerAudioContext;
    const prevNextTick = global.wx && global.wx.nextTick;
    if (!global.wx) global.wx = {};
    const ctxs = [];
    global.wx.nextTick = (fn) => setTimeout(fn, 15);
    global.wx.createInnerAudioContext = () => {
      const c = { src: '', stopped: 0, destroyed: 0, onEnded() {}, onError() {}, onStop() {}, play() {}, pause() {}, stop() { c.stopped++; }, destroy() { c.destroyed++; } };
      ctxs.push(c);
      return c;
    };

    const { encodeUiKey } = require('../miniprogram/core/engine');
    const surfId = simulate.load(SURFACE_PATH, { rootPath: ROOT_MP_PATH });
    const surf = simulate.render(surfId, { surfaceId: 's_vis_aud' });
    surf.attach(document.createElement('div'));
    try {
      const engine = new A2UIEngine();
      registerFoundationCatalog(engine);
      engine.process({
        version: '1.0',
        createSurface: {
          surfaceId: 's_vis_aud',
          catalogId: FOUNDATION_CATALOG_ID,
          dataModel: { showBox: true },
          components: [
            { id: 'root', component: 'Banner', title: 'Media', closeButton: true, children: ['b_aud'] },
            { id: 'b_aud', component: 'AudioPlayer', url: 'https://cdn.example.com/banner.mp3', description: 'Clip' },
          ],
        },
      });
      surf.instance.setEngine(engine);
      const bannerKey = encodeUiKey('root');
      const audKey = encodeUiKey('b_aud');
      surf.instance._toggleAudio('b_aud', 'https://cdn.example.com/banner.mp3', audKey);
      assert.strictEqual(surfacePlaying(surf, audKey), true);

      // Simulate Banner close via uiStateChange (banner dismissed)
      surf.instance.onCustomUIStateChange({ detail: { key: `${bannerKey}_dismissed`, value: true } });
      assert.strictEqual(ctxs[0].destroyed >= 1, true, 'Dismissing Banner must destroy descendant AudioPlayer context');
      assert.strictEqual(surfacePlaying(surf, audKey), false);

      // Simulate visible: false on AudioPlayer or parent container
      engine.process({
        version: '1.0',
        createSurface: {
          surfaceId: 's_vis_aud',
          catalogId: FOUNDATION_CATALOG_ID,
          dataModel: { showBox: true },
          components: [
            { id: 'root', component: 'Column', visible: { '@path': '/showBox' }, children: ['v_aud'] },
            { id: 'v_aud', component: 'AudioPlayer', url: 'https://cdn.example.com/vis.mp3', description: 'Clip' },
          ],
        },
      });
      const vKey = encodeUiKey('v_aud');
      surf.instance.resetSession();
      surf.instance._toggleAudio('v_aud', 'https://cdn.example.com/vis.mp3', vKey);
      assert.strictEqual(surfacePlaying(surf, vKey), true);
      engine.process({ version: '1.0', updateDataModel: { surfaceId: 's_vis_aud', path: '/showBox', value: false } });
      surf.instance._applyTreeUpdate(surf.data.localRenderTree, engine.getRenderTree('s_vis_aud'), 's_vis_aud');
      assert.strictEqual(ctxs[1].destroyed >= 1, true, 'Hiding ancestor with visible=false must destroy AudioPlayer context');
      assert.strictEqual(surfacePlaying(surf, vKey), false);
    } finally {
      surf.detach();
      if (prevAudio) global.wx.createInnerAudioContext = prevAudio;
      if (prevNextTick) global.wx.nextTick = prevNextTick;
    }

    function surfacePlaying(s, key) {
      return Boolean(s.data.uiState && s.data.uiState[`${key}_playing`]);
    }
  });

  await check('36. strictCatalog stops scanning ${...} after quoted literal ending with escaped backslash', () => {
    const engine = new A2UIEngine({ strictCatalog: true });
    engine.addCatalog('cat_bs', {
      protocolVersion: '1.0',
      functions: [{ name: 'rpcArgs', allowedCallers: ['agent'] }],
    });
    engine.registerRendererFunction('rpcArgs', (a) => a);
    engine.process({ version: '1.0', createSurface: { surfaceId: 's_bs', catalogId: 'cat_bs' } });

    // Trailing escaped backslash before closing quote: "C:\\" must close before '}', ignoring literal text outside ${...}
    const ok = engine.callRendererFunction({
      surfaceId: 's_bs',
      functionCallId: 'fc_bs_ok',
      callFunction: {
        '@call': 'rpcArgs',
        args: {
          msg: '${formatString(value: "C:\\\\")} SafeText (USD)',
        },
      },
    });
    assert.strictEqual(ok.rendererFunctionResponse.error, undefined, `Unexpected error: ${JSON.stringify(ok.rendererFunctionResponse.error)}`);
    assert.strictEqual(ok.rendererFunctionResponse.value.msg, 'C:\\ SafeText (USD)');
  });

  await check('37. encodeUiKey avoids collisions for _dismissed and _hidden UI-state suffixes', () => {
    const { encodeUiKey } = require('../miniprogram/core/engine');
    assert.notStrictEqual(`${encodeUiKey('notice')}_dismissed`, encodeUiKey('notice_dismissed'));
    assert.notStrictEqual(`${encodeUiKey('box')}_hidden`, encodeUiKey('box_hidden'));
    assert.notStrictEqual(`${encodeUiKey('n_u')}_dismissed`, encodeUiKey('n_u_dismissed'));

    // Also test in an active surface with both Banner('notice') and Tabs('notice_dismissed')
    const engine = new A2UIEngine();
    engine.process({
      createSurface: {
        surfaceId: 's_suffix',
        components: [
          { id: 'root', component: 'Column', children: ['notice', 'notice_dismissed'] },
          { id: 'notice', component: 'Banner', title: 'Notice' },
          { id: 'notice_dismissed', component: 'Tabs', tabs: [{ title: 'T1', child: 't1' }, { title: 'T2', child: 't2' }] },
          { id: 't1', component: 'Text', text: 'One' },
          { id: 't2', component: 'Text', text: 'Two' },
        ],
      },
    });
    const tree = engine.getRenderTree('s_suffix');
    const bannerUiKey = tree.children[0].uiKey;
    const tabsUiKey = tree.children[1].uiKey;
    assert.notStrictEqual(`${bannerUiKey}_dismissed`, tabsUiKey);
  });

  await check('38. Basic component templates respect resolved visible=false in real WXML DOM', async () => {
    const prevNextTick = global.wx && global.wx.nextTick;
    if (!global.wx) global.wx = {};
    global.wx.nextTick = (fn) => setTimeout(fn, 15);
    const surfId = simulate.load(SURFACE_PATH, { rootPath: ROOT_MP_PATH });
    const surf = simulate.render(surfId, { surfaceId: 's_basic_vis' });
    surf.attach(document.createElement('div'));
    try {
      const engine = new A2UIEngine();
      engine.process({
        createSurface: {
          surfaceId: 's_basic_vis',
          dataModel: { showBox: true },
          components: [
            { id: 'root', component: 'Column', children: ['gated'] },
            { id: 'gated', component: 'Column', visible: { '@path': '/showBox' }, children: ['g_btn'] },
            { id: 'g_btn', component: 'Button', text: 'Gated' },
          ],
        },
      });
      surf.instance.setEngine(engine);
      assert.strictEqual(surf.querySelectorAll('.a2ui-btn').length, 1, 'Gated Basic button renders when visible=true');

      engine.process({ updateDataModel: { surfaceId: 's_basic_vis', path: '/showBox', value: false } });
      await new Promise((r) => setTimeout(r, 30));
      assert.strictEqual(surf.querySelectorAll('.a2ui-btn').length, 0, 'Gated Basic button must unmount when ancestor visible=false');

      engine.process({ updateDataModel: { surfaceId: 's_basic_vis', path: '/showBox', value: true } });
      await new Promise((r) => setTimeout(r, 30));
      assert.strictEqual(surf.querySelectorAll('.a2ui-btn').length, 1, 'Gated Basic button re-mounts when ancestor visible=true');
    } finally {
      surf.detach();
      if (prevNextTick) global.wx.nextTick = prevNextTick;
    }
  });

  await check('39. Escaped and unclosed interpolation markers are treated as literal text in boundary checks', () => {
    const engine = new A2UIEngine({ strictCatalog: true });
    engine.addCatalog('cat_esc', {
      protocolVersion: '1.0',
      functions: [{ name: 'rpcArgs', allowedCallers: ['agent'] }],
    });
    engine.registerRendererFunction('rpcArgs', (a) => a);
    engine.process({ version: '1.0', createSurface: { surfaceId: 's_esc', catalogId: 'cat_esc' } });

    const okResp = engine.callRendererFunction({
      surfaceId: 's_esc',
      functionCallId: 'fc_esc_ok',
      callFunction: {
        '@call': 'rpcArgs',
        args: {
          escaped: '\\${setValue(path: "/x", value: 1)}',
          unclosed: '${setValue(path: "/x"',
        },
      },
    });
    assert.strictEqual(okResp.rendererFunctionResponse.error, undefined, `Unexpected error: ${JSON.stringify(okResp.rendererFunctionResponse.error)}`);
    assert.deepStrictEqual(okResp.rendererFunctionResponse.value, {
      escaped: '${setValue(path: "/x", value: 1)}',
      unclosed: '${setValue(path: "/x"',
    });

    const blocked = engine.callRendererFunction({
      surfaceId: 's_esc',
      functionCallId: 'fc_esc_bad',
      callFunction: {
        '@call': 'rpcArgs',
        args: {
          realCall: '${setValue(path: "/x", value: 1)}',
        },
      },
    });
    assert.strictEqual(blocked.rendererFunctionResponse.error.code, ErrorCodes.INVALID_FUNCTION_CALL);
  });

  await check('40. Foundation round handles exponential-threshold numbers and decimal edge cases without NaN', () => {
    const engine = new A2UIEngine();
    registerFoundationCatalog(engine);
    const roundFn = engine.catalogs.get(FOUNDATION_CATALOG_ID).functionHandlers.get('round');
    assert.strictEqual(roundFn({ value: 10, decimals: 20 }), 10);
    assert.strictEqual(roundFn({ value: 100000000000, decimals: 10 }), 100000000000);
    assert.strictEqual(roundFn({ value: 1e-7, decimals: 7 }), 1e-7);
    assert.strictEqual(roundFn({ value: 1.005, decimals: 2 }), 1.01);
    assert.strictEqual(roundFn({ value: 1e300, decimals: 10 }), 1e300);
  });

  await check('41. strictCatalog caller boundary uses isFunctionCall semantics so business { call, label } data passes', () => {
    const engine = new A2UIEngine({ strictCatalog: true });
    engine.addCatalog('cat_contact', {
      protocolVersion: '1.0',
      functions: [{ name: 'saveContact', allowedCallers: ['agent'] }],
    });
    engine.registerRendererFunction('saveContact', (args) => args);
    engine.process({ version: '1.0', createSurface: { surfaceId: 's_contact', catalogId: 'cat_contact', dataModel: { x: 'ok' } } });

    const ok = engine.callRendererFunction({
      surfaceId: 's_contact',
      functionCallId: 'fc_contact_ok',
      callFunction: {
        '@call': 'saveContact',
        args: {
          contact: { call: 'phone', label: 'Work' },
          ref: { '@path': '/x', call: 'ignored' },
        },
      },
    });
    assert.strictEqual(ok.rendererFunctionResponse.error, undefined, `Unexpected error: ${JSON.stringify(ok.rendererFunctionResponse.error)}`);
    assert.deepStrictEqual(ok.rendererFunctionResponse.value, {
      contact: { call: 'phone', label: 'Work' },
      ref: 'ok',
    });

    const blockedLegacy = engine.callRendererFunction({
      surfaceId: 's_contact',
      functionCallId: 'fc_contact_bad_legacy',
      callFunction: {
        '@call': 'saveContact',
        args: { bad: { call: 'undeclaredFn', args: { x: 1 } } },
      },
    });
    assert.strictEqual(blockedLegacy.rendererFunctionResponse.error.code, ErrorCodes.INVALID_FUNCTION_CALL);
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
