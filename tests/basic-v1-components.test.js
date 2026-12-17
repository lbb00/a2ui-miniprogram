/**
 * Basic Catalog v1 UI Templates, Styles & Interactions Test Suite
 *
 * Covers:
 * 1. Video posterUrl || poster binding
 * 2. Divider horizontal/vertical axis classes & WXSS rules
 * 3. Button variants (.a2ui-btn-borderless / .a2ui-btn-default) & engine.executeAction dispatch
 * 4. AudioPlayer description rendering, play/pause toggle, InnerAudioContext lifecycle & deep layer relay
 * 5. Icon svgDataUri <image class="a2ui-icon-svg"> vs iconGlyph fallback
 * 6. DateTimeInput minDate/maxDate/minTime/maxTime start/end bindings
 * 7. ChoicePicker filterable input, WXS tools.filterOptions filtering, picker index mapping & deep layer relay
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');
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

function sleep(ms = 30) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForCondition(predicate, timeoutMs = 1500, intervalMs = 20) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return true;
    await sleep(intervalMs);
  }
  return false;
}

function hasClass(el, cls) {
  if (!el || !el.dom || !el.dom.className) return false;
  return String(el.dom.className).split(/\s+/).some((c) => c === cls || c.endsWith('--' + cls));
}

function collectJsonNodes(node, tagName, out = []) {
  if (!node || typeof node === 'string') return out;
  if (node.tagName === tagName) out.push(node);
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      collectJsonNodes(child, tagName, out);
    }
  }
  return out;
}

function getJsonAttr(jsonNode, attrName) {
  if (!jsonNode || !Array.isArray(jsonNode.attrs)) return undefined;
  const found = jsonNode.attrs.find((a) => a.name === attrName);
  return found ? found.value : undefined;
}

async function runBasicV1Tests() {
  console.log('================================================================');
  console.log('🧪 Running Basic Catalog v1 UI Templates & Interactions Suite');
  console.log('================================================================\n');

  setupDomEnvironment();

  const simulate = require('miniprogram-simulate');
  const { A2UIEngine } = require('../miniprogram/core/engine');
  const compPath = path.resolve(__dirname, '../miniprogram/components/a2ui-surface/a2ui-surface');
  const compId = simulate.load(compPath, { rootPath: path.resolve(__dirname, '../miniprogram') });

  try {
    // ----------------------------------------------------------------
    // 1. Video posterUrl || poster & Divider axis & Icon svgDataUri & DateTimeInput bounds
    // ----------------------------------------------------------------
    console.log('👉 [1/6] Verify Video posterUrl, Divider axis, Icon svgDataUri, and DateTimeInput min/max bounds');
    {
      const comp = simulate.render(compId, { surfaceId: 'basic_v1_static' });
      const parent = document.createElement('div');
      comp.attach(parent);

      comp.setData({
        localRenderTree: {
          id: 'root',
          uiKey: 'root',
          component: 'Column',
          children: [
            {
              id: 'vid_url',
              uiKey: 'vid_url',
              component: 'Video',
              url: 'https://example.com/v1.mp4',
              posterUrl: 'https://example.com/p1.jpg',
              poster: 'https://example.com/legacy.jpg',
            },
            {
              id: 'vid_legacy',
              uiKey: 'vid_legacy',
              component: 'Video',
              url: 'https://example.com/v2.mp4',
              poster: 'https://example.com/p2.jpg',
            },
            {
              id: 'div_h',
              uiKey: 'div_h',
              component: 'Divider',
            },
            {
              id: 'div_v',
              uiKey: 'div_v',
              component: 'Divider',
              axis: 'vertical',
            },
            {
              id: 'icon_svg',
              uiKey: 'icon_svg',
              component: 'Icon',
              name: 'customSvg',
              svgDataUri: 'data:image/svg+xml;utf8,%3Csvg%3E%3C/svg%3E',
              iconGlyph: '✦',
            },
            {
              id: 'icon_glyph',
              uiKey: 'icon_glyph',
              component: 'Icon',
              name: 'star',
              iconGlyph: '⭐',
            },
            {
              id: 'dt_bounded',
              uiKey: 'dt_bounded',
              component: 'DateTimeInput',
              label: 'Appointment',
              enableDate: true,
              enableTime: true,
              dateValue: '2026-06-15',
              timeValue: '10:30',
              minDate: '2026-01-01',
              maxDate: '2026-12-31',
              minTime: '08:00',
              maxTime: '18:00',
              valuePath: '/appointment',
            },
          ],
        },
      });

      // Video posterUrl || poster
      const treeJson = comp.toJSON();
      const videoJsons = collectJsonNodes(treeJson, 'wx-video');
      assert.strictEqual(videoJsons.length, 2, 'Two Video components should render');
      assert.strictEqual(getJsonAttr(videoJsons[0], 'poster'), 'https://example.com/p1.jpg', 'posterUrl must take precedence');
      assert.strictEqual(getJsonAttr(videoJsons[1], 'poster'), 'https://example.com/p2.jpg', 'poster fallback must work');

      // Divider horizontal vs vertical
      const dividers = comp.querySelectorAll('.a2ui-divider');
      assert.strictEqual(dividers.length, 2, 'Two Divider components should render');
      assert.ok(hasClass(dividers[0], 'a2ui-divider-horizontal'), 'Default divider must have horizontal class');
      assert.ok(!hasClass(dividers[0], 'a2ui-divider-vertical'));
      assert.ok(hasClass(dividers[1], 'a2ui-divider-vertical'), 'Vertical divider must have vertical class');

      // Icon svgDataUri vs iconGlyph
      const icons = comp.querySelectorAll('.a2ui-icon');
      assert.strictEqual(icons.length, 2);
      const imageJsons = collectJsonNodes(treeJson, 'wx-image');
      assert.strictEqual(imageJsons.length, 1, 'Icon with svgDataUri must render wx-image');
      assert.strictEqual(getJsonAttr(imageJsons[0], 'class'), 'a2ui-icon-svg');
      assert.strictEqual(getJsonAttr(imageJsons[0], 'src'), 'data:image/svg+xml;utf8,%3Csvg%3E%3C/svg%3E');
      assert.strictEqual(getJsonAttr(imageJsons[0], 'mode'), 'aspectFit');
      assert.strictEqual(comp.querySelectorAll('.a2ui-icon-svg').length, 1);
      assert.strictEqual(icons[0].dom.querySelectorAll('wx-text').length, 0, 'SVG icon must not render fallback glyph text');
      assert.strictEqual(icons[1].dom.querySelectorAll('wx-image').length, 0, 'Glyph icon must not render wx-image');
      assert.strictEqual(icons[1].dom.textContent.trim(), '⭐');

      // DateTimeInput start / end bounds
      const pickerJsons = collectJsonNodes(treeJson, 'wx-picker');
      assert.strictEqual(pickerJsons.length, 2, 'Date and Time pickers should render');
      assert.strictEqual(getJsonAttr(pickerJsons[0], 'mode'), 'date');
      assert.strictEqual(getJsonAttr(pickerJsons[0], 'start'), '2026-01-01');
      assert.strictEqual(getJsonAttr(pickerJsons[0], 'end'), '2026-12-31');
      assert.strictEqual(getJsonAttr(pickerJsons[1], 'mode'), 'time');
      assert.strictEqual(getJsonAttr(pickerJsons[1], 'start'), '08:00');
      assert.strictEqual(getJsonAttr(pickerJsons[1], 'end'), '18:00');

      comp.detach();
      console.log('   ✓ Video, Divider, Icon SVG, and DateTimeInput bounds verified');
    }

    // ----------------------------------------------------------------
    // 2. WXSS rules for Button variants and Divider vertical
    // ----------------------------------------------------------------
    console.log('👉 [2/6] Verify WXSS declarations for Button variants & Divider vertical');
    {
      const wxssPath = path.resolve(__dirname, '../miniprogram/components/a2ui-surface/a2ui-surface.wxss');
      const wxss = fs.readFileSync(wxssPath, 'utf8');
      assert.ok(wxss.includes('.a2ui-btn-borderless'), 'WXSS must define .a2ui-btn-borderless');
      assert.ok(wxss.includes('.a2ui-btn-default'), 'WXSS must define .a2ui-btn-default');
      assert.ok(wxss.includes('.a2ui-divider-vertical'), 'WXSS must define .a2ui-divider-vertical');
      assert.ok(wxss.includes('.a2ui-icon-svg'), 'WXSS must define .a2ui-icon-svg');
      assert.ok(wxss.includes('.a2ui-choice-filter'), 'WXSS must define .a2ui-choice-filter');
      assert.ok(wxss.includes('.a2ui-audio-toggle'), 'WXSS must define .a2ui-audio-toggle');
      console.log('   ✓ WXSS rules verified');
    }

    // ----------------------------------------------------------------
    // 3. Button variants rendering & engine.executeAction integration
    // ----------------------------------------------------------------
    console.log('👉 [3/6] Verify Button variants & dispatchTapEvent executeAction handling');
    {
      const comp = simulate.render(compId, { surfaceId: 'surf_btn_exec' });
      const parent = document.createElement('div');
      comp.attach(parent);

      const tree = {
        id: 'root',
        uiKey: 'root',
        component: 'Column',
        children: [
          {
            id: 'btn_local',
            uiKey: 'btn_local',
            component: 'Button',
            variant: 'borderless',
            text: 'Copy Link',
            action: { functionCall: { '@call': 'setClipboard', args: { data: 'https://a2ui.org' } } },
          },
          {
            id: 'btn_outbound',
            uiKey: 'btn_outbound',
            component: 'Button',
            variant: 'default',
            text: 'Agent Call',
            action: { functionCall: { '@call': 'agentFn', args: {} } },
          },
          {
            id: 'btn_legacy',
            uiKey: 'btn_legacy',
            component: 'Button',
            variant: 'primary',
            text: 'Legacy Submit',
            action: { event: { name: 'submit', context: {} } },
          },
        ],
      };

      const outboundListeners = new Set();
      let createActionCalled = 0;
      let dispatchedOutboundCount = 0;
      const sampleOutbound = {
        version: 'v1.0',
        action: { name: 'agent_call', surfaceId: 'surf_btn_exec', sourceComponentId: 'btn_outbound', context: {} },
      };
      const legacyOutbound = {
        version: 'v1.0',
        action: { name: 'submit', surfaceId: 'surf_btn_exec', sourceComponentId: 'btn_legacy', context: {} },
      };

      const mockEngine = {
        surfaces: new Map([['surf_btn_exec', { surfaceId: 'surf_btn_exec' }]]),
        addOutboundListener(fn) {
          outboundListeners.add(fn);
          return () => outboundListeners.delete(fn);
        },
        dispatchOutbound(msg) {
          dispatchedOutboundCount++;
          for (const fn of outboundListeners) fn(msg);
        },
        getRenderTree() {
          return tree;
        },
        executeAction(sId, cId) {
          if (cId === 'btn_local') {
            return { handled: true, result: { success: true } };
          }
          if (cId === 'btn_outbound') {
            return { handled: true, outbound: sampleOutbound };
          }
          return { handled: false };
        },
        createActionMessage(sId, cId) {
          createActionCalled++;
          if (cId === 'btn_legacy') return legacyOutbound;
          return null;
        },
      };

      comp.instance.setEngine(mockEngine);

      const actionEvents = [];
      const a2uiEvents = [];
      comp.addEventListener('action', (e) => actionEvents.push(e.detail));
      comp.addEventListener('a2uiEvent', (e) => a2uiEvents.push(e.detail));

      const btns = comp.querySelectorAll('.a2ui-btn');
      assert.strictEqual(btns.length, 3);
      assert.ok(hasClass(btns[0], 'a2ui-btn-borderless'));
      assert.ok(hasClass(btns[1], 'a2ui-btn-default'));
      assert.ok(hasClass(btns[2], 'a2ui-btn-primary'));

      // 3a. Local functionCall handled without outbound
      btns[0].dispatchEvent('tap');
      await waitForCondition(() => actionEvents.length === 1);
      assert.strictEqual(actionEvents[0].componentId, 'btn_local');
      assert.deepStrictEqual(actionEvents[0].result, { success: true });
      assert.strictEqual(a2uiEvents.length, 0, 'Local functionCall without outbound should not emit a2uiEvent');
      assert.strictEqual(createActionCalled, 0);

      // 3b. executeAction returning { handled: true, outbound }
      btns[1].dispatchEvent('tap');
      await waitForCondition(() => actionEvents.length === 2);
      assert.strictEqual(dispatchedOutboundCount, 1, 'Outbound must be dispatched once');
      assert.strictEqual(a2uiEvents.length, 1, 'a2uiEvent must fire once');
      assert.strictEqual(actionEvents[1].eventMessage, sampleOutbound);

      // 3c. executeAction returning { handled: false } falls back to createActionMessage
      btns[2].dispatchEvent('tap');
      await waitForCondition(() => actionEvents.length === 3);
      assert.strictEqual(createActionCalled, 1, 'Legacy action.event must fall back to createActionMessage');
      assert.strictEqual(dispatchedOutboundCount, 2);
      assert.strictEqual(a2uiEvents.length, 2);
      assert.strictEqual(actionEvents[2].action.name, 'submit');

      // 3d. executeAction that internally dispatches outbound must not double-dispatch
      let doubleCheckDispatched = 0;
      const internalOutbound = { version: 'v1.0', action: { name: 'internal_out', context: {} } };
      mockEngine.dispatchOutbound = (msg) => {
        doubleCheckDispatched++;
        for (const fn of outboundListeners) fn(msg);
      };
      mockEngine.executeAction = () => {
        mockEngine.dispatchOutbound(internalOutbound);
        return { handled: true, outbound: internalOutbound };
      };
      const prevA2uiCount = a2uiEvents.length;
      const prevActionCount = actionEvents.length;
      btns[1].dispatchEvent('tap');
      await waitForCondition(() => actionEvents.length === prevActionCount + 1);
      assert.strictEqual(doubleCheckDispatched, 1, 'Already-dispatched outbound must not be re-dispatched');
      assert.strictEqual(a2uiEvents.length, prevA2uiCount + 1, 'a2uiEvent must not fire twice');

      comp.detach();
      console.log('   ✓ Button variants & executeAction (local, outbound, fallback, no-double-dispatch) verified');

      // 3e. Real A2UIEngine integration with action.functionCall & action.event
      const realSurfaceId = 'surf_real_exec';
      const realEngine = new A2UIEngine();
      realEngine.process([
        { createSurface: { surfaceId: realSurfaceId } },
        {
          updateComponents: {
            surfaceId: realSurfaceId,
            components: [
              { id: 'root', component: 'Column', children: ['real_fc_btn', 'real_ev_btn'] },
              {
                id: 'real_fc_btn',
                component: 'Button',
                variant: 'borderless',
                text: 'Copy Real',
                action: { functionCall: { '@call': 'setClipboard', args: { data: 'hello-v1' } } },
              },
              {
                id: 'real_ev_btn',
                component: 'Button',
                variant: 'default',
                text: 'Event Real',
                action: { event: { name: 'real_submit', context: {} } },
              },
            ],
          },
        },
      ]);

      const realComp = simulate.render(compId, { surfaceId: realSurfaceId });
      const realParent = document.createElement('div');
      realComp.attach(realParent);
      realComp.instance.setEngine(realEngine);

      const realActions = [];
      const realA2uiEvents = [];
      realComp.addEventListener('action', (e) => realActions.push(e.detail));
      realComp.addEventListener('a2uiEvent', (e) => realA2uiEvents.push(e.detail));

      const realBtns = realComp.querySelectorAll('.a2ui-btn');
      assert.strictEqual(realBtns.length, 2);

      realBtns[0].dispatchEvent('tap');
      await waitForCondition(() => realActions.length === 1);
      assert.strictEqual(realActions[0].functionName, 'setClipboard');
      assert.deepStrictEqual(realActions[0].result, { success: true, data: 'hello-v1', text: 'hello-v1' });
      assert.strictEqual(realEngine._clipboard, 'hello-v1');
      assert.strictEqual(realA2uiEvents.length, 0, 'Local functionCall must not emit outbound a2uiEvent');

      realBtns[1].dispatchEvent('tap');
      await waitForCondition(() => realActions.length === 2);
      assert.strictEqual(realActions[1].action.name, 'real_submit');
      assert.strictEqual(realA2uiEvents.length, 1);

      realComp.detach();
      console.log('   ✓ Real A2UIEngine executeAction(functionCall & event) integration verified');
    }

    // ----------------------------------------------------------------
    // 4. AudioPlayer playback toggle, InnerAudioContext lifecycle & cleanup
    // ----------------------------------------------------------------
    console.log('👉 [4/6] Verify AudioPlayer UI, InnerAudioContext mocking & detached/clear cleanup');
    {
      // 4a. Headless fallback toggle in miniprogram-simulate (no wx.createInnerAudioContext)
      const comp = simulate.render(compId, { surfaceId: 'surf_audio' });
      const parent = document.createElement('div');
      comp.attach(parent);

      comp.setData({
        localRenderTree: {
          id: 'root',
          uiKey: 'root',
          component: 'Column',
          children: [
            {
              id: 'audio_1',
              uiKey: 'audio_1',
              component: 'AudioPlayer',
              url: 'https://example.com/podcast.mp3',
              description: 'Episode 42: Designing A2UI',
            },
            {
              id: 'audio_2',
              uiKey: 'audio_2',
              component: 'AudioPlayer',
              url: 'https://example.com/fallback.mp3',
              title: 'Fallback Title',
            },
          ],
        },
      });

      const titles = comp.querySelectorAll('.a2ui-audio-title');
      assert.strictEqual(titles.length, 2);
      assert.strictEqual(titles[0].dom.textContent.trim(), 'Episode 42: Designing A2UI');
      assert.strictEqual(titles[1].dom.textContent.trim(), 'Fallback Title');

      const toggleBtns = comp.querySelectorAll('.a2ui-audio-toggle');
      assert.strictEqual(toggleBtns.length, 2);
      assert.strictEqual(comp.querySelectorAll('.a2ui-audio-status')[0].dom.textContent.trim(), 'Paused');

      toggleBtns[0].dispatchEvent('tap');
      await waitForCondition(() => comp.data.uiState.audio_1_playing === true);
      assert.strictEqual(comp.querySelectorAll('.a2ui-audio-status')[0].dom.textContent.trim(), 'Playing');
      assert.ok(hasClass(comp.querySelectorAll('.a2ui-audio-toggle')[0], 'playing'));

      toggleBtns[0].dispatchEvent('tap');
      await waitForCondition(() => comp.data.uiState.audio_1_playing === false);
      assert.strictEqual(comp.querySelectorAll('.a2ui-audio-status')[0].dom.textContent.trim(), 'Paused');

      comp.detach();

      // 4b. Mock wx.createInnerAudioContext to verify play/pause/onEnded/stop/destroy on clear() & detached()
      const createdContexts = [];
      const prevWx = global.wx;
      global.wx = {
        createInnerAudioContext() {
          const ctx = {
            src: '',
            played: 0,
            paused: 0,
            stopped: 0,
            destroyed: 0,
            _onEnded: null,
            play() { this.played++; },
            pause() { this.paused++; },
            stop() { this.stopped++; },
            destroy() { this.destroyed++; },
            onEnded(cb) { this._onEnded = cb; },
            onError() {},
            onStop() {},
          };
          createdContexts.push(ctx);
          return ctx;
        },
      };

      try {
        let componentDef = null;
        const prevComp = global.Component;
        global.Component = (def) => { componentDef = def; };
        delete require.cache[require.resolve('../miniprogram/components/a2ui-surface/a2ui-surface.js')];
        require('../miniprogram/components/a2ui-surface/a2ui-surface.js');
        global.Component = prevComp;

        const mockInst = {
          data: { surfaceId: 's_aud', uiState: {}, localRenderTree: null },
          setData(patch) {
            for (const [k, v] of Object.entries(patch)) {
              if (k.startsWith('uiState.')) {
                this.data.uiState[k.slice(8)] = v;
              } else {
                this.data[k] = v;
              }
            }
          },
          triggerEvent() {},
        };
        Object.assign(mockInst, componentDef.methods);
        componentDef.lifetimes.attached.call(mockInst);

        // Play
        mockInst.onAudioToggle({
          currentTarget: { dataset: { id: 'a1', url: 'https://a.mp3', uikey: 'a1' } },
        });
        assert.strictEqual(createdContexts.length, 1);
        assert.strictEqual(createdContexts[0].src, 'https://a.mp3');
        assert.strictEqual(createdContexts[0].played, 1);
        assert.strictEqual(mockInst.data.uiState.a1_playing, true);

        // Pause
        mockInst.onAudioToggle({
          currentTarget: { dataset: { id: 'a1', url: 'https://a.mp3', uikey: 'a1' } },
        });
        assert.strictEqual(createdContexts[0].paused, 1);
        assert.strictEqual(mockInst.data.uiState.a1_playing, false);

        // Play again then simulate natural end via onEnded
        mockInst.onAudioToggle({
          currentTarget: { dataset: { id: 'a1', url: 'https://a.mp3', uikey: 'a1' } },
        });
        assert.strictEqual(mockInst.data.uiState.a1_playing, true);
        createdContexts[0]._onEnded();
        assert.strictEqual(mockInst.data.uiState.a1_playing, false);

        // clear() must stop and destroy active context
        mockInst.clear();
        assert.strictEqual(createdContexts[0].stopped, 1);
        assert.strictEqual(createdContexts[0].destroyed, 1);

        // Play new audio and detached() must stop and destroy
        mockInst.onAudioToggle({
          currentTarget: { dataset: { id: 'a2', url: 'https://b.mp3', uikey: 'a2' } },
        });
        assert.strictEqual(createdContexts.length, 2);
        componentDef.lifetimes.detached.call(mockInst);
        assert.strictEqual(createdContexts[1].stopped, 1);
        assert.strictEqual(createdContexts[1].destroyed, 1);
      } finally {
        if (prevWx === undefined) {
          delete global.wx;
        } else {
          global.wx = prevWx;
        }
      }

      console.log('   ✓ AudioPlayer rendering, toggle, InnerAudioContext lifecycle & cleanup verified');
    }

    // ----------------------------------------------------------------
    // 5. ChoicePicker filterable (chips, checkbox, picker + WXS tools.filterOptions)
    // ----------------------------------------------------------------
    console.log('👉 [5/6] Verify ChoicePicker filterable input, WXS filtering & picker index resolution');
    {
      const surfaceId = 'surf_choice_filter';
      const engine = new A2UIEngine();
      engine.process([
        { createSurface: { surfaceId } },
        {
          updateDataModel: {
            surfaceId,
            data: { chipVal: ['alpha'], multiVal: ['alpha'], pickVal: ['alpha'] },
          },
        },
        {
          updateComponents: {
            surfaceId,
            components: [
              { id: 'root', component: 'Column', children: ['cp_chips', 'cp_multi', 'cp_pick', 'cp_plain'] },
              {
                id: 'cp_chips',
                component: 'ChoicePicker',
                label: 'Chips Filter',
                displayStyle: 'chips',
                filterable: true,
                value: { '@path': '/chipVal' },
                options: [
                  { label: 'Alpha Option', value: 'alpha' },
                  { label: 'Beta Option', value: 'beta' },
                  { label: 'Gamma Option', value: 'gamma' },
                ],
              },
              {
                id: 'cp_multi',
                component: 'ChoicePicker',
                label: 'Multi Filter',
                displayStyle: 'checkbox',
                mutuallyExclusive: false,
                filterable: true,
                value: { '@path': '/multiVal' },
                options: [
                  { label: 'Alpha Option', value: 'alpha' },
                  { label: 'Beta Option', value: 'beta' },
                ],
              },
              {
                id: 'cp_pick',
                component: 'ChoicePicker',
                label: 'Picker Filter',
                filterable: true,
                value: { '@path': '/pickVal' },
                options: [
                  { label: 'Alpha Option', value: 'alpha' },
                  { label: 'Dark Theme', value: 'dark' },
                ],
              },
              {
                id: 'cp_plain',
                component: 'ChoicePicker',
                label: 'Plain Picker',
                value: { '@path': '/pickVal' },
                options: [
                  { label: 'Alpha Option', value: 'alpha' },
                ],
              },
            ],
          },
        },
      ]);

      const comp = simulate.render(compId, { surfaceId });
      const parent = document.createElement('div');
      comp.attach(parent);
      comp.instance.setEngine(engine);

      // Only the 3 filterable ChoicePickers should render .a2ui-choice-filter
      const filterInputs = comp.querySelectorAll('.a2ui-choice-filter');
      assert.strictEqual(filterInputs.length, 3, 'Exactly 3 filter inputs should render for filterable ChoicePickers');

      // Initially 3 chips visible
      assert.strictEqual(comp.querySelectorAll('.a2ui-choice-chip').length, 3);

      // Filter chips by "beta"
      filterInputs[0].dispatchEvent('input', { detail: { value: 'beta' } });
      await waitForCondition(() => comp.querySelectorAll('.a2ui-choice-chip').length === 1);
      const filteredChip = comp.querySelector('.a2ui-choice-chip');
      assert.strictEqual(filteredChip.dom.textContent.trim(), 'Beta Option');

      // Tap filtered chip -> selects 'beta'
      filteredChip.dispatchEvent('tap');
      const surface = engine.surfaces.get(surfaceId);
      const chipUpdated = await waitForCondition(
        () => Array.isArray(surface.dataModel.chipVal) && surface.dataModel.chipVal[0] === 'beta'
      );
      assert.strictEqual(chipUpdated, true);

      // Clear filter -> 3 chips visible again
      filterInputs[0].dispatchEvent('input', { detail: { value: '' } });
      await waitForCondition(() => comp.querySelectorAll('.a2ui-choice-chip').length === 3);

      // Filter checkbox mode by "beta"
      assert.strictEqual(comp.querySelectorAll('.a2ui-choice-multi-item').length, 2);
      filterInputs[1].dispatchEvent('input', { detail: { value: 'beta' } });
      await waitForCondition(() => comp.querySelectorAll('.a2ui-choice-multi-item').length === 1);
      assert.strictEqual(comp.querySelector('.a2ui-choice-multi-label').dom.textContent.trim(), 'Beta Option');

      // Filter selector picker by "dark", then pick index 0 -> must resolve to 'dark' (not 'alpha')
      filterInputs[2].dispatchEvent('input', { detail: { value: 'dark' } });
      await waitForCondition(() => comp.data.uiState.cp_pick_filter === 'dark');
      const pickerJsons = collectJsonNodes(comp.toJSON(), 'wx-picker');
      assert.strictEqual(getJsonAttr(pickerJsons[0], 'range').length, 1, 'Filtered picker range must contain 1 option');
      assert.strictEqual(getJsonAttr(pickerJsons[0], 'range')[0].value, 'dark');
      const pickerEl = comp.querySelectorAll('.a2ui-choice-picker')[0];
      pickerEl.dispatchEvent('change', { detail: { value: 0 } });
      const pickUpdated = await waitForCondition(
        () => Array.isArray(surface.dataModel.pickVal) && surface.dataModel.pickVal[0] === 'dark'
      );
      assert.strictEqual(pickUpdated, true, 'Filtered picker index 0 must resolve to filtered option "dark"');

      comp.detach();
      console.log('   ✓ ChoicePicker filterable WXS filtering & filtered picker index mapping verified');
    }

    // ----------------------------------------------------------------
    // 6. Deep nesting (>= 5 levels) through a2ui-surface-layer
    // ----------------------------------------------------------------
    console.log('👉 [6/6] Verify deep-nested AudioPlayer & ChoicePicker filter relay through a2ui-surface-layer');
    {
      const surfaceId = 'surf_deep_layer';
      const engine = new A2UIEngine();
      engine.process([
        { createSurface: { surfaceId } },
        {
          updateDataModel: {
            surfaceId,
            data: { deepChoice: ['one'] },
          },
        },
        {
          updateComponents: {
            surfaceId,
            components: [
              { id: 'root', component: 'Column', children: ['c1'] },
              { id: 'c1', component: 'Column', children: ['c2'] },
              { id: 'c2', component: 'Column', children: ['c3'] },
              { id: 'c3', component: 'Column', children: ['c4'] },
              { id: 'c4', component: 'Column', children: ['c5'] },
              { id: 'c5', component: 'Column', children: ['deep_audio', 'deep_choice'] },
              {
                id: 'deep_audio',
                component: 'AudioPlayer',
                url: 'https://example.com/deep.mp3',
                description: 'Deep Layer Audio',
              },
              {
                id: 'deep_choice',
                component: 'ChoicePicker',
                label: 'Deep Choice',
                displayStyle: 'chips',
                filterable: true,
                value: { '@path': '/deepChoice' },
                options: [
                  { label: 'One', value: 'one' },
                  { label: 'Two', value: 'two' },
                ],
              },
            ],
          },
        },
      ]);

      const comp = simulate.render(compId, { surfaceId });
      const parent = document.createElement('div');
      comp.attach(parent);
      comp.instance.setEngine(engine);

      // Verify rendered inside a2ui-surface-layer (depth >= 5)
      const layerRoot = comp.querySelector('.a2ui-surface >>> .a2ui-layer-root');
      assert.ok(layerRoot, 'Depth >= 5 must render via a2ui-surface-layer');

      const deepAudioToggle = comp.querySelector('.a2ui-surface >>> .a2ui-audio-toggle');
      assert.ok(deepAudioToggle, 'Deep AudioPlayer toggle button must render');
      deepAudioToggle.dispatchEvent('tap');
      await waitForCondition(() => comp.data.uiState.deep_audio_playing === true);
      assert.strictEqual(comp.data.uiState.deep_audio_playing, true, 'Deep audio tap must relay to a2ui-surface');

      const deepFilterInput = comp.querySelector('.a2ui-surface >>> .a2ui-choice-filter');
      assert.ok(deepFilterInput, 'Deep ChoicePicker filter input must render');
      assert.strictEqual(comp.querySelectorAll('.a2ui-surface >>> .a2ui-choice-chip').length, 2);
      deepFilterInput.dispatchEvent('input', { detail: { value: 'two' } });
      await waitForCondition(() => comp.querySelectorAll('.a2ui-surface >>> .a2ui-choice-chip').length === 1);
      assert.strictEqual(comp.querySelector('.a2ui-surface >>> .a2ui-choice-chip').dom.textContent.trim(), 'Two');

      comp.detach();
      console.log('   ✓ Deep a2ui-surface-layer relay for AudioPlayer & ChoicePicker filter verified');
    }

    console.log('\n================================================================');
    console.log('🎉 All Basic Catalog v1 UI & interaction tests passed 100%!');
    console.log('================================================================\n');
  } finally {
    teardownDomEnvironment();
  }
}

if (require.main === module) {
  runBasicV1Tests().catch((err) => {
    console.error('❌ Basic v1 components test failed:', err);
    process.exit(1);
  });
}

module.exports = { runBasicV1Tests };
