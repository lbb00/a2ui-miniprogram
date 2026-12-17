const assert = require('assert');
const fs = require('fs');
const path = require('path');
const {
  A2UIEngine,
  ErrorCodes,
  coerceDynamicString,
  resolveValue,
  resolveDeep,
  evaluateFunction,
} = require('../miniprogram/index');
const { getMockState, resetMockState } = require('../miniprogram/core/data-model');

let passed = 0;
function runTest(name, fn) {
  try {
    fn();
    passed++;
    console.log(`✓ ${name}`);
  } catch (err) {
    console.error(`✗ ${name}`);
    throw err;
  }
}

// 1. parseNamedArgs null literal & stringifyValue(null) === ''
runTest('parseNamedArgs parses unquoted null as null in named and positional args while preserving quoted "null"', () => {
  let capturedNamed = null;
  let capturedPositional = null;
  const ctx = {
    customFunctions: new Map([
      ['inspectArgs', (args) => {
        capturedNamed = args;
        return args.a === null ? 'WAS_NULL' : String(args.a);
      }],
      ['inspectPos', (args) => {
        capturedPositional = args;
        return args.value;
      }],
    ]),
  };

  const outNamed = resolveValue('${inspectArgs(a: null, b: "null", c: true, d: false, n: 0)}', {}, null, ctx);
  assert.strictEqual(outNamed, 'WAS_NULL');
  assert.strictEqual(capturedNamed.a, null);
  assert.strictEqual(capturedNamed.b, 'null');
  assert.strictEqual(capturedNamed.c, true);
  assert.strictEqual(capturedNamed.d, false);
  assert.strictEqual(capturedNamed.n, 0);

  const outPos = resolveValue({ '@call': 'inspectPos', args: {} }, {}, null, ctx);
  assert.strictEqual(outPos, undefined);
  assert.strictEqual(resolveValue('${inspectPos(null)}', {}, null, ctx), '');
  assert.strictEqual(capturedPositional.value, null);

  assert.strictEqual(resolveValue('a${null}b', {}), 'ab');
  assert.strictEqual(resolveValue('a${inspectPos(null)}b', {}, null, ctx), 'ab');
});

// 2. coerceDynamicString & DynamicString prop coercion in getRenderTree
runTest('coerceDynamicString converts primitives/objects and leaves null/undefined/strings untouched', () => {
  assert.strictEqual(coerceDynamicString(null), null);
  assert.strictEqual(coerceDynamicString(undefined), undefined);
  assert.strictEqual(coerceDynamicString('hello'), 'hello');
  assert.strictEqual(coerceDynamicString(''), '');
  assert.strictEqual(coerceDynamicString(true), 'true');
  assert.strictEqual(coerceDynamicString(false), 'false');
  assert.strictEqual(coerceDynamicString(0), '0');
  assert.strictEqual(coerceDynamicString(42), '42');
  assert.strictEqual(coerceDynamicString({ a: 1, b: 'x' }), '{"a":1,"b":"x"}');
  assert.strictEqual(coerceDynamicString([1, 2, 3]), '[1,2,3]');
});

runTest('getRenderTree coerces DynamicString props while preserving value/checked/min/max/step/weight/options types', () => {
  const engine = new A2UIEngine();
  engine.process({
    createSurface: {
      surfaceId: 's_coerce',
      dataModel: {
        num: 99,
        flag: true,
        metaObj: { k: 'v' },
        sliderVal: 55,
      },
      components: [
        { id: 'root', component: 'Column', children: ['txt', 'field', 'chk', 'sld', 'card_btn'] },
        {
          id: 'txt',
          component: 'Text',
          text: { '@path': '/num' },
          '@accessibility': { label: { '@path': '/flag' }, description: { '@path': '/metaObj' } },
        },
        {
          id: 'field',
          component: 'TextField',
          label: 123,
          placeholder: false,
          value: { '@path': '/num' },
        },
        {
          id: 'chk',
          component: 'CheckBox',
          label: { '@path': '/flag' },
          checked: { '@path': '/flag' },
        },
        {
          id: 'sld',
          component: 'Slider',
          label: 'Volume',
          min: 10,
          max: 90,
          step: 5,
          value: { '@path': '/sliderVal' },
          weight: 2,
        },
        {
          id: 'card_btn',
          component: 'Button',
          text: 'Go',
          action: { event: { name: 'go', userMessage: { '@path': '/num' } } },
        },
      ],
    },
  });

  const tree = engine.getRenderTree('s_coerce');
  const [txt, field, chk, sld] = tree.children;
  assert.strictEqual(txt.text, '99');
  assert.strictEqual(txt.accessibility.label, 'true');
  assert.strictEqual(txt.accessibility.description, '{"k":"v"}');
  assert.strictEqual(field.label, '123');
  assert.strictEqual(field.placeholder, 'false');
  assert.strictEqual(field.value, 99);
  assert.strictEqual(chk.label, 'true');
  assert.strictEqual(chk.checked, true);
  assert.strictEqual(sld.min, 10);
  assert.strictEqual(sld.max, 90);
  assert.strictEqual(sld.step, 5);
  assert.strictEqual(sld.value, 55);
  assert.strictEqual(sld.weight, 2);

  const actionMsg = engine.createActionMessage('s_coerce', 'card_btn');
  assert.strictEqual(actionMsg.action.userMessage, '99');
});

