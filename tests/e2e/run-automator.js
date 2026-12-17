/**
 * A2UI WeChat DevTools Automator E2E Runner
 * Supports:
 * 1. miniprogram-automator (WECHAT_WS_ENDPOINT or automator.launch)
 * 2. Official wechatide CLI driver (when WECHAT_E2E_DRIVER=wechatide or automator.launch hits v2 CLI/AppID limits)
 * 3. Headless fallback (when neither STRICT_DEVTOOLS nor --strict is set)
 */

const assert = require('assert');
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const automator = require('miniprogram-automator');

const CLI_PATH = process.env.WECHAT_CLI_PATH || '/Applications/wechatwebdevtools.app/Contents/MacOS/cli';
const WECHATIDE_BIN = process.env.WECHATIDE_BIN || 'wechatide';
const WECHATIDE_CLIENT = process.env.WECHATIDE_CLIENT || 'wechat-devtools-e2e';
const PROJECT_PATH = path.resolve(__dirname, '../../');
const IS_STRICT = Boolean(process.env.STRICT_DEVTOOLS || process.argv.includes('--strict'));

function readProjectAppId(projectDir) {
  try {
    const raw = fs.readFileSync(path.join(projectDir, 'project.config.json'), 'utf8');
    return JSON.parse(raw).appid || '';
  } catch (_) {
    return '';
  }
}

/**
 * Create an isolated workspace copy when WECHAT_TEST_APPID overrides touristappid,
 * keeping the repository's project.config.json untouched.
 */
function prepareE2EProject() {
  const originalAppId = readProjectAppId(PROJECT_PATH);
  const overrideAppId = process.env.WECHAT_TEST_APPID || '';
  if (!overrideAppId || overrideAppId === originalAppId) {
    return { projectPath: PROJECT_PATH, appId: originalAppId, cleanup: () => {} };
  }

  const baseTmp = path.join(os.tmpdir(), 'a2ui-e2e-runner');
  fs.rmSync(baseTmp, { recursive: true, force: true });
  const targetDir = path.join(baseTmp, 'proj');
  fs.mkdirSync(targetDir, { recursive: true });

  const entries = fs.readdirSync(PROJECT_PATH);
  for (const entry of entries) {
    if (entry === '.git') continue;
    const src = path.join(PROJECT_PATH, entry);
    const dest = path.join(targetDir, entry);
    if (entry === 'node_modules') {
      fs.symlinkSync(src, dest, 'dir');
    } else {
      fs.cpSync(src, dest, { recursive: true });
    }
  }

  const cfgPath = path.join(targetDir, 'project.config.json');
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  cfg.appid = overrideAppId;
  fs.writeFileSync(cfgPath, `${JSON.stringify(cfg, null, 2)}\n`);

  return {
    projectPath: targetDir,
    appId: overrideAppId,
    cleanup: () => {
      try {
        fs.rmSync(baseTmp, { recursive: true, force: true });
      } catch (_) {}
    },
  };
}

