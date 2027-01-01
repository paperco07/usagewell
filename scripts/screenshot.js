// Drives the real desktop app with synthetic data, saves screenshots, and fails on any console error.
//   USAGEWELL_DATA_HOME=<demo folder> node scripts/screenshot.js <output folder> [demo|empty|error|loading|flow|edge|matrix|keyboard [filter,...]]
// demo: every view, theme, and size. flow: uses every control and checks the result. empty/error: those states.
// loading: the first read, held at every step, its failures, and the retry.
// edge: strong zoom, partly failed reads, focus, a new day, blocked WebRTC, and closing right after a change.
// matrix: every view in both themes for real screens and Windows display scaling, with automatic layout, size, and contrast checks.
// keyboard: real key presses at every matrix size, in every view, with figures, after a failed refresh, and after a failed first read.
//   Every control and scrolling area must be reachable, visible while focused, and usable. All details: keyboard-report.json.
//   Filters for both: 1920x1080@125 (one), 1920x1080 or default (every scale), @125 (one scale), larger (large text). All details: matrix-report.json.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(process.argv.findIndex((a) => a.endsWith('screenshot.js')) + 1).filter((a) => !a.startsWith('--'));
const [out, scenario = 'demo', filter = ''] = args;
const SCENARIOS = ['demo', 'empty', 'error', 'loading', 'flow', 'edge', 'matrix', 'keyboard'];
const BY_SIZE = ['matrix', 'keyboard'].includes(scenario);

// ---- Matrix settings ----
const LIMITS = { font: 12, target: 28, glyph: 16, text: 4.5, largeText: 3, border: 3 };
const TASKBAR = 48, TITLE_BAR = 32; // In DIPs, so both grow with the scaling.
const PER_PROCESS = scenario === 'keyboard' ? 1 : 3, PARALLEL = 3, SECONDS = scenario === 'keyboard' ? 240 : 90;
const CHECKS = scenario === 'keyboard' ? {
  reach: 'Tab and Shift+Tab reach every control and leave it again', order: 'Tab follows the reading order', visible: 'the focus is visible and nothing covers it',
  scroll: 'every scrolling area scrolls to its end with keys', choice: 'arrow keys change every choice and keep the focus', change: 'the page is a Tab stop exactly while it scrolls, whatever changed the layout',
  keep: 'the focus is not lost when a button changes the page', panel: 'the export panel opens, closes with Escape, and returns the focus',
} : {
  render: 'image and page have the expected size', columns: 'summary columns are level', minimum: 'minimum window size fits this screen', scroll: 'page does not scroll sideways', cut: 'no control, heading, or chart label is cut off',
  clipped: 'no text is clipped', overlap: 'controls do not overlap', font: `text is at least ${LIMITS.font} px`, target: `targets are at least ${LIMITS.target} px`, glyph: `checkboxes are at least ${LIMITS.glyph} px`,
  contrast: `text contrast is at least ${LIMITS.text}:1 (large ${LIMITS.largeText}:1)`, border: `control borders have at least ${LIMITS.border}:1`,
};
const MATRIX = [
  ...[[1366, 768, 100], [1920, 1080, 100], [2560, 1440, 100], [1920, 1080, 125], [2560, 1440, 125], [1920, 1080, 150], [2560, 1440, 150], [3840, 2160, 150], [3840, 2160, 200]]
    .map(([w, height, scale]) => ({ name: `${w}x${height}@${scale}`, scale, size: [Math.round(w / (scale / 100)), Math.round(height / (scale / 100)) - TASKBAR - TITLE_BAR] })),
  ...[100, 125, 150, 175, 200].flatMap((scale) => [{ name: `default@${scale}`, scale }, { name: `minimum@${scale}`, scale }]), // Sizes come from the running app.
];
for (const [name, text] of [['1920x1080@125', 'larger'], ['minimum@100', 'large'], ['minimum@100', 'larger']]) MATRIX.push({ ...MATRIX.find((m) => m.name === name), name: `${name}-${text}`, text });
const KEYS = { Tab: 9, Enter: 13, Escape: 27, Space: 32, PageUp: 33, PageDown: 34, End: 35, Home: 36, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, F5: 116 };
const chosen = () => { const f = filter.split(',').filter(Boolean); return MATRIX.filter((m) => !f.length || f.some((x) => m.name === x || m.name.startsWith(`${x}@`) || (/^@|^larger$/.test(x) && m.name.endsWith(x)))); };

if (!process.versions.electron) await launch();
else drive().then(() => finish(0), (error) => { console.error(`FAIL ${error.stack ?? error}`); finish(1); });

async function finish(code) { const { app } = await import('electron'); app.exit(code); }

async function launch() {
  const usage = `Usage: node scripts/screenshot.js <output folder> [${SCENARIOS.join('|')} [filter,...]]`;
  if (!out || !SCENARIOS.includes(scenario)) { console.error(usage); process.exit(2); }
  if (BY_SIZE && !chosen().length) { console.error(`${usage}\nNothing matches "${filter}". Known: ${MATRIX.map((m) => m.name).join(', ')}`); process.exit(2); }
  // Never fall back to the real records of the person running this.
  if (scenario !== 'empty' && !existsSync(process.env.USAGEWELL_DATA_HOME ?? '')) { console.error('Set USAGEWELL_DATA_HOME to a folder made by scripts/build-demo-home.js'); process.exit(2); }
  process.exitCode = BY_SIZE ? await launchMatrix() : (await run()).code;
}

