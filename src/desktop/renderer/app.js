import { h, s, segmented } from './dom.js';
import { sourceName } from '../../core/catalog.js';
import { exportControl } from './export-panel.js';
import { activeTools, RANGE_LABELS, select, seriesOf } from './model.js';
import { swatch } from './chart.js';
import { dashboard } from './views/dashboard.js';
import { historyView } from './views/history.js';
import { projectsView } from './views/projects.js';
import { createScan } from './views/scan.js';
import { settingsView } from './views/settings.js';
import { sourcesView } from './views/sources.js';

const api = window.usagewell;
const info = api.appInfo;
const VIEWS = { dashboard: 'Dashboard', history: 'History', projects: 'Projects', cards: 'Stats card', sources: 'Data sources', settings: 'Settings' };
const ICONS = {
  dashboard: 'M3 16.5h14M5.5 13.5v-4M10 13.5v-9M14.5 13.5v-6', history: 'M10 6v4.25l2.75 1.75M3.5 10a6.5 6.5 0 1 0 2-4.7L3.5 7.2M3.5 3.75V7.2h3.4',
  projects: 'M2.75 15.25V4.75h5l1.75 2h7.75v8.5z', cards: 'M2.75 4.25h14.5v11.5H2.75zM5.75 7.5h4M5.75 12.5h8.5M5.75 10h6',
  sources: 'M3.5 5.25c0-1.25 2.9-2.25 6.5-2.25s6.5 1 6.5 2.25S13.6 7.5 10 7.5 3.5 6.5 3.5 5.25v9.5C3.5 16 6.4 17 10 17s6.5-1 6.5-2.25v-9.5M3.5 10c0 1.25 2.9 2.25 6.5 2.25s6.5-1 6.5-2.25',
  settings: 'M3 6h8M15 6h2M3 14h2M9 14h8M13 4v4M7 12v4',
};
const FILTERED = new Set(['dashboard', 'history', 'projects']);

const state = {
  view: 'dashboard', snapshot: null, error: null, loading: true, hidden: new Set(),
  settings: { theme: 'system', range: '30d', period: 'daily', textSize: 'standard', cardOptions: {} },
  ui: { dashboard: { measure: 'total', mode: 'chart' }, history: { measure: 'total', mode: 'chart' }, projectSort: { key: 'total', desc: true } },
};
let cards = null, cardsRun = 0;

// --- Fixed frame. Only its contents are replaced, so focus and scroll survive updates.
const navButtons = Object.entries(VIEWS).map(([id, label]) => h('button', { type: 'button', 'data-view': id, onclick: () => go(id) },
  s('svg', { viewBox: '0 0 20 20', 'aria-hidden': 'true' }, s('path', { d: ICONS[id] })), label));
const customHome = h('p', { class: 'custom-home', hidden: true },
  s('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' }, s('path', { d: 'M1.75 12.5v-9h4.5l1.5 2h6.5v7z' })),
  h('span', null, h('strong', null, 'Custom data folder. '), 'These figures come from the folder in USAGEWELL_DATA_HOME, not from your own records.'));
const title = h('h1', { class: 'view-title', id: 'view-title' });
const updated = h('span', { class: 'updated muted' });
const status = h('span', { class: 'toast', role: 'status' });
const refreshButton = h('button', { type: 'button', class: 'btn', onclick: () => load(true), title: 'Read usage records again (F5)' }, 'Refresh');
const exportSlot = h('span', { class: 'export-slot' }, exportControl({ api, onresult: announce, getContext: () => state.snapshot && { snapshot: state.snapshot, selection: selection(), range: state.settings.range, period: state.settings.period } }));
const filters = h('div', { hidden: true, class: 'filters', role: 'group', 'aria-label': 'Filters' });
const banner = h('div', { role: 'alert' });
const notice = h('div', { class: 'incomplete', hidden: true }, h('p', { class: 'notice' }, 'Some usage records had problems, so these figures may be too low or too high. ',
  h('button', { type: 'button', class: 'link', onclick: () => go('sources') }, 'See details')));
let bannerText = '';
const body = h('div', { class: 'view' });
const failureLive = h('p', { class: 'sr-only', role: 'alert' }); // Always present, so a failed first read is announced too.
const scanLive = h('p', { class: 'sr-only', role: 'status' });
const scan = createScan((text) => { scanLive.textContent = text; });
api.onScanStep((step) => { if (state.loading && !state.snapshot) scan.reach(step); });
const scroller = h('main', { id: 'main', tabIndex: -1, 'aria-labelledby': 'view-title' }, failureLive, scanLive, banner, notice, body);
const head = h('header', { class: 'page-head' }, h('div', { class: 'title-row' }, title, h('div', { class: 'page-tools' }, status, updated, refreshButton, exportSlot)), filters);