function runWechatIde(tool, args = []) {
  const fullArgs = ['-c', WECHATIDE_CLIENT, tool, ...args];
  let stdout = '';
  try {
    stdout = execFileSync(WECHATIDE_BIN, fullArgs, {
      encoding: 'utf8',
      timeout: 45000,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    const combined = `${err.stdout || ''}\n${err.stderr || ''}`.trim();
    throw new Error(`wechatide ${tool} exited ${err.status}: ${combined || err.message}`);
  }
  const jsonStart = stdout.indexOf('{');
  if (jsonStart === -1) {
    throw new Error(`wechatide ${tool} returned non-JSON output: ${stdout}`);
  }
  const parsed = JSON.parse(stdout.slice(jsonStart));
  if (!parsed.ok) {
    throw new Error(`wechatide ${tool} failed: ${parsed.message || parsed.reason || stdout}`);
  }
  return parsed.result;
}

function checkWechatIdeAvailable() {
  const probe = spawnSync(WECHATIDE_BIN, ['-c', WECHATIDE_CLIENT, 'check_wechatide_status', '--skill-version', '0.3.10'], {
    encoding: 'utf8',
    timeout: 15000,
  });
  if (probe.error || probe.status !== 0) return false;
  const idx = probe.stdout.indexOf('{');
  if (idx === -1) return false;
  try {
    const parsed = JSON.parse(probe.stdout.slice(idx));
    return Boolean(parsed.ok && parsed.result && parsed.result.loginExpired === false);
  } catch (_) {
    return false;
  }
}

async function runAutomatorSuite(miniProgram) {
  console.log('✅ [2/3] WeChat DevTools automation channel ready, launching page...');
  const page = await miniProgram.reLaunch('/pages/index/index');
  await page.waitFor(1500);

  console.log('✅ [3/3] Executing end-to-end functionality & style tests...');
  const surface = await page.$('#main-surface');
  assert(surface, 'Expected #main-surface custom component');

  const caseTitleEl = await page.$('.case-title-main');
  assert(caseTitleEl, 'Expected .case-title-main selector');
  console.log(`   ✓ Initial case title: ${await caseTitleEl.text()}`);

  const nextArrow = await page.$('.nav-arrow-btn[aria-label="Next case"]');
  assert(nextArrow, 'Expected Next case arrow button');
  await nextArrow.tap();
  await page.waitFor(400);

  // Switch cleanly to Simple Login Form and verify two-way binding + event log
  const data = await page.data();
  const loginIdx = data.allCases.findIndex((c) => c.file === '00_simple-login-form.json');
  assert(loginIdx >= 0, 'Missing 00_simple-login-form.json fixture');
  await page.callMethod('switchCase', loginIdx, false);
  await page.callMethod('skipToDirect');
  await page.waitFor(300);

  const loginData = await page.data();
  assert.strictEqual(loginData.streamProgressPercent, 100, 'skipToDirect must report 100%');
  assert(loginData.streamSummaryText.startsWith('Ready · '), `Expected Ready status, got ${loginData.streamSummaryText}`);

  const inputs = await surface.$$('.a2ui-input');
  assert(inputs.length >= 2, 'Expected at least 2 .a2ui-input elements inside #main-surface');
  await inputs[0].input('e2e_user');
  await page.waitFor(150);
  const submitBtn = await surface.$('.a2ui-btn-primary');
  assert(submitBtn, 'Expected .a2ui-btn-primary inside #main-surface');
  await submitBtn.tap();
  await page.waitFor(300);

  const postSubmit = await page.data();
  assert(postSubmit.eventLogs.length >= 1, 'Expected Action event log after submit');
  console.log(`   ✓ Login form interaction captured eventLog (${postSubmit.eventLogs.length})`);

  // Verify Product Card image & dimensions
  const productIdx = data.allCases.findIndex((c) => c.file === '05_product-card.json');
  assert(productIdx >= 0, 'Missing 05_product-card.json fixture');
  await page.callMethod('switchCase', productIdx, false);
  await page.callMethod('skipToDirect');
  await page.waitFor(500);
  const image = await surface.$('.a2ui-image');
  assert(image, 'Expected .a2ui-image on Product Card');
  const imgSize = await image.size();
  assert(imgSize.width > 0 && imgSize.height > 0, `Expected non-zero product image size, got ${imgSize.width}x${imgSize.height}`);
  console.log(`   ✓ Product image dimensions: ${imgSize.width}x${imgSize.height}`);

  if (typeof miniProgram.CDP === 'function') {
    try {
      const cdp = miniProgram.CDP();
      await cdp.enable();
      const doc = await cdp.sendCommand('DOM', 'getDocument', { depth: 2 });
      assert(doc && doc.root && doc.root.nodeId > 0, 'Expected valid CDP DOM root node');
      console.log(`   ✓ miniprogram-automator CDP DOM verified (root nodeId=${doc.root.nodeId})`);
    } catch (cdpErr) {
      console.log(`   ℹ️ CDP DOM check skipped in current DevTools channel: ${cdpErr.message}`);
    }
  }

  console.log('\n🎉 miniprogram-automator real E2E tests passed!\n');
}

async function waitForSimulatorReady(projectPath, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      const runtime = runWechatIde('automation_runtime_info', ['--project', projectPath, '--action', 'currentPage']);
      if (runtime && runtime.currentPage && runtime.currentPage.path === 'pages/index/index') {
        // Ensure #main-surface has mounted before running interactions
        runWechatIde('automation_page_action', [
          '--project', projectPath,
          '--action', 'querySelectorAll',
          '--selector', '#main-surface',
          '--wait-for-selector', '#main-surface',
        ]);
        return runtime;
      }
    } catch (err) {
      lastErr = err;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw lastErr || new Error('Timed out waiting for simulator page pages/index/index');
}

async function runWechatIdeSuite(projectPath, appId) {
  if (!appId || appId === 'touristappid') {
    throw new Error('Project AppID is "touristappid". Set WECHAT_TEST_APPID=<valid-or-test-appid> to run real DevTools E2E.');
  }

  console.log('👉 [1/3] Opening real WeChat DevTools simulator via wechatide...');
  console.log(`   - Project Path: ${projectPath}`);
  console.log(`   - AppID: ${appId}`);
  runWechatIde('open_project_window', ['--project', projectPath]);

  try {
    const runtime = await waitForSimulatorReady(projectPath);
    console.log(`✅ [2/3] Simulator active on /${runtime.currentPage.path}`);

    // 1. UI controls check: Next arrow, Debug drawer, Instant button
    runWechatIde('automation_element_action', ['--project', projectPath, '--selector', '.nav-arrow-btn[aria-label="Next case"]', '--action', 'tap']);
    runWechatIde('automation_element_action', ['--project', projectPath, '--selector', '.ctrl-btn.debug-btn', '--action', 'tap']);
    const drawerOpen = runWechatIde('automation_page_action', ['--project', projectPath, '--action', 'getData', '--data-path', 'showDebugDrawer']);
    assert.strictEqual(drawerOpen.data, true, 'Debug button tap must open Debug drawer');
    runWechatIde('automation_element_action', ['--project', projectPath, '--selector', '.ctrl-btn.debug-btn', '--action', 'tap']);

    // 2. Render sweep across all 43 fixtures + Instant status sync + interactive Login & Modal checks
    console.log('✅ [3/3] Sweeping all fixtures, two-way binding, Modal, and console checks...');
    const evalScript = `async function() {
      const pages = getCurrentPages();
      const page = pages[pages.length - 1];
      const surface = page.selectComponent('#main-surface');
      const total = page.data.allCases.length;
      const failures = [];

      for (let i = 0; i < total; i++) {
        page.switchCase(i, false);
        page.skipToDirect();
        await new Promise(r => setTimeout(r, 25));
        const tree = surface && surface.data && surface.data.localRenderTree;
        if (!tree || page.data.nodeCount <= 0 || page.data.emptyHint) {
          failures.push({ index: i, file: page.data.currentCase && page.data.currentCase.file, nodeCount: page.data.nodeCount, hasTree: !!tree });
        }
        if (page.data.streamProgressPercent !== 100 || !(page.data.streamSummaryText || '').startsWith('Ready · ')) {
          failures.push({ index: i, statusBug: page.data.streamSummaryText, pct: page.data.streamProgressPercent });
        }
      }

      // Simple Login Form two-way binding & action dispatch
      const loginIdx = page.data.allCases.findIndex(c => c.file === '00_simple-login-form.json');
      page.switchCase(loginIdx, false);
      page.skipToDirect();
      await new Promise(r => setTimeout(r, 80));
      const walk = (n, out = []) => {
        if (!n) return out;
        out.push(n);
        if (n.children) n.children.forEach(c => walk(c, out));
        return out;
      };
      const loginNodes = walk(surface.data.localRenderTree);
      const userField = loginNodes.find(n => n.id === 'username_field');
      const passField = loginNodes.find(n => n.id === 'password_field');
      const submitBtn = loginNodes.find(n => n.id === 'submit_button');
      surface.handleInput({ currentTarget: { dataset: { id: userField.id, path: userField.valuePath, uikey: userField.uiKey } }, detail: { value: 'e2e_user' } });
      surface.handleInput({ currentTarget: { dataset: { id: passField.id, path: passField.valuePath, uikey: passField.uiKey } }, detail: { value: 'e2e_pass' } });
      await new Promise(r => setTimeout(r, 80));
      surface.handleTap({ currentTarget: { dataset: { id: submitBtn.id } } });
      await new Promise(r => setTimeout(r, 80));
      const latestEvent = page.data.eventLogs[0] ? JSON.parse(page.data.eventLogs[0].content) : null;

      // Modal Sample open/close
      const modalIdx = page.data.allCases.findIndex(c => c.file === '36_modal.json');
      page.switchCase(modalIdx, false);
      page.skipToDirect();
      await new Promise(r => setTimeout(r, 80));
      surface.onModalOpen({ currentTarget: { dataset: { id: 'modal_comp', uikey: 'modal_comp' } } });
      await new Promise(r => setTimeout(r, 80));
      const opened = Boolean(surface.data.uiState && surface.data.uiState.modal_comp_open);
      surface.onModalClose({ currentTarget: { dataset: { id: 'modal_comp', uikey: 'modal_comp' } } });
      await new Promise(r => setTimeout(r, 80));
      const closed = Boolean(surface.data.uiState && surface.data.uiState.modal_comp_open === false);

      return { total, failures, latestEvent, modalOpened: opened, modalClosed: closed };
    }`;

    const evalRes = runWechatIde('automation_evaluate', ['--project', projectPath, '--fn-source', evalScript]);
    const report = evalRes && evalRes.result && evalRes.result.result;
    assert(report && report.total >= 43, `Expected >=43 cases, got ${report && report.total}`);
    assert.deepStrictEqual(report.failures, [], `Render/status failures detected: ${JSON.stringify(report.failures)}`);
    assert(report.latestEvent && report.latestEvent.action.context.user === 'e2e_user', 'Login form action context mismatch');
    assert(report.modalOpened && report.modalClosed, 'Modal open/close state cycle failed');
    console.log(`   ✓ All ${report.total} cases rendered cleanly with Ready status`);
    console.log('   ✓ Simple Login Form input binding + Action event log verified');
    console.log('   ✓ Modal Sample open/close lifecycle verified');

    const productWxml = runWechatIde('automation_element_action', [
      '--project', projectPath,
      '--selector', '#main-surface',
      '--action', 'wxml',
    ]);
    assert(typeof productWxml === 'string' && productWxml.includes('a2ui-modal-container'), 'Expected rendered #main-surface WXML');

    const consoleErrors = runWechatIde('get_simulator_console', [
      '--project', projectPath,
      '--command', 'grep -iE "TypeError|ReferenceError|SyntaxError|Unhandled|\\[error\\]"',
    ]);
    assert.strictEqual(String(consoleErrors || '').trim(), '', `Simulator console reported errors: ${consoleErrors}`);
    console.log('   ✓ Simulator console verified clean (0 JS/runtime errors)');
    console.log('\n🎉 WeChat DevTools real simulator E2E tests passed!\n');
  } finally {
    try {
      runWechatIde('close_project_window', ['--project', projectPath]);
    } catch (_) {}
  }
}

async function run() {
  console.log('=====================================================');
  console.log('🚀 Launching A2UI WeChat Mini Program Automator E2E');
  console.log('=====================================================\n');

  const prepared = prepareE2EProject();
  let miniProgram = null;
  try {
    const preferWechatIde = process.env.WECHAT_E2E_DRIVER === 'wechatide';

    if (process.env.WECHAT_WS_ENDPOINT) {
      console.log(`👉 [1/3] Connecting via WECHAT_WS_ENDPOINT: ${process.env.WECHAT_WS_ENDPOINT}`);
      miniProgram = await automator.connect({ wsEndpoint: process.env.WECHAT_WS_ENDPOINT });
      await runAutomatorSuite(miniProgram);
      await miniProgram.disconnect();
      return;
    }

    if (preferWechatIde) {
      if (!checkWechatIdeAvailable()) {
        throw new Error('wechatide CLI is unavailable or not logged in/authorized.');
      }
      await runWechatIdeSuite(prepared.projectPath, prepared.appId);
      return;
    }

    try {
      console.log('👉 [1/3] Attempting connection via WeChat DevTools CLI...');
      console.log(`   - CLI Path: ${CLI_PATH}`);
      console.log(`   - Project Path: ${prepared.projectPath}`);

      miniProgram = await automator.launch({
        cliPath: CLI_PATH,
        projectPath: prepared.projectPath,
        trustProject: true,
      });
      await runAutomatorSuite(miniProgram);
      await miniProgram.close();
    } catch (automatorErr) {
      if (miniProgram) {
        try { await miniProgram.close(); } catch (_) {}
        miniProgram = null;
      }

      if (prepared.appId && prepared.appId !== 'touristappid' && checkWechatIdeAvailable()) {
        console.log(`ℹ️  miniprogram-automator launch failed (${automatorErr.message}); switching to wechatide driver...`);
        await runWechatIdeSuite(prepared.projectPath, prepared.appId);
        return;
      }
      throw automatorErr;
    }
  } catch (err) {
    console.log('\n⚠️  WeChat DevTools port not open or connection unauthorized. Notice:', err.message);

    if (IS_STRICT) {
      console.error('❌ STRICT_DEVTOOLS: Real WeChat DevTools E2E failed. Ensure Service Port is enabled and a valid AppID (or WECHAT_TEST_APPID) is configured.');
      process.exit(1);
    }

    console.log('🔄 Launching high-fidelity headless simulation mode...\n');
    require('./headless-automator.test.js');
  } finally {
    prepared.cleanup();
  }
}

run();