/** Starts the app once with its own empty profile. With `names` the output is returned instead of shown. */
async function run(scale = 100, names = null) {
  const temporary = mkdtempSync(join(tmpdir(), 'usagewell-shots-'));
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  if (scenario === 'empty') mkdirSync(env.USAGEWELL_DATA_HOME = join(temporary, 'empty-home'));
  const { default: electron } = await import('electron');
  const child = spawn(electron, [`--user-data-dir=${join(temporary, 'profile')}`, `--force-device-scale-factor=${scale / 100}`,
    // Keep drawing when another window covers this one.
    ...(scenario === 'keyboard' ? ['--disable-smooth-scrolling'] : []), '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
    fileURLToPath(import.meta.url), resolve(out), scenario, ...(names ? [names.join()] : [])], { env, stdio: names ? ['ignore', 'pipe', 'pipe'] : 'inherit' });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream?.setEncoding('utf8').on('data', (d) => { output += d; });
  const timer = setTimeout(() => { const text = `FAIL timed out after ${SECONDS} seconds`; if (names) output += `\n${text}\n`; else console.error(text); child.kill(); }, SECONDS * 1000);
  const code = await new Promise((done) => { child.on('close', (c) => done(c ?? 1)); child.on('error', (e) => { output += `\nFAIL ${e.message}`; done(1); }); });
  clearTimeout(timer);
  try { rmSync(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { console.error(`Could not remove ${temporary}`); }
  return { code, output };
}

/** One process per scale and at most PER_PROCESS sizes, a few at a time. Prints each result and a summary by element. */
async function launchMatrix() {
  const started = Date.now(), wanted = chosen(), jobs = [], results = [];
  mkdirSync(out, { recursive: true });
  for (const scale of new Set(wanted.map((m) => m.scale))) {
    const same = wanted.filter((m) => m.scale === scale).map((m) => m.name);
    while (same.length) jobs.push({ scale, names: same.splice(0, PER_PROCESS) });
  }
  let failed = 0, skipped = 0;
  const work = async () => {
    for (let job; (job = jobs.shift());) {
      const { code, output } = await run(job.scale, job.names);
      if (code) failed++;
      skipped += output.match(/^SKIP /gm)?.length ?? 0;
      const lines = output.split(/\r?\n/);
      results.push(...lines.filter((l) => l.startsWith('@@')).map((l) => JSON.parse(l.slice(2))));
      console.log(`${lines.filter((l) => l.trim() && !l.startsWith('@@')).join('\n')}\n`);
      if (code) console.log(`FAIL  the run for ${job.names.join(', ')} did not complete cleanly\n`);
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, work));
  writeFileSync(join(out, `${scenario}-report.json`), JSON.stringify(results, null, 1));
  console.log('Summary by element (all sizes, themes, and views):');
  for (const [id, what] of Object.entries(CHECKS)) {
    const groups = Map.groupBy(results.filter((r) => r.check === id), (r) => r.element);
    console.log(`${groups.size ? 'FAIL' : 'PASS'}  ${what}`);
    for (const [element, all] of [...groups].sort((a, b) => b[1].length - a[1].length)) {
      const list = (key) => { const v = [...new Set(all.map((r) => r[key]))]; return v.length > 4 ? `${v.slice(0, 4).join(', ')} and ${v.length - 4} more` : v.join(', '); };
      console.log(`        ${element}: ${all[0].detail}${all[0].sample ? ` "${all[0].sample}"` : ''} [${list('view')}; ${list('theme')}; ${list('size')}]`);
    }
  }
  const bad = results.filter((r) => CHECKS[r.check]).length, done = wanted.length - skipped;
  console.log(`${bad || failed ? 'FAILED' : 'OK'} ${scenario}: ${done} sizes${skipped ? ` (${skipped} skipped)` : ''}, ${bad} findings, ${failed} broken runs, ${Math.round((Date.now() - started) / 1000)} s: ${out}`);
  return bad || failed ? 1 : 0;
}

async function drive() {
  const { app, BrowserWindow, dialog, nativeTheme } = await import('electron');
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const problems = [];
  mkdirSync(out, { recursive: true });
  if (scenario === 'error') {
    const { PROVIDERS } = await import('../src/core/providers/index.js');
    PROVIDERS.splice(0, PROVIDERS.length, { id: 'broken', name: 'Broken', version: '0', sources: ['claude'], collect: async () => { await wait(1500); throw Object.assign(new Error('The bundled ccusage engine is missing. Reinstall the app.'), { code: 'ENGINE_MISSING' }); } });
  }
  // Holds the first read at each step until the test lets it go on, then reads the demo records as usual.
  const held = { runs: 0 };
  if (scenario === 'loading') {
    const { PROVIDERS } = await import('../src/core/providers/index.js'), real = PROVIDERS[0];
    PROVIDERS[0] = { ...real, async collect(options) {
      held.runs++;
      if (held.real) return real.collect(options);
      await new Promise((done, fail) => Object.assign(held, { done, fail, step: options.onStep }));
      return real.collect({ ...options, onStep: () => {} });
    } };
  }
  app.on('web-contents-created', (_e, contents) => {
    contents.on('console-message', (e) => { if (e.level === 'error' || e.level === 'warning') problems.push(`${e.level}: ${e.message}`); });
    contents.on('preload-error', (_x, _p, error) => problems.push(`preload: ${error.message}`));
    contents.on('render-process-gone', (_x, d) => problems.push(`renderer gone: ${d.reason}`));
  });
  // Several windows open during a matrix run. They must not take the keyboard away from the person at this computer.
  if (BY_SIZE) BrowserWindow.prototype.show = function show() { this.showInactive(); };
  await import('../src/desktop/main.js');
  await app.whenReady();
  let win;
  for (let i = 0; i < 100 && !(win = BrowserWindow.getAllWindows()[0]); i++) await wait(50);
  const page = win.webContents;
  const js = (code) => page.executeJavaScript(`(async () => { ${code} })()`, true);
  const until = async (code, what) => {
    for (let i = 0; i < 200; i++) { if (await js(`return Boolean(${code})`).catch(() => false)) return; await wait(50); }
    throw new Error(`Timed out waiting for ${what ?? code}`);
  };
  const settled = () => js('await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); await new Promise((r) => setTimeout(r, 220))');
  const shot = async (name) => { await settled(); writeFileSync(join(out, `${name}.png`), (await page.capturePage()).toPNG()); };
  const click = (selector) => js(`const e = document.querySelector(${JSON.stringify(selector)}); if (!e) throw new Error('Missing ' + ${JSON.stringify(selector)}); e.click();`);
  const text = (selector = '#app') => js(`return document.querySelector(${JSON.stringify(selector)})?.innerText ?? ''`);
  const check = (ok, what) => { if (!ok) problems.push(`check failed: ${what}`); console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); };
  const go = async (view) => { await click(`[data-view=${view}]`); await settled(); };
  const has = (selector) => js(`return Boolean(document.querySelector(${JSON.stringify(selector)}))`);
  // Theme and text size are in the settings view. Older versions have the theme in the sidebar.
  const choose = async (control, value) => { if (!await has(control)) await go('settings'); await click(`${control} input[value=${value}]`); };
  const setTheme = async (theme) => { await choose('.theme', theme); await until(`matchMedia('(prefers-color-scheme: ${theme})').matches`, `${theme} theme`); };
  // In a small window the whole page scrolls instead of the main area.
  const PANE = "const m = document.querySelector('main'), pane = getComputedStyle(m).overflowY === 'visible' ? document.getElementById('app') : m;";
  if (scenario === 'loading') return loading();
  await until("document.querySelector('main[aria-busy=false]')", 'the first read');

  const DATA_VIEWS = ['dashboard', 'history', 'projects', 'cards', 'sources'];
  const hasSettings = await has('[data-view=settings]');
  const VIEWS = hasSettings ? [...DATA_VIEWS, 'settings'] : DATA_VIEWS;
  const SIZES = [[1100, 720], [880, 600], [1600, 1000]];

  if (scenario === 'demo') {
    for (const theme of ['light', 'dark']) {
      await setTheme(theme);
      for (const [w, height] of SIZES) {
        win.setSize(w, height);
        for (const view of VIEWS) {
          await go(view);
          await js(`${PANE} pane.scrollTop = 0; document.activeElement?.blur()`);
          await shot(`${view}-${theme}-${w}`);
          const m = await js(`${PANE} return [pane.scrollHeight - pane.clientHeight, pane.scrollWidth - pane.clientWidth]`);
          if (m[1] > 0) problems.push(`${view} scrolls sideways at ${w}`);
          if (m[0] > 40 && w !== 1600) { await js(`${PANE} pane.scrollTop = 1e6`); await shot(`${view}-${theme}-${w}-end`); }
        }
      }
    }
  } else if (scenario === 'empty') {
    for (const theme of ['light', 'dark']) {
      await setTheme(theme);
      if (hasSettings) { await go('settings'); check(await has('.theme input:checked'), 'settings work without data'); await shot(`empty-settings-${theme}`); }
      for (const view of DATA_VIEWS) { await go(view); check((await text('main')).includes(view === 'sources' ? 'No records found' : 'No usage found yet'), `${view} explains there is no data`); }
      await shot(`empty-sources-${theme}`);
      await go('dashboard');
      await shot(`empty-${theme}`);
    }
    await click('.state .btn:last-child');
    check(await text('h1') === 'Data sources', 'empty state links to Data sources');
  } else if (scenario === 'error') {
    check((await text('main')).includes('Usage records could not be read') && (await text('main')).includes('ENGINE_MISSING'), 'engine error is explained');
    await shot('error-first-read');
    await js("const b = document.querySelector('.state .btn'); b.focus(); b.click()");
    await until("document.querySelector('main[aria-busy=false]')");
    check((await text('main')).includes('could not be read'), 'retry reports the error again');
    check(await js("return document.activeElement.matches('.state .btn')"), 'focus moves to the new retry button');
    check((await text('main > [role=alert].sr-only')).includes('could not be read') || await js("return document.querySelector('main > .sr-only[role=alert]').textContent.includes('could not be read')"), 'a failed first read is announced');
    page.debugger.attach();
    await page.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true }); // Other windows may have the focus.
    await page.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] });
    await go('settings');
    const outline = (focused) => js(`const i = document.querySelector('.theme input:checked'); ${focused ? 'i.focus({ focusVisible: true })' : 'i.blur()'}; return getComputedStyle(i.closest('label')).outline`);
    check(await outline(false) !== await outline(true), 'keyboard focus differs from selection in high contrast');
    await page.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [] });
    page.debugger.detach();
    for (const view of DATA_VIEWS) { await go(view); check((await text('main')).includes('could not be read'), `${view} shows the error`); }
    if (hasSettings) { await go('settings'); check(await has('.theme input:checked'), 'settings work after a failed read'); await shot('error-settings'); }
  } else if (scenario === 'edge') await edge();
  else if (scenario === 'matrix') await matrix();
  else if (scenario === 'keyboard') await keyboard();
  else await flow();

  async function loading() {
    const steps = () => js("return [...document.querySelectorAll('.steps li')].map((e) => e.dataset.step + ':' + e.dataset.is).join(' ')");
    const expectSteps = async (wanted, what) => { await until(`[...document.querySelectorAll('.steps li')].map((e) => e.dataset.step + ':' + e.dataset.is).join(' ') === ${JSON.stringify(wanted)}`, what).catch(() => {}); const got = await steps(); check(got === wanted, `${what}${got === wanted ? '' : `: ${got}`}`); };
    const spoken = () => js("return document.querySelector('main > .sr-only[role=status]').textContent");
    const layout = async (name) => {
      for (const theme of ['light', 'dark']) for (const [size, w, height] of [['standard', 1100, 720], ['larger', 900, 600], ['standard', 1600, 1000]]) {
        await js(`document.documentElement.dataset.textSize = '${size}'`);
        nativeTheme.themeSource = theme; await until(`matchMedia('(prefers-color-scheme: ${theme})').matches`, `${theme} theme`);
        win.setSize(w, height); await shot(`${name}-${theme}-${w}`);
        const found = (await js(`return (${audit})(${JSON.stringify(LIMITS)})`)).filter((f) => f.check !== 'note');
        check(!found.length, `${name}, ${theme}, ${w}x${height}, ${size} text: layout and contrast${found.length ? `: ${JSON.stringify(found.slice(0, 3))}` : ''}`);
        check(await js(`${PANE} return pane.scrollWidth <= pane.clientWidth`), `${name}, ${theme}, ${w}: nothing is cut off sideways`);
      }
      await js("document.documentElement.dataset.textSize = 'standard'");
    };
    await until("document.querySelector('.scan')", 'the loading panel');
    for (let i = 0; i < 100 && !held.step; i++) await wait(50);
    await expectSteps('check:next read:next prepare:next', 'before the first report, no step is marked');
    held.step('check');
    await expectSteps('check:active read:next prepare:next', 'the engine check is the first step');
    check(await spoken() === 'Checking ccusage, the bundled reader', 'screen readers hear the step');
    held.step('read');
    await expectSteps('check:done read:active prepare:next', 'reading follows');
    check(!/%|\d/.test(await text('main')), 'no percentage or other number is shown');
    check(await js("return document.querySelector('main').getAttribute('aria-busy') === 'true' && !document.querySelector('progress, [role=progressbar]')"), 'the page is marked busy, without a progress bar');
    await layout('loading');
    const moving = "document.getAnimations().filter((a) => a.playState === 'running' && a.effect.target.closest('.scan')).length";
    check(await js(`return ${moving} >= 4`), 'the bars and the current step move');
    const place = () => js("return [document.querySelector('.page-head').getBoundingClientRect().bottom, document.querySelector('.scan h2').getBoundingClientRect().top].join()");
    const before = await place();
    await js("window.sameScan = document.querySelector('.scan')");
    await go('history'); check(await js("return document.querySelector('.scan') === window.sameScan"), 'another view keeps the same panel');
    await go('dashboard'); check(await js("return getComputedStyle(document.querySelector('.scan')).opacity === '1'") && await place() === before, 'changing the view neither hides nor moves the panel');
    await go('settings'); check(await has('.theme input:checked') && !await has('.scan'), 'settings work during the first read');
    held.step('codex');
    await go('dashboard'); await expectSteps('check:done read:done codex:active prepare:next', 'the Codex step appears only when it happens, also after a visit to settings');
    for (const late of ['check', 'read', 'unknown', '__proto__', null]) page.send('snapshot:step', late);
    await settled();
    await expectSteps('check:done read:done codex:active prepare:next', 'late and unknown reports change nothing');
    page.debugger.attach();
    await page.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await settled(); check(await js(`return ${moving} === 0 && getComputedStyle(document.querySelector('.scan')).opacity === '1'`), 'reduced motion stops all movement, and the panel stays visible'); await shot('loading-reduced-motion');
    await page.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] }); await wait(400); await shot('loading-high-contrast');
    await page.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [] }); page.debugger.detach();
    await until("document.querySelector('.scan-slow').textContent", 'the note about a long read');
    check((await text('.scan-slow')).startsWith('Still working'), 'after ten seconds, a note says that it still works'); await shot('loading-slow');
    const runs = held.runs;
    await js("document.querySelector('.page-tools .btn').click()"); await settled(); check(held.runs === runs, 'Refresh does not start a second read');

    const fail = (code, message) => held.fail(Object.assign(new Error(message), { code }));
    const retry = async () => { held.step = null; await js("const b = document.querySelector('.state .btn'); b.focus(); b.click()"); for (let i = 0; i < 100 && !held.step; i++) await wait(50); };
    fail('ENGINE_TIMEOUT', 'Reading usage records took too long and was stopped.');
    await until("document.querySelector('.state')", 'the failure');
    await expectSteps('check:done read:done codex:failed', 'a failure marks the step where it happened');
    check(/took too long/.test(await text('main')) && /ENGINE_TIMEOUT/.test(await text('main')) && /not changed/.test(await text('main')), 'the reason, the code, and that records are unchanged are shown');
    check(!await spoken() && /took too long/.test(await js("return document.querySelector('main > .sr-only[role=alert]').textContent")), 'screen readers hear the failure, not an old step');
    await layout('failed');
    await retry();
    await expectSteps('check:next read:next prepare:next', 'a retry starts from the beginning');
    check(!await text('.scan-slow'), 'a retry clears the note');
    held.step('check'); await settled(); fail('ENGINE_MISSING', 'The bundled ccusage engine is missing. Reinstall the app.');
    await until("document.querySelector('.state')", 'the second failure');
    await expectSteps('check:failed', 'a missing engine fails at the first step'); await shot('failed-engine');
    check(await js("return document.activeElement.matches('.state .btn')"), 'focus moves to the new retry button');
    await retry();
    const send = page.send; page.send = () => {}; held.step('check'); page.send = send; // As when the message arrives after the failure.
    fail('ENGINE_MISSING', 'The bundled ccusage engine is missing. Reinstall the app.');
    await until("document.querySelector('.state')", 'a quick failure'); await expectSteps('check:failed', 'a failure that overtakes the message about its step still names it');
    await retry(); fail('UNEXPECTED', 'Usage records could not be read.');
    await until("document.querySelector('.state')", 'the third failure'); check(!await has('.steps'), 'a failure before any step shows no steps');
    // A real read, with the reports that the app itself sends.
    await js("window.seen = []; new MutationObserver(() => { const e = document.querySelector('.steps [data-is=active]'); if (e && seen.at(-1) !== e.dataset.step) seen.push(e.dataset.step); }).observe(document.querySelector('main'), { childList: true, subtree: true })");
    held.real = true; await js("document.querySelector('.state .btn').click()");
    await until("document.querySelector('.statement')", 'the dashboard');
    const seen = await js('return window.seen.join()'); check(/^check,read(,codex)?,prepare$/.test(seen), `a real read reports its own steps: ${seen}`);
    check(!await has('.scan') && !await has('.steps') && !await spoken(), 'the figures replace the panel');
    held.real = false; held.step = null; await js("document.querySelector('.page-tools .btn').click()");
    for (let i = 0; i < 100 && !held.step; i++) await wait(50);
    held.step('check'); held.step('read'); await wait(10_500); // Longer than the time until the note about a long read.
    check(await has('.statement') && !await has('.scan') && !await spoken(), 'a later refresh keeps the figures on screen and reads no steps aloud, even when it is slow');
    held.done(); await until("document.querySelector('main[aria-busy=false]')"); await shot('loaded');
    if (problems.length) throw new Error(`${problems.length} problem(s):\n${[...new Set(problems)].join('\n')}`);
    console.log(`OK ${scenario}: ${out}`);
  }

  async function matrix() {
    win.setIgnoreMouseEvents(true); // A real pointer over the window would show hover states.
    const wanted = chosen(), standard = win.getSize(), smallest = win.getMinimumSize();
    const hasText = hasSettings && (await go('settings'), await has('.text-size'));
    for (const m of wanted) {
      if (m.text && !hasText) { console.log(`SKIP  ${m.name} (this version has no text size setting)`); continue; }
      const factor = m.scale / 100;
      if (page.debugger.isAttached()) page.debugger.detach();
      if (m.size) win.setContentSize(...m.size); else win.setSize(...(m.name.startsWith('default') ? standard : smallest));
      await settled();
      const inner = () => js('return [innerWidth, innerHeight, devicePixelRatio]');
      const [w, height] = m.size ?? win.getContentSize();
      const fits = (a) => Math.abs(a[0] - w) <= 1 && Math.abs(a[1] - height) <= 1 && Math.abs(a[2] - factor) < 0.01;
      // Windows limits a window to the real screen. Then the page gets the wanted size without the window.
      const emulated = !fits(await inner());
      if (emulated) {
        page.debugger.attach('1.3');
        await page.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: w, height, deviceScaleFactor: factor, mobile: false });
        await settled();
      }
      const capture = async (name) => {
        const png = emulated ? Buffer.from((await page.debugger.sendCommand('Page.captureScreenshot', { format: 'png' })).data, 'base64') : (await page.capturePage()).toPNG();
        writeFileSync(join(out, `${name}.png`), png);
        return [png.readUInt32BE(16), png.readUInt32BE(20)]; // From the PNG header.
      };
      if (hasText) await choose('.text-size', m.text ?? 'standard');
      console.log(`${m.name}: ${w}x${height} at ${m.scale}%${emulated ? ' (this window could not take that exact size, so it is emulated)' : ''}`);
      for (const theme of ['light', 'dark']) {
        const found = [];
        const add = (check, view, element, detail, sample = '', count = 1) => { if (!found.some((f) => f.check === check && f.view === view && f.element === element && f.sample === sample)) found.push({ check, size: m.name, theme, view, element, detail, sample, count }); };
        await setTheme(theme);
        if (m.size && (smallest[0] > w || smallest[1] > height + TITLE_BAR)) add('minimum', 'window', 'minWidth/minHeight', `${smallest.join('x')} needs more than ${w}x${height + TITLE_BAR}`);
        for (const view of VIEWS) {
          await go(view);
          await until('[...document.images].every((i) => i.complete)', 'images');
          const look = async (suffix) => {
            const got = await inner(), png = await capture(`${view}-${theme}-${m.name}${suffix}`);
            if (!fits(got) || Math.abs(png[0] - w * factor) > 2 || Math.abs(png[1] - height * factor) > 2) add('render', view, 'window', `expected ${w}x${height} at ${factor}, page is ${got.join(' ')}, image is ${png.join('x')}`);
            if (view === 'dashboard' && !suffix) {
              const off = await js("const e = document.querySelector('.estimate'), [a, b] = document.querySelectorAll('.statement h2'), side = Math.abs(a.getBoundingClientRect().left - b.getBoundingClientRect().left) > 50; return side && (parseFloat(getComputedStyle(e).borderTopWidth) > 0 || Math.abs(a.getBoundingClientRect().top - b.getBoundingClientRect().top) > 1)");
              if (off) add('columns', view, '.statement', 'the two summary columns are not level');
            }
            for (const f of await js(`return (${audit})(${JSON.stringify(LIMITS)})`)) add(f.check, view, f.element, f.detail, f.sample, f.count);
          };
          await js(`${PANE} pane.scrollTop = 0; document.activeElement?.blur()`); await settled();
          await look('');
          if (await js(`${PANE} pane.scrollTop = 1e6; return pane.scrollTop > 8`)) { await settled(); await look('-end'); }
        }
        for (const [id, what] of Object.entries(CHECKS)) {
          const bad = found.filter((f) => f.check === id);
          console.log(`${bad.length ? 'FAIL' : 'PASS'}  ${m.name} ${theme}: ${what}${bad.length ? `: ${bad.slice(0, 4).map((f) => `${f.view} ${f.element}${f.sample ? ` "${f.sample}"` : ''} ${f.detail}${f.count > 1 ? ` (${f.count} like this)` : ''}`).join('; ')}${bad.length > 4 ? `; and ${bad.length - 4} more` : ''}` : ''}`);
        }
        for (const f of found.filter((x) => x.check === 'note')) console.log(`NOTE  ${m.name} ${theme}: ${f.view} ${f.element} ${f.detail}`);
        for (const f of found) console.log(`@@${JSON.stringify(f)}`);
      }
    }
  }

  async function keyboard() {
    const { ipcMain } = await import('electron');
    // Answers come from one read of the demo records, so a failed or incomplete read can be shown at once.
    const good = (await js('return window.usagewell.getSnapshot({ refresh: false })')).snapshot;
    const failure = { ok: false, error: { code: 'ENGINE_TIMEOUT', message: 'Reading usage records took too long and was stopped.' } };
    const complete = { ok: true, snapshot: good };
    const incomplete = { ok: true, snapshot: { ...good, warnings: ['Codex: synthetic warning'] } };
    let answer = complete;
    ipcMain.removeHandler('snapshot:get');
    ipcMain.handle('snapshot:get', () => answer);

    win.setIgnoreMouseEvents(true); // The person at this computer must not click into the test.
    page.debugger.attach('1.3');
    const send = (method, params) => page.debugger.sendCommand(method, params);
    await send('Emulation.setFocusEmulationEnabled', { enabled: true }); // Other windows may have the focus.
    const press = async (key, shift = false) => {
      const event = { key: key === 'Space' ? ' ' : key, code: key, windowsVirtualKeyCode: KEYS[key], modifiers: shift ? 8 : 0 }, text = { Enter: '\r', Space: ' ' }[key];
      await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...event, ...(text ? { text } : {}) });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
    };
    const ready = () => js(`window.kb ??= (${keyboardTools})(); await kb.rest()`);
    const refresh = async (next) => { answer = next; await press('F5'); await until("document.querySelector('main[aria-busy=false]')"); await js('await kb.rest()'); };
    const view = async (id) => { await click(`[data-view=${id}]`); if (id === 'cards') await until("document.querySelector('.cards-page, .state, .scan')"); await js(`${PANE} pane.scrollTop = 0; await kb.rest()`); };
    const smallest = win.getMinimumSize(), standard = win.getSize();
    await ready();

    for (const m of chosen()) {
      const found = [], walks = [];
      let state = 'figures', at = 'dashboard';
      const add = (check, element, detail) => { if (!found.some((f) => f.check === check && f.view === at && f.theme === state && f.element === element && f.detail === detail)) found.push({ check, size: m.name, theme: state, view: at, element, detail }); };
      if (!m.size) win.setSize(...(m.name.startsWith('default') ? standard : smallest));
      const [w, height] = m.size ?? win.getContentSize();
      const resize = async (wide, high) => { await send('Emulation.setDeviceMetricsOverride', { width: wide, height: high, deviceScaleFactor: m.scale / 100, mobile: false }); await js('await kb.rest()'); };
      await resize(w, height);
      await choose('.text-size', m.text ?? 'standard');

      /** One full round in each direction. It starts and ends on the first control. */
      const walk = async () => {
        const all = await js('return kb.stops()');
        for (const back of [false, true]) {
          await js(`kb.focus(${all[0].id})`);
          const seen = [];
          for (let i = 0, away = 0; i < all.length + 8; i++) {
            await press('Tab', back);
            let here = await js('return kb.here()');
            // After the last control the focus leaves the page, and the window hands it back a moment later.
            for (let n = 0; here.id === null && n < 10; n++) { await wait(10); here = await js('return kb.here()'); }
            if (here.id === null) { if (++away > 2) break; continue; }
            seen.push(here);
            for (const p of here.problems) add('visible', here.name, `${p}${back ? ' (Shift+Tab)' : ''}`);
            if (here.id === all[0].id) break;
          }
          const way = back ? 'Shift+Tab' : 'Tab', want = [...all.slice(1), all[0]].map((x) => x.id);
          if (back) want.splice(0, want.length - 1, ...want.slice(0, -1).reverse());
          for (const x of all) if (!seen.some((y) => y.id === x.id)) add('reach', x.name, `${way} never reaches it`);
          if (seen.at(-1)?.id !== all[0].id) add('reach', seen.at(-1)?.name ?? 'page', `${way} does not come back to the first control`);
          const known = seen.filter((x) => all.some((y) => y.id === x.id)).map((x) => x.id);
          if (known.join() !== want.filter((id) => known.includes(id)).join()) add('order', 'page', `${way} does not follow the document order: ${seen.map((x) => x.name).join(' > ')}`);
          if (!back) for (const p of await js(`return kb.jumps(${JSON.stringify(known)})`)) add('order', p, 'comes after a control below and to the right of it');
        }
        walks.push(`${at} ${all.length}`);
      };
      /** Every scrolling area reaches both ends with keys pressed on it, or on a control inside it. */
      const scrollers = async () => {
        for (const s of await js('return kb.scrollers()')) {
          if (s.from === null) { add('scroll', s.name, 'scrolls, but has no Tab stop'); continue; }
          await js(`kb.focus(${s.from})`);
          for (const [axis, forward, back] of [['y', 'PageDown', 'PageUp'], ['x', 'ArrowRight', 'ArrowLeft']]) {
            if (!s[axis]) continue;
            for (const [key, end] of [[forward, 'end'], [back, 'start']]) {
              let before, now = await js(`return kb.position(${s.id}, '${axis}')`);
              for (let i = 0; i < 80 && !now[end]; i++) { before = now; await press(key); await js('await kb.frame()'); now = await js(`return kb.position(${s.id}, '${axis}')`); if (now.at === before.at) break; }
              if (!now[end]) add('scroll', s.name, `${key} stops at ${now.at} of ${now.max} px`);
            }
          }
        }
      };
      const choices = async () => {
        for (const label of await js('return kb.groups()')) {
          const now = () => js(`return kb.choice(${JSON.stringify(label)})`), first = await now();
          await js(`kb.focus(${first.id})`);
          await press('ArrowRight'); await js('await kb.rest()'); const next = await now();
          if (!next || next.value === first.value || !next.focused) add('choice', label, next?.value === first.value ? 'ArrowRight changes nothing' : 'loses the focus after ArrowRight');
          await js(`const c = kb.choice(${JSON.stringify(label)}); if (c) kb.focus(c.id)`);
          await press('ArrowLeft'); await js('await kb.rest()'); const last = await now();
          if (last?.value !== first.value || !last.focused) add('choice', label, 'ArrowLeft does not go back');
        }
      };
      /** The Tab stop of the page area must match its content now, and a real Tab press must reach it. */
      const pageStop = async (what) => {
        const p = await js('return kb.page()');
        if (p.scrolls !== p.stop) return add('change', 'main', `${what}: ${p.scrolls ? 'scrolls, but Tab cannot reach it' : 'does not scroll, but is a Tab stop'}`);
        if (!p.scrolls) return null;
        await js(`kb.focus(${p.before})`); await press('Tab');
        if (!(await js('return document.activeElement.id === "main"'))) add('change', 'main', `${what}: Tab skips it`);
        return true;
      };
      /** A height at which this view just fits, or null when it adapts to every height. */
      const justFits = async () => {
        await resize(w, height);
        let high = height;
        for (let i = 0; i < 8; i++) {
          const p = await js('return kb.page()');
          if (p.over <= 0 && p.spare <= 2) return high;
          high += p.over > 0 ? p.over : -p.spare;
          if (high < 300) return null;
          await resize(w, high);
        }
        return (await js('return kb.page()')).over <= 0 ? high : null;
      };
      const kept = async (what, selector, key = 'Enter') => {
        if (!await js(`const e = document.querySelector(${JSON.stringify(selector)}); if (e) kb.focus(kb.id(e)); return Boolean(e)`)) return add('keep', selector, `${what}: is missing`);
        await press(key); await js('await kb.rest()');
        const here = await js('return kb.here()');
        if (here.id === null) add('keep', selector, `${what}: the focus is lost`);
        return null;
      };

      await setTheme('light');
      for (at of VIEWS) { await view(at); await walk(); await scrollers(); await choices(); await pageStop('as opened'); }
      state = 'chart as table'; at = 'dashboard';
      await view(at); await click('.usage-chart input[value=table]'); await js('await kb.rest()'); await walk(); await scrollers(); await click('.usage-chart input[value=chart]');
      state = 'card at actual size'; at = 'cards';
      await view(at);
      if (await js("const b = document.querySelector('.cards-size .link'); if (b.hidden) return false; b.click(); await kb.rest(); return true")) { await walk(); await scrollers(); await click('.cards-size .link'); }

      state = 'export panel'; at = 'dashboard';
      await view(at);
      const open = () => js("return document.querySelector('.popover').matches(':popover-open') && document.querySelector('.popover').contains(document.activeElement)");
      const closed = () => js("return !document.querySelector('.popover').matches(':popover-open') && document.activeElement.matches('.export-slot > .btn')");
      await js("kb.focus(kb.id(document.querySelector('.export-slot > .btn')))");
      for (const [key, leave] of [['Enter', 'Escape'], ['Space', 'Escape'], ['Enter', 'Cancel']]) {
        await press(key); await js('await kb.rest()');
        if (!await open()) add('panel', 'Export', `${key} does not open it and move the focus inside`);
        if (leave === 'Escape') await press('Escape'); else { await js("kb.focus(kb.id(document.querySelector('.popover .actions .btn')))"); await press('Enter'); }
        await js('await kb.rest()');
        if (!await closed()) add('panel', 'Export', `${leave} does not close it and return the focus`);
      }
      await press('Enter'); await js('await kb.rest()');
      if (await js("const c = document.querySelector('.popover [type=checkbox]'); if (!c.checked) { kb.focus(kb.id(c)); return true; } return false")) { await press('Space'); await js('await kb.rest()'); }
      await scrollers();
      // Tab passes through the panel. It closes when the focus leaves it, so it never covers the focused control.
      const inside = await js("return kb.stops('.popover')"), first = "kb.focus(kb.id(document.querySelector('.popover input:checked')))";
      await js(first);
      for (let i = 0; i <= inside.length; i++) {
        const here = await js('return kb.here()');
        for (const p of here.problems ?? []) add('visible', here.name, p);
        if (i < inside.length && here.id !== inside[i].id) add('reach', inside[i].name, 'Tab does not reach it in the panel');
        if (i < inside.length) { await press('Tab'); await js('await kb.frame()'); }
      }
      if (await js("return document.querySelector('.popover').matches(':popover-open')")) add('panel', 'Export', 'stays open over the page after Tab leaves it');
      await js("kb.focus(kb.id(document.querySelector('.export-slot > .btn')))"); await press('Enter'); await js('await kb.rest()'); await js(first); await press('Tab', true); await js('await kb.rest()');
      if (!await closed()) add('panel', 'Export', 'Shift+Tab from its first control does not close it and return the focus');
      await press('Enter'); await js('await kb.rest()');
      await js("kb.focus(kb.id(document.querySelector('.popover [type=checkbox]')))"); await press('Space'); await press('Escape'); await js('await kb.rest()');
      if (!await closed()) add('panel', 'Export', 'Escape does not close it and return the focus after a choice');

      // After a cancelled or failed save the panel stays open. The focus must stay in it, so that Tab and Escape still work.
      ipcMain.removeHandler('file:save');
      for (const [what, result] of [['a cancelled save', { ok: true, saved: false }], ['a failed save', { ok: false, error: 'Synthetic failure' }]]) {
        ipcMain.handle('file:save', async () => { await wait(100); return result; }); // A real dialog takes time, and the browser drops the focus of a disabled button only then.
        await js("kb.focus(kb.id(document.querySelector('.export-slot > .btn')))"); await press('Enter'); await js('await kb.rest()');
        await js("kb.focus(kb.id(document.querySelector('.popover .btn-primary')))"); await press('Enter'); await wait(250); await js('await kb.rest()');
        if (!await open()) add('panel', 'Export', `${what} loses the focus`);
        await press('Escape'); await js('await kb.rest()');
        if (!await closed()) add('panel', 'Export', `Escape after ${what} does not close it and return the focus`);
        ipcMain.removeHandler('file:save');
      }

      // Tab must not stop at a heading that is hidden behind the fixed first column.
      if (m.name.startsWith('minimum@100')) {
        state = 'headings of a table scrolled to its end'; at = 'projects';
        let wide = 0;
        for (let width = 620; width <= 1180; width += 80) {
          await resize(width, height); await view(at);
          const heads = await js("const t = [...document.querySelectorAll('.table-wrap')].find((e) => e.scrollWidth > e.clientWidth + 1); if (!t) return []; t.scrollLeft = t.scrollWidth; return [...t.querySelectorAll('th button')].map((b) => kb.id(b))");
          if (!heads.length) continue;
          wide++;
          await js(`kb.focus(${heads.at(-1)})`);
          for (let i = heads.length - 2; i >= 0; i--) {
            await press('Tab', true); await js('await kb.frame()');
            const here = await js('return kb.here()');
            if (here.id !== heads[i]) add('reach', here.name ?? 'page', `${width} px: Shift+Tab skips a heading`);
            for (const p of here.problems ?? []) add('visible', here.name, `${width} px: ${p}`);
          }
        }
        if (!wide) add('visible', 'table', 'no width made the table scroll, so nothing was tested');
        await resize(w, height);
      }

      await setTheme('dark');
      state = 'failed refresh';
      for (at of VIEWS) {
        await refresh(complete); await view(at); await refresh(failure);
        if (!await has('main .notice-danger')) throw new Error('The refresh failure is not shown');
        await pageStop('failure banner'); await walk(); await scrollers();
      }

      // Each view at a height where it just fits. Then only the part outside the view changes.
      state = 'just fits';
      const text = m.text ?? 'standard', plain = { ok: true, snapshot: { ...good, customHome: false } };
      let tried = 0;
      for (at of VIEWS) {
        await refresh(plain); await view(at);
        const high = await justFits();
        if (high === null) continue;
        const turn = async (what, change, undo) => { await change(); if (await pageStop(what)) tried++; await undo(); await pageStop(`${what} gone`); };
        await turn('failure banner', () => refresh(failure), () => refresh(plain));
        await turn('incomplete notice', () => refresh({ ok: true, snapshot: { ...incomplete.snapshot, customHome: false } }), () => refresh(plain));
        await turn('custom folder banner', () => refresh(complete), () => refresh(plain));
        await turn('narrower window', () => resize(Math.round(w * 0.6), high), () => resize(w, high));
        await turn('lower window', () => resize(w, high - 20), () => resize(w, high));
        await turn('zoom', async () => { page.setZoomFactor(1.2); await js('await kb.rest()'); }, async () => { page.setZoomFactor(1); await js('await kb.rest()'); });
        if (at === 'settings') await turn('larger text', async () => { await click(`.text-size input[value=${text === 'larger' ? 'standard' : 'larger'}]`); await js('await kb.rest()'); }, async () => { await click(`.text-size input[value=${text}]`); await js('await kb.rest()'); });
      }
      if (!tried) add('change', 'main', 'no change made any view scroll, so nothing was tested');
      await resize(w, height);

      state = 'buttons that change the page'; at = 'dashboard';
      await refresh(incomplete); await view(at);
      await kept('See details', '.incomplete .link');
      await view(at); await js("kb.focus(kb.id(document.querySelector('.incomplete .link')))"); await refresh(complete);
      if ((await js('return kb.here()')).id === null) add('keep', '.incomplete .link', 'F5: the focus is lost with the notice');
      const boxes = await js("return [...document.querySelectorAll('.tools input')].map((i) => i.value)");
      for (const id of boxes) await kept('tool filter', `.tools input[value=${id}]`, 'Space');
      await kept('Show all tools', '.state .btn');
      const old = { ok: true, snapshot: { ...good, rows: good.rows.filter((r) => r.date < good.today), projectRows: good.projectRows.filter((r) => r.date < good.today) } };
      await refresh(old); await click('.filters input[value=today]'); await js('await kb.rest()');
      await kept('Show all time', '.state .btn');
      at = 'history'; await view(at); await kept('Show all periods', '.more');
      await click('.filters input[value="30d"]'); at = 'projects'; await view(at); await click('.tools input[value=claude]'); await js('await kb.rest()');
      await kept('Include Claude Code', '.state .btn');
      for (at of VIEWS) await kept('view button', `[data-view=${at}]`);

      state = 'failed first read'; at = 'dashboard';
      answer = failure;
      page.reload(); await wait(150); await until("document.querySelector('.state, .settings')", 'the first failure'); await ready();
      for (at of VIEWS) { await view(at); await walk(); await scrollers(); await pageStop('failed first read'); }
      at = 'dashboard'; await view(at);
      await kept('Try again, failing', '.state .btn');
      answer = complete; await kept('Try again, working', '.state .btn');
      if (!await has('.statement')) throw new Error('Trying again did not show the figures');

      console.log(`${m.name}: ${w}x${height} at ${m.scale}%. Tab stops: ${walks.join(', ')}. ${tried} layout changes made the page scroll.`);
      for (const [id, what] of Object.entries(CHECKS)) {
        const bad = found.filter((f) => f.check === id);
        console.log(`${bad.length ? 'FAIL' : 'PASS'}  ${m.name}: ${what}${bad.length ? `: ${bad.slice(0, 5).map((f) => `${f.view} (${f.theme}) ${f.element}: ${f.detail}`).join('; ')}${bad.length > 5 ? `; and ${bad.length - 5} more` : ''}` : ''}`);
      }
      for (const f of found) console.log(`@@${JSON.stringify(f)}`);
    }
    page.debugger.detach();
  }

  async function edge() {
    const { PROVIDERS } = await import('../src/core/providers/index.js');
    // Nothing may be cut off or covered when the window is small or strongly zoomed.
    for (const [w, height, zoom] of [[1100, 720, 2], [880, 600, 1.5], [880, 600, 2], [1366, 728, 2]]) {
      win.setSize(w, height); page.setZoomFactor(zoom);
      for (const view of VIEWS) {
        await go(view);
        const bad = await js(`
          const out = [], wide = document.documentElement.clientWidth;
          for (const e of document.querySelectorAll('button, input, select, h1, h2, .cards-image')) {
            const r = e.getBoundingClientRect();
            if (r.width && !e.closest('.table-wrap') && !e.closest('[popover]') && (r.right > wide + 1 || r.left < -1)) out.push((e.innerText || e.className || e.value) + ' is cut off');
          }
          const a = document.querySelector('.cards-result')?.getBoundingClientRect(), b = document.querySelector('.cards-options')?.getBoundingClientRect();
          if (a && b && a.right > b.left + 1 && a.bottom > b.top + 1 && b.bottom > a.top + 1 && b.right > a.left + 1) out.push('preview and options overlap');
          const app = document.getElementById('app'), m = document.querySelector('main');
          if (Math.max(app.scrollWidth - app.clientWidth, m.scrollWidth - m.clientWidth) > 1) out.push('scrolls sideways');
          const scroller = getComputedStyle(m).overflowY === 'visible' ? app : m;
          if (scroller.clientHeight < 200 && scroller.scrollHeight > scroller.clientHeight + 1) out.push('reading area is only ' + scroller.clientHeight + ' px high');
          return out;`);
        check(!bad.length, `${view} fits ${w}x${height} at ${zoom * 100}%${bad.length ? `: ${bad.slice(0, 5).join('; ')}` : ''}`);
        await shot(`zoom-${view}-${w}-${zoom * 100}`);
      }
      await go('dashboard'); await click('.export-slot .btn'); await settled();
      check(await js("const r = document.querySelector('.popover').getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1"), `export panel fits ${w}x${height} at ${zoom * 100}%`);
      await shot(`zoom-export-${w}-${zoom * 100}`);
      await js("document.querySelector('.popover').hidePopover()");
    }
    page.setZoomFactor(1); win.setSize(880, 600);
    await go('projects');
    const mask = (left) => js(`const t = document.querySelector('.table-wrap'); t.scrollLeft = ${left}; await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); return t.scrollWidth > t.clientWidth + 1 ? getComputedStyle(t).maskImage : 'does not scroll'`);
    const faded = (m) => /rgba\(0, 0, 0, 0\)|transparent/.test(m);
    check(faded(await mask(0)) && !faded(await mask(1e6)), 'a wide table fades at its edge until the last column is reached');
    await shot('table-end');
    const stop = () => js("const m = document.querySelector('main'); return [m.tabIndex, m.scrollHeight > m.clientHeight + 1 ? 0 : -1]");
    await go('sources'); await settled(); const low = await stop();
    win.setSize(1300, 860); await go('settings'); await settled(); const tall = await stop();
    check(low.join() === '0,0' && tall.join() === '-1,-1', `the page area is a Tab stop only while it scrolls (${low} and ${tall})`);
    win.setSize(1100, 720);

    await go('history'); await click('.filters input[value=all]'); await settled();
    await js("const b = document.querySelector('.more'); b.focus(); b.click()"); await settled();
    await js("dispatchEvent(new Event('resize'))"); await settled();
    check(await js("return document.activeElement !== document.body"), 'focus is kept after showing all periods');
    await go('cards');
    await js("document.querySelector('[data-tool]').focus()");
    await reread();
    check(await js("return document.activeElement.hasAttribute('data-tool')"), 'focus stays on a tool while figures are read again');

    const places = [['dashboard', '.tools input[value=codex]'], ['dashboard', '.filters input[value=all]'], ['dashboard', '.chart'], ['history', '[aria-label="Group by"] input:checked'], ['projects', 'th [data-key=total], [data-key=total]']];
    for (const [view, target] of places) {
      await go(view); await js(`document.querySelector(${JSON.stringify(target)}).focus()`); await reread();
      check(await js(`return document.activeElement === document.querySelector(${JSON.stringify(target)})`), `focus stays on ${target} in ${view} after F5`);
    }
    await go('cards');
    await js("const i = document.querySelector('.cards-options input[type=text], .cards-options input:not([type])'); for (let n = 0; n < 30; n++) { i.value = 'T' + n; i.dispatchEvent(new Event('input', { bubbles: true })); } document.querySelector('[data-view=history]').click(); document.querySelector('[data-view=cards]').click();");
    await until("document.querySelector('.cards-options')"); await settled();
    check(await js("return document.querySelector('.cards-options input[type=text], .cards-options input:not([type])').value") === 'T29', 'leaving and returning at once keeps the newest card options');
    check(await js("return document.querySelector('.cards-actions').getBoundingClientRect().bottom < innerHeight"), 'Save and Copy are in sight');
    // A long file name in the status text takes height from the card, not from the window.
    win.setSize(1366, 720); await settled();
    const { dialog } = await import('electron'), choose = dialog.showSaveDialog;
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: join(out, `${'long-card-name-'.repeat(7)}.svg`) });
    await click('.cards-actions .btn-primary');
    await until("document.querySelector('.cards-result').textContent.includes('Saved long-card')"); await settled();
    dialog.showSaveDialog = choose;
    const under = await js("return Math.round(document.querySelector('.cards-result').getBoundingClientRect().bottom - innerHeight)");
    check(under <= 0, `the preview stays in the window after a long file name (${under} px)`);
    await shot('cards-long-name');
    await click('.cards-details input'); await click('.cards-details input'); await settled(); // Clears the message, which hides the button.
    win.setSize(900, 620); await settled();
    const toggle = "[...document.querySelectorAll('.cards-result .link')].find((b) => /Show (actual size|whole card)/.test(b.textContent))";
    const offered = await js(`const b = ${toggle}; if (!b || b.hidden) return false; b.focus(); const had = document.activeElement === b; b.click(); return had`);
    win.setSize(1900, 1000); await settled();
    check(offered && await js(`return ${toggle}.hidden && document.activeElement !== document.body`), 'focus is kept when a wider window hides the size button');
    win.setSize(1100, 720); await settled();
    await shot('cards-actions');

    const real = PROVIDERS[0];
    let reads = 0;
    PROVIDERS[0] = { ...real, collect: async (...a) => { reads++; return real.collect(...a); } };
    await js("dispatchEvent(new Event('focus'))"); await wait(200);
    check(reads === 0, 'returning on the same day does not read again');
    await js("window.RealDate = Date; window.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + 864e5); } }; dispatchEvent(new Event('focus'))");
    for (let i = 0; i < 100 && !reads; i++) await wait(50);
    check(reads === 1, 'returning on a later day reads again');
    await js("window.Date = window.RealDate"); await until("document.querySelector('main[aria-busy=false]')");

    PROVIDERS[0] = { ...real, collect: async (...a) => { const r = await real.collect(...a); return { ...r, projectRows: [], projectSources: [], warnings: ['Project statistics are unavailable: synthetic failure'] }; } };
    await reread();
    for (const view of ['dashboard', 'history', 'cards']) { await go(view); check((await text('main')).includes('may be too low or too high'), `${view} says that the figures may be wrong`); }
    await go('projects'); await shot('projects-failed');
    check((await text('main')).includes('Data sources has the details') && !(await text('main')).includes('unavailable for Claude Code'), 'projects explains the failed report without contradicting itself');
    await go('dashboard'); await shot('incomplete');
    const incomplete = PROVIDERS[0];
    PROVIDERS[0] = { ...real, collect: async () => ({ rows: [], projectRows: [], projectSources: [], warnings: ['synthetic damage'], damagedSources: ['claude'] }) };
    await reread();
    for (const view of ['dashboard', 'projects', 'cards']) { await go(view); check((await text('main')).includes('No usage could be read') && !(await text('main')).includes('No usage found'), `${view} does not call damaged records missing`); }
    await shot('all-damaged');
    PROVIDERS[0] = incomplete; await go('dashboard'); await reread();
    await click('main .link'); check(await text('h1') === 'Data sources' && (await text('main')).includes('synthetic failure'), 'the notice leads to the details');
    win.setSize(1100, 640); await settled(); await js("document.querySelector('main').focus()"); page.sendInputEvent({ type: 'keyDown', keyCode: 'PageDown' }); page.sendInputEvent({ type: 'keyUp', keyCode: 'PageDown' }); await wait(500);
    check(await js("const m = document.querySelector('main'); return m.tabIndex === 0 && m.scrollTop > 0"), 'the page scrolls by keyboard'); win.setSize(1100, 720);
    // Usage whose model is not recorded can still have an estimate. Usage without a cost must not get one.
    const nameless = (status) => async (...a) => { const r = await real.collect(...a), change = (x) => (x.source === 'codex' ? { ...x, model: null, costStatus: status, cost: status === 'unpriced' ? null : x.cost } : x); return { ...r, rows: r.rows.map(change) }; };
    const line = (label, name) => js(`return [...document.querySelectorAll('[aria-label="${label}"] tbody tr')].find((r) => r.innerText.startsWith('${name}'))?.innerText ?? ''`);
    await go('dashboard'); await click('.filters input[value="30d"]');
    PROVIDERS[0] = { ...real, collect: nameless('estimated') }; await reread();
    const lines = [await line('By model', 'Not attributed to a model'), await line('By tool', 'Codex'), await line('By provider', 'Unknown')];
    check(lines.every((l) => /\$\d/.test(l) && !/Unavailable|In model costs/.test(l)), 'usage without a model name shows its estimate by model, tool, and provider');
    check((await text('.estimate')).includes('Some prices are approximate'), 'the total says that some prices are approximate');
    await shot('nameless-estimated');
    for (const view of ['history', 'projects', 'cards']) { await go(view); check((await text('main')).length > 200, `${view} works when a model name is missing`); }
    PROVIDERS[0] = { ...real, collect: nameless('unpriced') }; await go('dashboard'); await reread();
    check((await line('By tool', 'Codex')).includes('Unavailable') && (await text('.estimate')).includes('have no known price') && (await text('.estimate-figure')).startsWith('≥'), 'usage without a cost is unavailable and makes the total a minimum');
    for (const id of ['claude', 'gemini', 'opencode']) await click(`.tools input[value=${id}]`);
    await click('.usage-chart input[value=cost]'); await settled();
    check((await text('.usage-chart')).includes('No price is known for the usage in this range'), 'a chart without any cost says so');
    await click('.usage-chart input[value=total]');
    for (const id of ['claude', 'gemini', 'opencode']) await click(`.tools input[value=${id}]`);
    PROVIDERS[0] = real; await reread(); await go('dashboard');
    check(!(await text('main')).includes('too low or too high'), 'the notice disappears after a complete read');

    const { createSocket } = await import('node:dgram');
    const udp = createSocket('udp4'); let packets = 0;
    udp.on('message', () => { packets++; });
    await new Promise((r) => udp.bind(0, '127.0.0.1', r));
    await js(`const c = new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:${udp.address().port}' }] }); c.createDataChannel('x'); await c.setLocalDescription(await c.createOffer()); await new Promise((r) => setTimeout(r, 2000)); c.close();`);
    udp.close();
    check(packets === 0, `WebRTC sends nothing (${packets} packets)`);

    // Last: change a card and close the window in the same moment. The app must save before it quits.
    await go('cards');
    if (problems.length) return;
    const file = join(app.getPath('userData'), 'settings.json');
    await new Promise((done) => {
      app.on('will-quit', (e) => {
        e.preventDefault();
        const saved = JSON.parse(readFileSync(file, 'utf8')).cardOptions;
        check(saved.title === 'Closed at once 9', `a change made just before closing is saved (${saved.title})`);
        done();
      });
      js("const i = document.querySelector('.cards-options input[type=text], .cards-options input:not([type])'); for (let n = 0; n < 10; n++) { i.value = 'Closed at once ' + n; i.dispatchEvent(new Event('input', { bubbles: true })); } window.close();").catch(() => {});
    });
    async function reread() { await wait(50); page.sendInputEvent({ type: 'keyDown', keyCode: 'F5' }); page.sendInputEvent({ type: 'keyUp', keyCode: 'F5' }); await wait(80); await until("document.querySelector('main[aria-busy=false]')"); await settled(); }
  }

  async function flow() {
    const { PROVIDERS } = await import('../src/core/providers/index.js');
    const { collectSnapshot } = await import('../src/core/snapshot.js');
    const { filterRows, rangeDates, totals } = await import('../src/core/aggregate.js');
    const { formatInt, formatTotalCost } = await import('../src/core/format.js');
    const snapshot = await collectSnapshot();
    const expected = (range, sources) => totals(filterRows(snapshot.rows, { ...rangeDates(range, snapshot.today), sources }));
    const files = mkdtempSync(join(out, 'saved-'));
    let answer = null, asked = null;
    dialog.showSaveDialog = async (_w, options) => { asked = options; return answer ? { canceled: false, filePath: answer } : { canceled: true }; };
    const key = async (keyCode, modifiers = []) => { page.sendInputEvent({ type: 'keyDown', keyCode, modifiers }); page.sendInputEvent({ type: 'keyUp', keyCode, modifiers }); await wait(60); };
    win.focus(); page.focus();

    check(await js("return typeof require === 'undefined' && typeof process === 'undefined' && Object.keys(window.usagewell).sort().join() === 'appInfo,copyText,getSettings,getSnapshot,onScanStep,saveFile,setSettings'"), 'page sees only the documented bridge');
    check((await text('.custom-home')).includes('USAGEWELL_DATA_HOME'), 'custom folder notice is visible');

    for (const range of ['today', '7d', '30d', '90d', '365d', 'all']) {
      await click(`.filters input[value="${range}"]`); await settled();
      const t = expected(range);
      check((await text('.statement')).includes(formatInt(t.total)) && (await text('.statement')).includes(formatTotalCost(t)), `${range}: total and estimate match the engine data`);
      if (range !== '30d') await shot(`range-${range}`);
    }
    await click('.tools input[value=codex]'); await settled();
    check((await text('.statement')).includes(formatInt(expected('all', ['claude', 'gemini', 'opencode']).total)), 'tool filter changes totals');
    check(await js("return !document.querySelector('.chart .fill-codex') && Boolean(document.querySelector('.chart .fill-claude'))"), 'chart follows the tool filter');
    await go('history');
    check((await text('tfoot')).includes(formatTotalCost(expected('all', ['claude', 'gemini', 'opencode']))), 'history keeps the filters');
    for (const id of ['claude', 'gemini', 'opencode']) await click(`.tools input[value=${id}]`);
    check((await text('main')).includes('No tools selected'), 'no tools selected is explained');
    await shot('no-tools');
    check(await js("document.querySelector('.export-slot .btn').click(); await new Promise(r => setTimeout(r, 100)); const d = document.querySelector('.popover .btn-primary').disabled; document.querySelector('.popover').hidePopover(); return d"), 'nothing to export when no tools are selected');
    await click('.state .btn'); await settled();
    check(await js("return document.querySelectorAll('.tools input:checked').length") === 4, 'show all tools restores them');

    for (const period of ['weekly', 'monthly', 'all', 'daily']) {
      await click(`[aria-label="Group by"] input[value=${period}]`); await settled();
      check((await text('main')).includes({ weekly: 'Weekly', monthly: 'Monthly', all: 'All time', daily: 'Daily' }[period] + ' totals'), `history groups ${period}`);
      check(await js(`return document.activeElement.value === '${period}'`), 'focus stays on the grouping');
      await shot(`history-${period}`);
    }
    const before = await js("return document.querySelectorAll('tbody tr').length");
    await click('.more'); check(await js("return document.querySelectorAll('tbody tr').length") > before, 'show all periods');

    await go('dashboard');
    await click('.filters input[value="30d"]');
    await click('.usage-chart input[value=cost]'); await settled();
    check((await text('.usage-chart h2')).includes('API-equivalent'), 'cost measure'); await shot('chart-cost');
    await click('.usage-chart input[value=table]'); await settled();
    check(await js("return document.querySelectorAll('.chart-table tbody tr').length") === 30, 'chart table lists all 30 days'); await shot('chart-table');
    await click('.usage-chart input[value=chart]'); await click('.usage-chart input[value=total]'); await settled();
    await js("document.querySelector('.chart').focus()");
    await key('Left'); await key('Left');
    check((await text('.chart-tip')).length > 10 && (await text('.chart [aria-live]')).length > 10, 'arrow keys read the chart'); await shot('chart-keyboard');
    await key('Escape'); check(await js("return document.querySelector('.chart-tip').hidden"), 'escape closes the reading');
    const box = await js("const r = document.querySelector('.chart-plot').getBoundingClientRect(); return [r.x, r.y, r.width]");
    page.sendInputEvent({ type: 'mouseMove', x: Math.round(box[0] + box[2] * 0.6), y: Math.round(box[1] + 100) }); await wait(80);
    check(!(await js("return document.querySelector('.chart-tip').hidden")), 'pointer reads the chart'); await shot('chart-pointer');

    await click('.export-slot .btn'); await settled(); await shot('export');
    await click('.popover input[value=json]'); await click('.popover input[type=checkbox]');
    await click('.popover .btn-primary'); await settled();
    check(asked.defaultPath.endsWith(`usagewell-30d-${snapshot.today}.json`) && !readdir().length, 'cancelled save writes nothing');
    answer = join(files, 'usage.json');
    await click('.popover .btn-primary'); await until("document.querySelector('.toast').innerText.includes('usage.json')");
    const json = JSON.parse(readFileSync(answer, 'utf8'));
    check(json.totals.total === expected('30d').total && json.projects.length > 0, 'JSON export matches the filters and includes projects when asked'); await shot('exported');
    await click('.export-slot .btn'); await settled(); await click('.popover input[value=csv]');
    check((await text('.popover .notice')).includes('Codex'), 'CSV with project names lists the tools it leaves out'); await shot('export-csv-projects');
    await click('.popover input[type=checkbox]');
    answer = join(files, 'usage.csv');
    await click('.popover .btn-primary'); await until("document.querySelector('.toast').innerText.includes('usage.csv')");
    const csv = readFileSync(answer, 'utf8');
    check(!csv.includes('project') && !csv.includes('harbor') && csv.trim().split('\r\n').length === filterRows(snapshot.rows, rangeDates('30d', snapshot.today)).length + 1, 'CSV export has no project names by default');
    answer = join(files, 'missing', 'x.csv');
    await click('.export-slot .btn'); await settled(); await click('.popover .btn-primary'); await wait(200);
    check((await text('.popover [role=alert]')).includes('folder'), 'save errors are explained'); await shot('export-error');
    await key('Escape'); check(!(await js("return document.querySelector('.popover').matches(':popover-open')")), 'escape closes the export panel');
    const spot = await js("const r = document.querySelector('.export-slot > .btn').getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }");
    const press = async () => { for (const type of ['mouseDown', 'mouseUp']) page.sendInputEvent({ type, ...spot, button: 'left', clickCount: 1 }); await settled(); return js("return document.querySelector('.popover').matches(':popover-open')"); };
    const presses = [await press(), await press(), await press(), await press()];
    check(presses.join() === 'true,false,true,false', `the pointer opens and closes the export panel with its button (${presses})`);

    await go('projects');
    check((await text('.view > .notice')).includes('Codex'), 'projects names the unsupported tools');
    await click('[data-key=key]'); check(await js("return document.querySelector('th[aria-sort=ascending]').innerText.trim()") === 'Project folder', 'projects sort by name'); await shot('projects-sorted');
    await click('.tools input[value=claude]'); await settled(); await shot('projects-filtered');
    check((await text('main')).includes('filtered out'), 'projects explains a hidden Claude Code');
    const include = await js("const r = document.querySelector('.state .btn').getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }");
    for (const type of ['mouseDown', 'mouseUp']) page.sendInputEvent({ type, ...include, button: 'left', clickCount: 1 });
    await settled(); check(await js("return document.querySelectorAll('tbody tr').length") > 0, 'projects restores Claude Code');
    check(await js("return document.activeElement === document.querySelector('main') && !document.activeElement.matches(':focus-visible')"), 'the page area takes the focus of a removed button, without an outline for pointer users');

    const refused = await js(`return Promise.all([window.usagewell.saveFile({ kind: 'exe', suggestedName: 'a', content: 'x' }), window.usagewell.copyText(5), window.usagewell.getSnapshot(5).then(() => 'accepted', () => 'refused')])`);
    check(refused[0].ok === false && refused[1].ok === false && refused[2] === 'refused', 'invalid bridge calls are refused');
    const blocked = await js(`
      const load = (src) => new Promise((r) => { const i = new Image(); i.onload = () => r('loaded'); i.onerror = () => r('blocked'); i.src = src; });
      const imported = (u) => import(u).then(() => 'loaded', () => 'blocked');
      const opened = window.open('https://example.com'); location.href = 'https://example.com';
      return [await load('https://example.com/x.png'), await imported('app://usagewell/core/snapshot.js'), await imported('app://usagewell/desktop/main.js'), await imported('app://usagewell/%2e%2e/package.json'), opened === null ? 'blocked' : 'loaded', location.protocol, (() => { try { eval('1'); return 'ran'; } catch { return 'blocked'; } })()]`);
    check(blocked.join() === 'blocked,blocked,blocked,blocked,blocked,app:,blocked', `outside content is blocked (${blocked})`);
    // Those attempts are supposed to log errors.
    for (let i = problems.length - 1; i >= 0; i--) if (/example\.com|app:\/\/usagewell\/(core\/snapshot|desktop\/main|package)|unsafe-eval|404/.test(problems[i])) problems.splice(i, 1);

    await go('cards'); await shot('cards');
    const real = PROVIDERS[0];
    PROVIDERS[0] = { ...real, collect: async () => { await wait(300); throw Object.assign(new Error('Reading usage records took too long and was stopped.'), { code: 'ENGINE_TIMEOUT' }); } };
    await go('dashboard'); await key('F5'); await shot('refreshing');
    await until("document.querySelector('.notice-danger')", 'the refresh error');
    check((await text('.statement')).includes(formatInt(expected('30d').total)), 'failed refresh keeps the last figures'); await shot('refresh-failed');
    PROVIDERS[0] = real;
    await click('.page-tools > .btn'); await until("!document.querySelector('.notice-danger') && document.querySelector('main[aria-busy=false]')");
    check(true, 'refresh recovers');

    await click('.filters input[value="90d"]'); await setTheme('dark'); await wait(300);
    check(nativeTheme.themeSource === 'dark', 'theme choice reaches the window');
    const stored = JSON.parse(readFileSync(join(app.getPath('userData'), 'settings.json'), 'utf8'));
    check(stored.range === '90d' && stored.theme === 'dark' && stored.version === 1, 'preferences are saved');
    page.reload(); await until("document.querySelector('main[aria-busy=false]')");
    check(await js("return document.querySelector('.filters input[value=\"90d\"]').checked"), 'preferences are restored');
    if (hasSettings) {
      const sizes = () => js("return [document.documentElement, document.querySelector('h1')].map((e) => parseFloat(getComputedStyle(e).fontSize))");
      const saved = () => JSON.parse(readFileSync(join(app.getPath('userData'), 'settings.json'), 'utf8')).textSize;
      const all = {};
      for (const size of ['large', 'standard', 'larger']) { // Starts with a change: choosing the default again saves nothing.
        await choose('.text-size', size); await wait(300); all[size] = await sizes();
        check(saved() === size, `text size ${size} is saved`);
      }
      check([0, 1].every((i) => all.standard[i] < all.large[i] && all.large[i] < all.larger[i]), `text size changes the page and headings (${['standard', 'large', 'larger'].map((s) => all[s].join('/')).join(', ')} px)`);
      await shot('text-larger');
      page.reload(); await wait(200); await until("document.querySelector('main[aria-busy=false]')");
      check((await sizes()).join() === all.larger.join(), 'text size is kept after a reload');
      await choose('.text-size', 'larger');
      check(await has('.text-size input[value=larger]:checked'), 'settings show the chosen text size');
      await choose('.text-size', 'standard'); await wait(300); await go('dashboard');
    } else console.log('SKIP  text size (this version has no settings view)');
    await js("document.activeElement?.blur()"); await key('Tab'); await key('Tab'); await key('Tab'); await shot('focus');
    page.setZoomFactor(1.5); await settled(); await shot('zoom-150');
    check(await js("const m = document.querySelector('main'); return m.scrollWidth <= m.clientWidth"), 'no sideways scrolling at 150% zoom');
    rmSync(files, { recursive: true, force: true });
    function readdir() { return ['usage.json', 'usage.csv'].filter((f) => existsSync(join(files, f))); }
  }
  if (problems.length) throw new Error(`${problems.length} problem(s):\n${[...new Set(problems)].join('\n')}`);
  if (!BY_SIZE) console.log(`OK ${scenario}: ${out}`);
}