// 3. extraCtx, registerFunction, addCatalog, protocolVersion propagation
runTest('registerFunction and addCatalog extension functions resolve via extraCtx and propagate to compatible surfaces', () => {
  const engine = new A2UIEngine();

  // Backward compatible 3-arg / 4-arg evaluateFunction & resolveValue
  assert.strictEqual(evaluateFunction('formatString', { value: 'ok' }, {}), 'ok');
  assert.strictEqual(resolveValue({ '@call': 'required', args: { value: 'x' } }, {}), true);
  assert.deepStrictEqual(resolveDeep({ a: { '@path': '/k' } }, { k: 7 }), { a: 7 });

  engine.registerFunction('greet', (args) => `Hello, ${args.name}!`);

  engine.process({
    createSurface: {
      surfaceId: 's_cat_1',
      catalogId: 'https://example.com/basic',
      protocolVersion: '1.0',
      dataModel: { who: 'World' },
      components: [
        { id: 'root', component: 'Text', text: '${greet(name: /who)} - ${shout(text: /who)}' },
      ],
    },
  });

  // Add extension catalog after surface creation with matching protocolVersion and functionHandlers
  engine.addCatalog('https://example.com/foundation', {
    protocolVersion: '1.0',
    functions: ['shout'],
    functionHandlers: {
      shout: (args) => String(args.text || '').toUpperCase(),
    },
  });

  const surface = engine.surfaces.get('s_cat_1');
  assert.ok(surface.catalogIds.has('https://example.com/basic'));
  assert.ok(surface.catalogIds.has('https://example.com/foundation'));
  assert.strictEqual(surface.protocolVersion, '1.0');

  const tree = engine.getRenderTree('s_cat_1');
  assert.strictEqual(tree.text, 'Hello, World! - WORLD');
});

// 4. strictCatalog / caller-boundary awareness
runTest('strictCatalog and function metadata block rendererOnly / unactivated calls including nested @call and ${...}', () => {
  const engine = new A2UIEngine({ strictCatalog: true });
  engine.registerRendererFunction('echoFn', (args) => args);
  engine.addCatalog('cat_strict', {
    functions: [
      { name: 'echoFn', allowedCallers: ['agent'] },
      { name: 'rendererSecret', allowedCallers: ['renderer'], requiresUserActivation: true },
    ],
    functionHandlers: {
      rendererSecret: () => 'secret_val',
    },
  });

  engine.process({
    createSurface: {
      surfaceId: 's_strict',
      catalogId: 'cat_strict',
      components: [
        { id: 'root', component: 'Button', text: 'Run', action: { functionCall: { '@call': 'rendererSecret' } } },
      ],
    },
  });

  // Direct call from agent to rendererOnly function -> INVALID_FUNCTION_CALL
  const directErr = engine.callRendererFunction({
    surfaceId: 's_strict',
    functionCallId: 'fc_1',
    callFunction: { '@call': 'rendererSecret' },
  });
  assert.strictEqual(directErr.rendererFunctionResponse.error.code, ErrorCodes.INVALID_FUNCTION_CALL);

  // Nested @call in args -> INVALID_FUNCTION_CALL
  const nestedCallErr = engine.callRendererFunction({
    surfaceId: 's_strict',
    functionCallId: 'fc_2',
    callFunction: {
      '@call': 'echoFn',
      args: { nested: { '@call': 'openUrl', args: { url: 'https://example.com' } } },
    },
  });
  assert.strictEqual(nestedCallErr.rendererFunctionResponse.error.code, ErrorCodes.INVALID_FUNCTION_CALL);

  // Nested ${...} in args -> INVALID_FUNCTION_CALL
  const nestedInterpErr = engine.callRendererFunction({
    surfaceId: 's_strict',
    functionCallId: 'fc_3',
    callFunction: {
      '@call': 'echoFn',
      args: { msg: '${rendererSecret()}' },
    },
  });
  assert.strictEqual(nestedInterpErr.rendererFunctionResponse.error.code, ErrorCodes.INVALID_FUNCTION_CALL);

  // Allowed agent call with safe args succeeds
  const okResp = engine.callRendererFunction({
    surfaceId: 's_strict',
    functionCallId: 'fc_4',
    callFunction: { '@call': 'echoFn', args: { x: 1 } },
  });
  assert.deepStrictEqual(okResp.rendererFunctionResponse.value, { x: 1 });

  // User-activated action succeeds for rendererOnly + requiresUserActivation function
  const actRes = engine.executeAction('s_strict', 'root');
  assert.strictEqual(actRes.type, 'functionCall');
  assert.strictEqual(actRes.result, 'secret_val');
});