document.title = info.name;
document.getElementById('app').append(
  h('aside', null, h('p', { class: 'brand' },
    s('svg', { viewBox: '0 0 20 20', 'aria-hidden': 'true' }, s('path', { d: 'M5 17v-6M10 17V4M15 17V7.5' })), info.name),
  h('nav', { 'aria-label': 'Views' }, navButtons)),
  h('div', { class: 'content' }, customHome, head, scroller));

// In a small or strongly zoomed window the whole page scrolls instead of the main area.
const pane = () => (getComputedStyle(scroller).overflowY === 'visible' ? document.getElementById('app') : scroller);
const selection = () => select(state.snapshot, { range: state.settings.range, hidden: state.hidden });

let toastTimer;
function announce(text) {
  status.textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { status.textContent = ''; }, 6000);
}

async function save(patch) {
  Object.assign(state.settings, patch);
  applyTextSize();
  try { await api.setSettings(patch); } catch { announce('Preferences could not be saved'); }
}

// --- Rendering
function applyTextSize() { document.documentElement.dataset.textSize = state.settings.textSize; }

function drawFilters() {
  const show = FILTERED.has(state.view) && state.snapshot?.rows.length > 0;
  filters.hidden = !show;
  if (!show) return;
  const tools = activeTools(state.snapshot);
  filters.replaceChildren(
    segmented({ label: 'Date range', value: state.settings.range, options: Object.entries(RANGE_LABELS), onchange: (range) => { save({ range }); drawView(); } }),
    ...(tools.length > 1 ? [h('div', { class: 'tools', role: 'group', 'aria-label': 'Tools' }, tools.map((id) => h('label', { class: 'check' },
      h('input', { type: 'checkbox', value: id, checked: !state.hidden.has(id), onchange: (e) => { state.hidden[e.target.checked ? 'delete' : 'add'](id); drawView(); } }),
      swatch(seriesOf(id)), h('span', null, sourceName(id)))))] : []));
}

const unreadable = () => state.snapshot.sources.filter((x) => x.status === 'error');

function drawFrame() {
  for (const b of navButtons) b.dataset.view === state.view ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
  title.textContent = VIEWS[state.view];
  customHome.hidden = !state.snapshot?.customHome;
  exportSlot.hidden = !FILTERED.has(state.view) || !state.snapshot?.rows.length;
  refreshButton.hidden = updated.hidden = state.view === 'settings';
  refreshButton.setAttribute('aria-disabled', String(state.loading));
  refreshButton.textContent = state.loading && state.snapshot ? 'Refreshing' : 'Refresh';
  body.classList.toggle('stale', state.loading && Boolean(state.snapshot));
  scroller.setAttribute('aria-busy', String(state.loading));
  if (state.snapshot) {
    const at = new Date(state.snapshot.generatedAt);
    const sameDay = at.toDateString() === new Date().toDateString();
    updated.textContent = `Updated ${new Intl.DateTimeFormat('en-US', sameDay ? { timeStyle: 'short' } : { dateStyle: 'medium', timeStyle: 'short' }).format(at)}`;
  }
  // Rebuilt only when it changes, so screen readers announce a failure once.
  const failure = state.error && state.snapshot ? state.error.message : '', shownFailure = failure && `${failure}${state.view === 'settings'}`;
  if (shownFailure !== bannerText) {
    bannerText = shownFailure;
    banner.replaceChildren(...(failure ? [h('p', { class: 'notice notice-danger' }, h('strong', null, 'Refresh failed. '), failure, state.view === 'settings' ? '' : ' The figures below are from the last successful read.')] : []));
  }
  notice.hidden = !(!['sources', 'settings'].includes(state.view) && state.snapshot && (state.snapshot.warnings.length > 0 || unreadable().length > 0));
}

const message = (heading, text, ...actions) => h('div', { class: 'state' }, h('h2', null, heading), [text].flat().filter(Boolean).map((t) => (typeof t === 'string' ? h('p', null, t) : t)), actions.length > 0 && h('div', { class: 'actions' }, actions));
const act = (label, onclick, primary) => h('button', { type: 'button', class: `btn${primary ? ' btn-primary' : ''}`, onclick }, label);