/** Runs inside the page, so it uses nothing from this file. Returns [{ check, element, sample, detail }]. */
function audit(LIMITS) {
  const found = new Map(), styles = new Map();
  const css = (e) => styles.get(e) ?? styles.set(e, getComputedStyle(e)).get(e);
  const own = (e) => { const c = (e.getAttribute('class') ?? '').trim().split(/\s+/)[0]; return e.localName + (e.id && !/\d/.test(e.id) ? `#${e.id}` : c ? `.${c}` : ''); };
  const label = (e) => { const near = /[.#]/.test(own(e)) ? null : e.parentElement?.closest('[class], [id]'); return near ? `${own(near)} ${own(e)}` : own(e); };
  const sampleOf = (e) => (e.matches('html, body, #app, main') ? '' : e.getAttribute('aria-label') || e.innerText || e.textContent || e.value || '').trim().replace(/\s+/g, ' ').slice(0, 32);
  // Elements of the same kind are counted together, and the worst one (lowest score) is shown. Other problems name each element.
  const add = (check, e, detail, score = null) => {
    const element = label(e), sample = sampleOf(e), key = `${check}|${element}|${score === null ? sample : ''}`, old = found.get(key);
    if (!old) found.set(key, { check, element, detail, sample, score, count: 1 });
    else { old.count++; if (score !== null && score < old.score) Object.assign(old, { detail, sample, score }); }
  };
  const px = (n) => Math.round(n * 10) / 10;

  const all = [...document.body.querySelectorAll('*')];
  const readerOnly = all.filter((e) => css(e).clipPath === 'inset(50%)' || (css(e).position === 'absolute' && css(e).overflowX === 'hidden' && e.clientWidth <= 1));
  const visible = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !readerOnly.some((x) => x.contains(e)); };
  const disabled = (e) => Boolean(e.closest(':disabled, [aria-disabled=true]') || e.closest('label')?.querySelector(':disabled'));
  // A control inside a label is reached through the whole label.
  const targets = [...new Set([...document.querySelectorAll('button, a[href], select, textarea, summary, input:not([type=hidden])')].map((e) => (e.matches('input, select, textarea') && e.closest('label')) || e))].filter(visible);
  const headings = [...document.querySelectorAll('h1, h2, h3, h4, legend')].filter(visible);
  const chartLabels = [...document.querySelectorAll('svg text')].filter(visible);

  /** The part of an element that can be seen now, and what cuts it off. Scrollable areas do not cut: their content can be reached. */
  function reach(e) {
    const q = e.getBoundingClientRect(), box = { l: q.left, t: q.top, r: q.right, b: q.bottom };
    let cut = null;
    const limit = (by, l, t, r, b, x, y) => {
      const over = Math.max(x ? Math.max(l - box.l, box.r - r) : 0, y ? Math.max(t - box.t, box.b - b) : 0);
      if (over > 1) cut ??= `${px(over)} px cut off by ${by}`;
      box.l = Math.max(box.l, l); box.t = Math.max(box.t, t); box.r = Math.min(box.r, r); box.b = Math.min(box.b, b);
      return box.r > box.l && box.b > box.t;
    };
    for (let a = e; a && css(a).position !== 'fixed'; a = a.parentElement) {
      const p = a.parentElement;
      if (!p) break;
      const s = css(p), hides = (v) => v === 'hidden' || v === 'clip';
      if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
      const o = p.getBoundingClientRect(), l = o.left + p.clientLeft, t = o.top + p.clientTop;
      if (!limit(own(p), l, t, l + p.clientWidth, t + p.clientHeight, hides(s.overflowX), hides(s.overflowY))) return { cut, box: null };
    }
    const seen = limit('the window', 0, 0, innerWidth, innerHeight, true, true);
    return { cut, box: seen ? box : null };
  }

  // Sideways scrolling, with the element that causes it.
  const main = document.querySelector('main');
  const sideways = (e) => ['auto', 'scroll'].includes(css(e).overflowX);
  for (const e of [document.documentElement, document.body, document.getElementById('app'), main]) {
    if (e.scrollWidth - e.clientWidth <= 1) continue;
    const edge = e.getBoundingClientRect().left + e.clientLeft + e.clientWidth;
    const inside = (x) => { for (let a = x.parentElement; a && a !== e; a = a.parentElement) if (css(a).overflowX !== 'visible') return true; return false; };
    const cause = all.filter((x) => e.contains(x) && x.getBoundingClientRect().right > edge + 1 && visible(x) && !inside(x)).at(-1);
    add('scroll', e, `${e.scrollWidth - e.clientWidth} px too wide${cause ? `, because of ${label(cause)}` : ''}`);
  }
  for (const e of all) if (e !== main && e.id !== 'app' && sideways(e) && e.scrollWidth - e.clientWidth > 1 && visible(e)) add('note', e, `scrolls sideways inside its own area by ${e.scrollWidth - e.clientWidth} px`);

  const items = [...targets, ...headings, ...chartLabels].map((e) => ({ e, ...reach(e) }));
  for (const { e, cut } of items) if (cut) add('cut', e, cut);

  // Clipped text.
  const pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  for (const e of all) {
    if (e.closest('svg') || !e.clientWidth || !(e.innerText || e.value) || !visible(e)) continue;
    const s = css(e), wide = e.scrollWidth - e.clientWidth, high = e.scrollHeight - e.clientHeight;
    const hides = (v) => v === 'hidden' || v === 'clip';
    if (e.matches('select')) {
      pen.font = s.font;
      const need = pen.measureText(e.selectedOptions[0]?.text ?? '').width, room = e.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) - (s.appearance === 'none' ? 0 : 18);
      if (need > room + 1) add('clipped', e, `needs ${px(need)} px, has ${px(room)} px`);
    } else if ((hides(s.overflowX) || e.matches('input:not([type=checkbox], [type=radio], [type=color], [type=range]), textarea')) && wide > 1) add('clipped', e, `${wide} px of text hidden sideways`);
    else if (hides(s.overflowY) && high > 2) add('clipped', e, `${high} px of text hidden below`);
    else if (targets.includes(e) && wide > 1) add('clipped', e, `text is ${wide} px wider than the control`);
  }

  // Overlaps. Something fixed in place may cover what scrolls below it.
  const pinned = (e) => { for (let a = e; a; a = a.parentElement) if (['sticky', 'fixed'].includes(css(a).position)) return a; return null; };
  for (const [i, a] of items.entries()) for (const b of items.slice(i + 1)) {
    if (!a.box || !b.box || a.e.contains(b.e) || b.e.contains(a.e)) continue;
    const x = Math.min(a.box.r, b.box.r) - Math.max(a.box.l, b.box.l), y = Math.min(a.box.b, b.box.b) - Math.max(a.box.t, b.box.t);
    if (x > 1 && y > 1 && pinned(a.e) === pinned(b.e)) add('overlap', a.e, `overlaps ${label(b.e)} "${sampleOf(b.e)}" by ${px(x)}x${px(y)} px`);
  }

  for (const e of targets) {
    const r = e.getBoundingClientRect();
    if (r.width < LIMITS.target - 0.5 || r.height < LIMITS.target - 0.5) add('target', e, `${px(r.width)}x${px(r.height)} px`, Math.min(r.width, r.height));
    const glyph = e.matches('label') ? e.querySelector('input[type=checkbox]') : null, g = glyph?.getBoundingClientRect();
    if (glyph && visible(glyph) && (g.width < LIMITS.glyph - 0.5 || g.height < LIMITS.glyph - 0.5)) add('glyph', glyph, `${px(g.width)}x${px(g.height)} px`, Math.min(g.width, g.height));
  }

  // Colors as painted: every background and opacity from the page down to the element.
  const colors = new Map();
  const rgba = (c) => {
    if (!colors.has(c)) { pen.clearRect(0, 0, 1, 1); pen.fillStyle = '#000'; pen.fillStyle = c; pen.fillRect(0, 0, 1, 1); colors.set(c, [...pen.getImageData(0, 0, 1, 1).data].map((v, i) => (i === 3 ? v / 255 : v))); }
    return colors.get(c);
  };
  const mix = (under, over, alpha) => under.map((v, i) => v + (over[i] - v) * alpha);
  const base = matchMedia('(prefers-color-scheme: dark)').matches ? [18, 18, 18] : [255, 255, 255];
  function paint(e, ink) {
    const chain = [];
    for (let a = e; a; a = a.parentElement) chain.unshift(a);
    const layer = (i, under) => {
      const back = rgba(css(chain[i]).backgroundColor);
      let c = mix(under, back, back[3]);
      if (i < chain.length - 1) c = layer(i + 1, c);
      else if (ink) { const k = rgba(ink); c = mix(c, k, k[3]); }
      return mix(under, c, Number(css(chain[i]).opacity));
    };
    return layer(0, base);
  }
  const luminance = (c) => { const [r, g, b] = c.map((v) => { const n = v / 255; return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
  const down = (n) => (Math.floor(n * 100) / 100).toFixed(2);

  // Text size and contrast.
  const texts = new Set([...document.querySelectorAll('select, textarea, input:not([type=checkbox], [type=radio], [type=color], [type=range], [type=hidden])')].filter((e) => e.value || e.placeholder));
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) { const p = walker.currentNode.parentElement; if (walker.currentNode.data.trim() && !p.closest('option, script, style')) texts.add(p); }
  for (const e of texts) {
    if (!visible(e)) continue;
    const s = css(e), drawn = e.closest('svg') && e.getScreenCTM?.();
    const size = parseFloat(s.fontSize) * (drawn ? Math.hypot(drawn.a, drawn.b) : e.currentCSSZoom ?? 1);
    if (size < LIMITS.font - 0.01) add('font', e, `${px(size)} px`, size);
    if (disabled(e)) continue;
    let image = false;
    for (let a = e; a; a = a.parentElement) if (css(a).backgroundImage !== 'none') image = true;
    if (image) { add('note', e, 'is on a background image, so its contrast was not measured'); continue; }
    const large = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700);
    const color = drawn ? s.fill : !e.value && e.placeholder ? getComputedStyle(e, '::placeholder').color : s.color;
    const value = ratio(paint(e, color), paint(e));
    if (value < (large ? LIMITS.largeText : LIMITS.text)) add('contrast', e, `${down(value)}:1`);
  }

  // A control's outline, or its fill, must stand out from what is around it. The system draws native checkboxes.
  for (const e of new Set([...targets, ...document.querySelectorAll('input, select, textarea')])) {
    if (!visible(e) || disabled(e) || (e.matches('[type=checkbox], [type=radio]') && css(e).appearance !== 'none')) continue;
    const s = css(e), lines = ['Top', 'Right', 'Bottom', 'Left'].filter((d) => parseFloat(s[`border${d}Width`]) > 0 && rgba(s[`border${d}Color`])[3] > 0).map((d) => s[`border${d}Color`]);
    if (!lines.length) continue;
    const around = paint(e.parentElement), value = Math.max(ratio(paint(e), around), ...lines.map((c) => ratio(paint(e.parentElement, c), around)));
    if (value < LIMITS.border) add('border', e, `${down(value)}:1`, value);
  }
  return [...found.values()];
}

/** Runs inside the page, so it uses nothing from this file. Finds Tab stops and scrolling areas, and judges the focused element. */
function keyboardTools() {
  const CONTROLS = 'button, a[href], select, textarea, summary, input:not([type=hidden])';
  const css = getComputedStyle, ids = new Map(), px = (n) => Math.round(n * 10) / 10;
  const id = (e) => { for (const [k, v] of ids) if (v.deref() === e) return k; ids.set(ids.size + 1, new WeakRef(e)); return ids.size; };
  const get = (k) => ids.get(k).deref();
  const name = (e) => (e.matches('main') ? 'main' : `${e.localName} ${JSON.stringify((e.getAttribute('aria-label') || e.labels?.[0]?.innerText || (e.matches(CONTROLS) && e.innerText) || e.getAttribute('class') || e.id || '').trim().replace(/\s+/g, ' ').slice(0, 40))}`);
  const shown = (e) => e.checkVisibility({ visibilityProperty: true }) && e.getClientRects().length > 0;
  const group = (e) => [...document.querySelectorAll('input[type=radio]')].filter((x) => x.name === e.name && !x.disabled);
  // Of a radio group, Tab reaches the selected one. Arrow keys reach the others. A control with tabindex -1 stays in the list, so it is reported.
  const list = () => [...document.querySelectorAll(`${CONTROLS}, [tabindex]`)].filter((e) => shown(e) && !e.matches(':disabled') && (e.matches(CONTROLS) || e.tabIndex >= 0)
    && (e.type !== 'radio' || e === (group(e).find((x) => x.checked) ?? group(e)[0])));
  const main = () => document.querySelector('main');
  const pane = () => (css(main()).overflowY === 'visible' ? document.getElementById('app') : main());
  const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const boxOf = (e) => (e.matches('input') && css(e).opacity === '0' ? e.closest('label') : e);

  function clipOf(e) {
    const c = { l: 0, t: 0, r: innerWidth, b: innerHeight };
    for (let a = e; a && css(a).position !== 'fixed'; a = a.parentElement) {
      const p = a.parentElement;
      if (!p) break;
      const s = css(p), r = p.getBoundingClientRect(), l = r.left + p.clientLeft, t = r.top + p.clientTop;
      if (s.overflowX !== 'visible') { c.l = Math.max(c.l, l); c.r = Math.min(c.r, l + p.clientWidth); }
      if (s.overflowY !== 'visible') { c.t = Math.max(c.t, t); c.b = Math.min(c.b, t + p.clientHeight); }
    }
    return c;
  }
  function judge(e) {
    const out = [], box = boxOf(e), s = css(box), r = box.getBoundingClientRect(), c = clipOf(box);
    const wide = parseFloat(s.outlineWidth), reach = wide + parseFloat(s.outlineOffset);
    if (!e.matches(':focus-visible') || s.outlineStyle === 'none' || wide < 1.5) // 2 px, rounded to whole screen pixels
      return ['has no focus outline'];
    const large = r.width > c.r - c.l - 40 || r.height > c.b - c.t - 40; // With the outline it cannot be shown whole.
    const seen = { l: Math.max(r.left, c.l), t: Math.max(r.top, c.t), r: Math.min(r.right, c.r), b: Math.min(r.bottom, c.b) };
    const hidden = Math.max(r.width - (seen.r - seen.l), r.height - (seen.b - seen.t));
    if (seen.r - seen.l < Math.min(24, r.width) - 1 || seen.b - seen.t < Math.min(24, r.height) - 1) return ['is out of sight'];
    if (!large && hidden > 1) out.push(`is cut off by ${px(hidden)} px (${Object.entries({ left: c.l - r.left, top: c.t - r.top, right: r.right - c.r, bottom: r.bottom - c.b }).filter(([, n]) => n > 1).map(([side]) => side).join(', ')})`);
    const sides = { left: r.left - reach >= c.l - 1, top: r.top - reach >= c.t - 1, right: r.right + reach <= c.r + 1, bottom: r.bottom + reach <= c.b + 1 };
    const cut = Object.keys(sides).filter((k) => !sides[k]);
    // A control in the first or last column of a table can touch the edge of its scrolling area. Three sides stay visible.
    if (large ? cut.length === 4 : cut.length > 1 || !(sides.top && sides.bottom)) out.push(`outline is cut off: ${cut.join(', ')}`);
    const x = [seen.l + 4, (seen.l + seen.r) / 2, seen.r - 4], y = [seen.t + 4, (seen.t + seen.b) / 2, seen.b - 4];
    for (const [i, j] of [[1, 1], [0, 0], [2, 0], [0, 2], [2, 2]]) {
      const hit = document.elementFromPoint(x[i], y[j]);
      if (hit && !box.contains(hit) && !hit.contains(box)) { out.push(`is covered by ${name(hit)}`); break; }
    }
    return out;
  }

  return {
    id, frame,
    // Drawing a chart takes several frames: measure, draw, and measure again.
    rest: async () => { for (let i = 0; i < 3; i++) await frame(); },
    stops: (within = 'body') => list().filter((e) => e.closest(within)).map((e) => ({ id: id(e), name: name(e) })),
    focus: (k) => get(k).focus({ focusVisible: true }),
    here: () => { const e = document.activeElement; return !e || e === document.body || !shown(e) ? { id: null } : { id: id(e), name: name(e), problems: judge(e) }; },
    /** Stops that lie above and left of the one before them inside the same block. */
    jumps: (order) => order.map(get).filter((e, i, all) => {
      const a = i > 0 && all[i - 1].getBoundingClientRect(), b = e.getBoundingClientRect(), block = (x) => x.closest('.popover, .panel, aside, header');
      return a && block(e) && block(e) === block(all[i - 1]) && !e.contains(all[i - 1]) && !all[i - 1].contains(e) && b.bottom <= a.top && b.right <= a.left;
    }).map(name),
    scrollers: () => [...document.querySelectorAll('body *')].filter(shown).map((e) => {
      const s = css(e), can = (v) => v === 'auto' || v === 'scroll';
      return { e, y: can(s.overflowY) && e.scrollHeight > e.clientHeight + 1, x: can(s.overflowX) && e.scrollWidth > e.clientWidth + 1 };
    }).filter((s) => s.x || s.y).map(({ e, x, y }) => {
      const all = list(), self = e === pane() ? main() : e;
      // Keys that a select or a text field would use itself do not scroll.
      const from = all.includes(self) ? self : self.matches('main') ? null : all.findLast((k) => e.contains(k) && !k.matches('select, textarea, input:not([type=checkbox], [type=radio])')) ?? null;
      return { id: id(e), name: name(e), x, y, from: from && id(from) };
    }),
    position: (k, axis) => {
      const e = get(k), at = axis === 'y' ? e.scrollTop : e.scrollLeft, max = axis === 'y' ? e.scrollHeight - e.clientHeight : e.scrollWidth - e.clientWidth;
      return { at: Math.round(at), max, start: at < 1, end: at > max - 1.5 };
    },
    groups: () => [...document.querySelectorAll('[role=radiogroup]')].filter(shown).map((g) => g.getAttribute('aria-label')),
    choice: (label) => { const c = document.querySelector(`[role=radiogroup][aria-label="${label}"] :checked`); return c && { id: id(c), value: c.value, focused: document.activeElement === c }; },
    page: () => {
      const p = pane(), over = p.scrollHeight - p.clientHeight, all = list(), inside = p.lastElementChild === main() || p === main() ? main() : p.querySelector('.content');
      const bottom = p === main() ? main().querySelector('.view').getBoundingClientRect().bottom + parseFloat(css(main()).paddingBottom) : inside.getBoundingClientRect().bottom;
      return { scrolls: over > 1, over, spare: Math.floor(p.getBoundingClientRect().bottom - bottom), stop: main().tabIndex === 0,
        before: id(all.findLast((e) => e !== main() && main().compareDocumentPosition(e) & Node.DOCUMENT_POSITION_PRECEDING)) };
    },
  };
}