// 5. createErrorMessage functionCallId mutual exclusivity
runTest('createErrorMessage emits functionCallId without surfaceId/path for generic errors, and preserves surfaceId/path for validation/hierarchy errors', () => {
  const engine = new A2UIEngine({ legacyOutbound: false });

  const genericErr = engine.createErrorMessage('surf_1', ErrorCodes.EXECUTION_ERROR, '/ignored', 'Boom', {
    functionCallId: 'fc_999',
  });
  assert.strictEqual(genericErr.error.code, ErrorCodes.EXECUTION_ERROR);
  assert.strictEqual(genericErr.error.message, 'Boom');
  assert.strictEqual(genericErr.error.functionCallId, 'fc_999');
  assert.strictEqual(genericErr.error.surfaceId, undefined);
  assert.strictEqual(genericErr.error.path, undefined);

  for (const scopedCode of [ErrorCodes.VALIDATION_FAILED, ErrorCodes.UNALLOWED_PARENT, ErrorCodes.UNALLOWED_CHILD]) {
    const scopedErr = engine.createErrorMessage('surf_1', scopedCode, '/comp/0', 'Invalid', {
      functionCallId: 'fc_999',
    });
    assert.strictEqual(scopedErr.error.code, scopedCode);
    assert.strictEqual(scopedErr.error.surfaceId, 'surf_1');
    assert.strictEqual(scopedErr.error.path, '/comp/0');
    assert.strictEqual(scopedErr.error.functionCallId, undefined);
  }
});

// 6. Action.functionCall execution (openUrl, setValue, toggleValue, adjustValue, and Action.event delegation)
runTest('executeAction executes Action.functionCall under user activation and delegates Action.event', () => {
  resetMockState();
  const engine = new A2UIEngine();
  let notifyCount = 0;
  engine.subscribe(() => { notifyCount++; });

  engine.process({
    createSurface: {
      surfaceId: 's_act',
      dataModel: {
        count: 5,
        active: false,
        link: 'https://a2ui.org/v1',
        items: [{ liked: false }, { liked: true }],
      },
      components: [
        { id: 'root', component: 'Column', children: ['btn_url', 'btn_set', 'btn_toggle', 'btn_adj', 'btn_evt', 'list_items'] },
        {
          id: 'btn_url',
          component: 'Button',
          text: 'Open',
          action: { functionCall: { '@call': 'openUrl', args: { url: { '@path': '/link' } } } },
        },
        {
          id: 'btn_set',
          component: 'Button',
          text: 'Set',
          action: { functionCall: { '@call': 'setValue', args: { path: '/count', value: 10 } } },
        },
        {
          id: 'btn_toggle',
          component: 'Button',
          text: 'Toggle',
          action: { functionCall: { '@call': 'toggleValue', args: { path: '/active' } } },
        },
        {
          id: 'btn_adj',
          component: 'Button',
          text: 'Adjust',
          action: { functionCall: { '@call': 'adjustValue', args: { path: '/count', delta: 5, max: 12 } } },
        },
        {
          id: 'btn_evt',
          component: 'Button',
          text: 'Event',
          action: { event: { name: 'submit', context: { c: { '@path': '/count' } } } },
        },
        {
          id: 'list_items',
          component: 'List',
          children: { '@path': '/items', componentId: 'item_btn' },
        },
        {
          id: 'item_btn',
          component: 'Button',
          text: 'Like',
          action: { functionCall: { '@call': 'toggleValue', args: { path: 'liked' } } },
        },
      ],
    },
  });

  // Render evaluation must NOT trigger openUrl side effects
  const tree = engine.getRenderTree('s_act');
  assert.strictEqual(getMockState().clipboard, '');

  const urlRes = engine.executeAction('s_act', 'btn_url');
  assert.strictEqual(urlRes.type, 'functionCall');
  assert.strictEqual(urlRes.result.success, true);
  assert.strictEqual(getMockState().clipboard, 'https://a2ui.org/v1');

  const beforeNotifies = notifyCount;
  engine.executeAction('s_act', 'btn_set');
  assert.strictEqual(engine.surfaces.get('s_act').dataModel.count, 10);
  assert.strictEqual(notifyCount, beforeNotifies + 1);

  engine.executeAction('s_act', 'btn_adj');
  assert.strictEqual(engine.surfaces.get('s_act').dataModel.count, 12);

  engine.executeAction('s_act', 'btn_toggle');
  assert.strictEqual(engine.surfaces.get('s_act').dataModel.active, true);

  // Scoped list item toggle
  const listNode = tree.children.find((c) => c.id === 'list_items');
  const firstItemBtnId = listNode.children[0].id;
  engine.executeAction('s_act', firstItemBtnId);
  assert.strictEqual(engine.surfaces.get('s_act').dataModel.items[0].liked, true);

  // Event delegation
  const evtMsg = engine.executeAction('s_act', 'btn_evt');
  assert.strictEqual(evtMsg.action.name, 'submit');
  assert.strictEqual(evtMsg.action.context.c, 12);
});