function drawView() {
  const { snapshot, view } = state;
  drawFrame();
  if (view !== 'cards' || !snapshot?.rows.length) closeCards();
  if (view === 'settings') return body.replaceChildren(...settingsView({ settings: state.settings, save }));
  if (!snapshot) {
    if (state.loading && body.firstChild === scan.node) return; // Inserting it again would restart its animation.
    body.replaceChildren(state.loading ? scan.node
      : message('Usage records could not be read', [state.error.message, scan.failed(), `Your records were not changed. Error code: ${state.error.code}`], act('Try again', () => load(true), true)));
    return;
  }
  if (view === 'sources') return body.replaceChildren(...sourcesView({ snapshot, info }).filter(Boolean));
  if (!snapshot.rows.length && unreadable().length) {
    return body.replaceChildren(message('No usage could be read', `Records for ${new Intl.ListFormat('en-US').format(unreadable().map((x) => x.name))} could not be used, and no other tool has usage.`, act('Try again', () => load(true), true), act('See details', () => go('sources'))));
  }
  if (!snapshot.rows.length && snapshot.warnings.length) {
    return body.replaceChildren(message('No usage could be read', 'Some records had problems, and no tool has usable usage.', act('Try again', () => load(true), true), act('See details', () => go('sources'))));
  }
  if (!snapshot.rows.length) {
    return body.replaceChildren(message('No usage found yet', [
      `${info.name} reads the records that AI coding tools keep ${snapshot.customHome ? 'in the custom data folder' : 'on this computer'}. It looked for Claude Code, Codex, Gemini CLI, OpenCode, and ${snapshot.sources.length - 4} other tools and found no token usage.`,
      'Use one of these tools, then refresh. There is nothing to connect or sign in to.',
    ], act('Refresh', () => load(true), true), act('See what was checked', () => go('sources'))));
  }
  if (view === 'cards') return drawCards();

  const sel = selection(), { range, period } = state.settings;
  if (sel.none) return body.replaceChildren(message('No tools selected', 'Select at least one tool above to see its usage.', act('Show all tools', showAll, true)));
  if (!sel.rows.length) {
    const last = snapshot.rows.reduce((a, r) => (r.date > a ? r.date : a), '');
    return body.replaceChildren(message('No usage in this selection', `Nothing was recorded for these tools in this range. The most recent usage of any tool is ${new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${last}T00:00:00Z`))}.`,
      act('Show all time', () => keepFocus(() => { save({ range: 'all' }); drawFilters(); drawView(); }), true), sel.shown.length < sel.tools.length && act('Show all tools', showAll)));
  }
  const content = view === 'dashboard' ? dashboard({ snapshot, selection: sel, range, ui: state.ui.dashboard })
    : view === 'history' ? historyView({ snapshot, selection: sel, range, period, ui: state.ui.history, setPeriod: (value) => { save({ period: value }); drawView(); body.querySelector(`[aria-label="Group by"] input[value="${value}"]`).focus(); } })
      : projectsView({ snapshot, selection: sel, ui: state.ui, showTool: (id) => keepFocus(() => { state.hidden.delete(id); drawFilters(); drawView(); }) });
  body.replaceChildren(...content.filter(Boolean));
}

function showAll() { state.hidden.clear(); drawFilters(); drawView(); filters.querySelector('input:checked')?.focus(); }

function closeCards() {
  cardsRun++;
  cards?.destroy();
  cards = null;
}
async function drawCards() {
  if (cards) return cards.update(state.snapshot);
  const run = ++cardsRun, container = h('div', { class: 'cards-host' });
  body.replaceChildren(container);
  try {
    const [{ mountCards }, settings] = await Promise.all([import('./views/cards.js'), api.getSettings()]);
    if (run === cardsRun) cards = mountCards(container, { getSnapshot: () => state.snapshot, api, settings });
  } catch (error) {
    console.error(error);
    if (run === cardsRun) body.replaceChildren(message('The card builder could not start', 'The rest of the app is not affected. If this happens again, reinstall the app.'));
  }
}

function go(view) {
  if (view === state.view) return;
  keepFocus(() => {
    state.view = view;
    drawFilters();
    drawView();
  });
  pane().scrollTop = 0;
}

// Redrawing replaces controls. These find the matching new one, so keyboard users keep their place.
const kind = (e) => [e.tagName, e.type, e.dataset.key, e.type === 'radio' || e.type === 'checkbox' ? e.value : '', e.getAttribute('class')].join('|');
const focusable = () => [...document.querySelectorAll('#app :is(button, input, select, a, [tabindex])')];
function rememberFocus() {
  const e = document.activeElement;
  if (!filters.contains(e) && !body.contains(e)) return () => {};
  const id = kind(e), at = focusable().filter((x) => kind(x) === id).indexOf(e);
  return () => { if (document.activeElement === document.body) focusable().filter((x) => kind(x) === id)[at]?.focus({ preventScroll: true }); };
}

/** When a change removes or hides the focused button, the page area takes the focus, so keyboard users continue from there. */
function keepFocus(change) {
  const inside = scroller.contains(document.activeElement);
  change();
  if (inside && (document.activeElement === document.body || !document.activeElement.checkVisibility())) scroller.focus({ preventScroll: true });
}

async function load(refresh) {
  if (state.loading && refresh) return;
  // The button that starts a retry disappears with the old message, so the result takes over its focus.
  const retrying = !state.snapshot && body.contains(document.activeElement);
  state.loading = true;
  failureLive.textContent = '';
  if (refresh) announce('');
  drawFrame();
  const first = !state.snapshot;
  if (first) { scan.start(); drawView(); }
  let result;
  try { result = await api.getSnapshot({ refresh }); } catch { result = { ok: false, error: { code: 'UNEXPECTED', message: 'The app did not answer. Restart it and try again.' } }; }
  state.loading = false;
  if (first) { if (!result.ok) scan.reach(result.error.step); scan.stop(); }
  state.error = result.ok ? null : result.error;
  if (!result.ok && !state.snapshot) failureLive.textContent = `Usage records could not be read. ${result.error.message}`;
  const hadSnapshot = Boolean(state.snapshot);
  if (result.ok) state.snapshot = result.snapshot;
  // A failed refresh keeps the figures on screen, so only the banner changes.
  if (!result.ok && hadSnapshot) return drawFrame();
  const top = pane().scrollTop, restoreFocus = rememberFocus();
  keepFocus(() => {
    drawFilters();
    drawView();
    if (retrying && document.activeElement === document.body) (body.querySelector('.state .btn') ?? scroller).focus({ preventScroll: true });
    restoreFocus();
  });
  pane().scrollTop = top;
  if (refresh && result.ok) announce('Usage refreshed');
}

// The page area and tables are Tab stops only while they scroll.
const fit = () => {
  const area = pane();
  scroller.tabIndex = area.scrollHeight > area.clientHeight + 1 ? 0 : -1;
  for (const t of document.querySelectorAll('.table-wrap')) {
    t.style.setProperty('--first-column', `${t.querySelector('th').offsetWidth}px`);
    if (t.scrollWidth > t.clientWidth + 1 || t.scrollHeight > t.clientHeight + 1) t.setAttribute('tabindex', '0');
    else if (t === document.activeElement) t.setAttribute('tabindex', '-1'); // Removing it would drop the focus.
    else t.removeAttribute('tabindex');
  }
};
// Everything beside the page area takes height from it, and everything inside it adds height: messages, wrapped filters, larger text.
// The area itself is not observed, because its size can change while other observers run, which the browser reports as an error.
const watch = new ResizeObserver(fit);
for (const e of [document.querySelector('aside'), customHome, head, ...scroller.children]) watch.observe(e);
window.addEventListener('resize', () => requestAnimationFrame(fit)); // For the window height, which none of them follow.
new MutationObserver(fit).observe(body, { childList: true, subtree: true });
// The browser is content when a part of a control is in sight sideways. A heading that Tab reaches should be shown whole.
body.addEventListener('focusin', (e) => { if (e.target.matches('.sort:focus-visible')) e.target.scrollIntoView({ block: 'nearest', inline: 'nearest' }); });

window.addEventListener('keydown', (e) => {
  if (e.key === 'F5' || (e.key.toLowerCase() === 'r' && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey)) { e.preventDefault(); load(true); }
});

// "Today" and the other ranges move on when the app is used again on a later day.
window.addEventListener('focus', () => {
  if (!state.snapshot || state.loading) return;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: state.snapshot.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  if (today !== state.snapshot.today) load(true);
});

try { Object.assign(state.settings, await api.getSettings()); } catch { /* defaults */ }
applyTextSize();
load(false);