// 7. Basic 18 component normalization (Video, AudioPlayer, Divider, Button, ChoicePicker, DateTimeInput, Icon 59+ & svgPath)
runTest('Basic 18 components normalize posterUrl, AudioPlayer, Divider axis, Button variants, ChoicePicker filterable, DateTimeInput min/max, and 59+ Icons + svgPath', () => {
  const standardIcons = [
    'accountCircle', 'add', 'arrowBack', 'arrowForward', 'attachFile', 'calendarToday', 'call', 'camera',
    'check', 'close', 'delete', 'download', 'edit', 'event', 'error', 'fastForward', 'favorite',
    'favoriteOff', 'folder', 'help', 'home', 'info', 'locationOn', 'lock', 'lockOpen', 'mail', 'menu',
    'moreVert', 'moreHoriz', 'notificationsOff', 'notifications', 'pause', 'payment', 'person', 'phone',
    'photo', 'play', 'print', 'refresh', 'rewind', 'search', 'send', 'settings', 'share', 'shoppingCart',
    'skipNext', 'skipPrevious', 'star', 'starHalf', 'starOff', 'stop', 'upload', 'visibility',
    'visibilityOff', 'volumeDown', 'volumeMute', 'volumeOff', 'volumeUp', 'warning',
  ];

  const iconComponents = standardIcons.map((name, idx) => ({
    id: `ico_${idx}`,
    component: 'Icon',
    name,
  }));

  const engine = new A2UIEngine();
  engine.process({
    createSurface: {
      surfaceId: 's_comp',
      dataModel: {
        poster: 'https://cdn.example.com/poster.jpg',
        svg: 'M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z" onload="alert(1)',
        minDate: '2026-01-15',
        maxDate: '2026-12-31T18:45:00',
      },
      components: [
        {
          id: 'root',
          component: 'Column',
          children: [
            'vid1', 'vid2', 'aud1', 'div_def', 'div_vert',
            'btn_def', 'btn_pri', 'btn_bdr', 'btn_out',
            'cp1', 'dt1', 'ico_svg',
            ...iconComponents.map((c) => c.id),
          ],
        },
        { id: 'vid1', component: 'Video', url: 'https://cdn.example.com/v1.mp4', posterUrl: { '@path': '/poster' } },
        { id: 'vid2', component: 'Video', url: 'https://cdn.example.com/v2.mp4', poster: 'https://cdn.example.com/legacy.jpg' },
        { id: 'aud1', component: 'AudioPlayer', url: 'https://cdn.example.com/a.mp3', description: 'Podcast ep 1', title: 'Episode 1' },
        { id: 'div_def', component: 'Divider' },
        { id: 'div_vert', component: 'Divider', axis: 'vertical' },
        { id: 'btn_def', component: 'Button', text: 'Default' },
        { id: 'btn_pri', component: 'Button', text: 'Primary', variant: 'primary' },
        { id: 'btn_bdr', component: 'Button', text: 'Borderless', variant: 'borderless' },
        { id: 'btn_out', component: 'Button', text: 'Outlined', variant: 'outlined' },
        { id: 'cp1', component: 'ChoicePicker', label: 'City', filterable: true, options: ['BJ', 'SH'] },
        { id: 'dt1', component: 'DateTimeInput', enableDate: true, enableTime: true, min: { '@path': '/minDate' }, max: { '@path': '/maxDate' } },
        { id: 'ico_svg', component: 'Icon', name: { svgPath: { '@path': '/svg' } } },
        ...iconComponents,
      ],
    },
  });

  const tree = engine.getRenderTree('s_comp');
  const byId = new Map(tree.children.map((c) => [c.id, c]));

  assert.strictEqual(byId.get('vid1').posterUrl, 'https://cdn.example.com/poster.jpg');
  assert.strictEqual(byId.get('vid1').poster, 'https://cdn.example.com/poster.jpg');
  assert.strictEqual(byId.get('vid2').posterUrl, 'https://cdn.example.com/legacy.jpg');
  assert.strictEqual(byId.get('vid2').poster, 'https://cdn.example.com/legacy.jpg');

  assert.strictEqual(byId.get('aud1').url, 'https://cdn.example.com/a.mp3');
  assert.strictEqual(byId.get('aud1').description, 'Podcast ep 1');
  assert.strictEqual(byId.get('aud1').title, 'Episode 1');

  assert.strictEqual(byId.get('div_def').axis, 'horizontal');
  assert.strictEqual(byId.get('div_vert').axis, 'vertical');

  assert.strictEqual(byId.get('btn_def').variant, 'default');
  assert.strictEqual(byId.get('btn_pri').variant, 'primary');
  assert.strictEqual(byId.get('btn_bdr').variant, 'borderless');
  assert.strictEqual(byId.get('btn_out').variant, 'outlined');

  assert.strictEqual(byId.get('cp1').filterable, true);

  const dt1 = byId.get('dt1');
  assert.strictEqual(dt1.min, '2026-01-15');
  assert.strictEqual(dt1.minDate, '2026-01-15');
  assert.strictEqual(dt1.minTime, '');
  assert.strictEqual(dt1.max, '2026-12-31T18:45:00');
  assert.strictEqual(dt1.maxDate, '2026-12-31');
  assert.strictEqual(dt1.maxTime, '18:45');

  const svgNode = byId.get('ico_svg');
  assert.ok(svgNode.svgPath.startsWith('M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z'));
  assert.ok(!svgNode.svgPath.includes('"'));
  assert.ok(svgNode.svgDataUri.startsWith('data:image/svg+xml;utf8,'));
  assert.ok(!decodeURIComponent(svgNode.svgDataUri).includes('onload="'));

  for (let idx = 0; idx < standardIcons.length; idx++) {
    const ico = byId.get(`ico_${idx}`);
    assert.ok(ico.iconGlyph && ico.iconGlyph !== '✦', `Standard icon '${standardIcons[idx]}' must map to a dedicated glyph`);
  }
});

// 8. warnDeprecatedTheme & index.d.ts parity
runTest('createSurface.theme warns only when warnDeprecatedTheme is true, and .d.ts entrypoints remain identical', () => {
  const origWarn = console.warn;
  const warnings = [];
  console.warn = (msg) => warnings.push(String(msg));
  try {
    const quietEngine = new A2UIEngine();
    quietEngine.process({
      createSurface: {
        surfaceId: 's_t1',
        theme: { primaryColor: '#123456' },
        components: [{ id: 'root', component: 'Text', text: 'Hi' }],
      },
    });
    assert.strictEqual(warnings.length, 0);
    assert.strictEqual(quietEngine.getRenderTree('s_t1').theme.primaryColor, '#123456');

    const loudEngine = new A2UIEngine({ warnDeprecatedTheme: true });
    loudEngine.process({
      createSurface: {
        surfaceId: 's_t2',
        theme: { primaryColor: '#654321' },
        components: [{ id: 'root', component: 'Text', text: 'Hi' }],
      },
    });
    assert.strictEqual(warnings.length, 1);
    assert.ok(warnings[0].includes('theme'));
  } finally {
    console.warn = origWarn;
  }

  const rootDts = fs.readFileSync(path.join(__dirname, '../index.d.ts'), 'utf8');
  const mpDts = fs.readFileSync(path.join(__dirname, '../miniprogram/index.d.ts'), 'utf8');
  assert.strictEqual(rootDts, mpDts);
  assert.ok(rootDts.includes('coerceDynamicString'));
  assert.ok(rootDts.includes('registerFunction'));
  assert.ok(rootDts.includes('addCatalog'));
  assert.ok(rootDts.includes('executeAction'));
});

console.log(`\n🎉 All ${passed} v1.0 latest alignment checks passed!`);
