// Card builder: live preview and what it publishes on the left, options on the right.
import { h, s as svgNode, segmented, uid } from '../dom.js';
import { RANGE_NAMES, TITLE_MAX } from '../../../cards/options.js';
import { buildCardData, DEFAULT_OPTIONS, LAYOUTS, normalizeOptions, renderCard, STATS, THEMES } from '../../../cards/index.js';
import { COLOR_KEYS, contrast } from '../../../cards/color.js';
import { describeCard } from '../../../cards/describe.js';
import { BRAND } from '../../../core/brand.js';

const SMALLEST = 0.6; // Below this the text on a card can no longer be read.
const FILE_NAME = `${BRAND.cli}-card.svg`;
const COLOR_NAMES = { background: 'Background', text: 'Text', muted: 'Secondary text', accent: 'Charts', border: 'Border and lines' };
const HINTS = {
  cost: 'Estimated from public API prices. Not what you paid. "≥" means some usage has no known price.',
  activity: 'Relative heights only. Needs a period longer than one day.',
};

/** Keeps every saved option that is still valid and drops the rest. */
function restore(saved) {
  const good = {};
  for (const [key, value] of Object.entries(saved && typeof saved === 'object' ? saved : {})) {
    try { normalizeOptions({ [key]: value }); good[key] = value; } catch { /* an old or damaged value: use the default */ }
  }
  return normalizeOptions(good);
}

// ---- Saving options ----
// Saved at once, so closing the window right after a change loses nothing. Quick changes share one write.
// Shared by every visit to this page, so leaving and returning during a write keeps the newest options.
let latest = null, saving = false, unsaved = false, onSaveError = () => {};
async function persist(api, options) {
  latest = options;
  unsaved = true;
  if (saving) return;
  saving = true;
  while (unsaved) {
    unsaved = false;
    try { await api.setSettings({ cardOptions: latest }); } catch { onSaveError(); }
  }
  saving = false;
}
window.addEventListener('pagehide', () => { if (unsaved) window.usagewell.setSettings({ cardOptions: latest }).catch(() => {}); });

export function mountCards(container, { getSnapshot, api, settings }) {
  if (![...document.styleSheets].some((s) => s.href?.endsWith('/views/cards.css'))) {
    document.head.append(h('link', { rel: 'stylesheet', href: new URL('./cards.css', import.meta.url).href }));
  }
  let options = restore(latest ?? settings?.cardOptions);
  let snapshot = getSnapshot(), svg = null, fileName = FILE_NAME, destroyed = false, actualSize = false;
  let page = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';

  onSaveError = () => { if (!destroyed) say('Your card options could not be saved for next time.', true); };
  function change(patch) {
    options = normalizeOptions({ ...options, ...patch });
    say('');
    persist(api, options);
    draw();
  }

  // ---- Left: preview, actions, what is public, how to use it ----
  const image = h('img', { class: 'cards-image', alt: '' });
  const waiting = h('p', { class: 'muted' }, 'Reading usage records. The preview appears when they are ready.');
  const stage = h('div', { class: 'cards-stage' }, image, waiting);
  const size = h('span');
  const sizeButton = h('button', { type: 'button', class: 'link', hidden: true, onclick: () => { actualSize = !actualSize; fit(); } });
  const status = h('p', { class: 'cards-status', role: 'status' });
  const saveButton = h('button', { type: 'button', class: 'btn btn-primary', onclick: save }, 'Save SVG');
  const copyButton = h('button', { type: 'button', class: 'btn', onclick: copy }, 'Copy Markdown');
  const publicList = h('ul', { class: 'cards-public' });
  const snippet = h('code', { class: 'cards-snippet' });

  /**
   * Shows the whole card, limited by both width and height, and says how that compares with the real size.
   * What it makes public joins the preview when both fit; otherwise it follows at the end of the column.
   * Where the height alone would make the card unreadable, the preview scrolls with the page instead.
   */
  function fit() {
    if (destroyed) return;
    const main = container.closest('main'), px = (node, ...names) => names.reduce((sum, name) => sum + parseFloat(getComputedStyle(node)[name]), 0);
    const view = getComputedStyle(main).overflowY === 'visible' ? window.innerHeight : main.clientHeight - 2 * px(main, 'paddingTop');
    const beside = getComputedStyle(builder).getPropertyValue('--cards-beside').trim() === '1';
    const [, width, height] = svg?.match(/^<svg [^>]*?width="(\d+)" height="(\d+)"/)?.map(Number) ?? [];
    let mode = beside ? 'sticky' : 'loose';
    const show = () => { side.dataset.mode = mode; toPublic.hidden = mode === 'together'; };
    show();
    if (!width) { size.textContent = ''; sizeButton.hidden = true; return; }
    stage.style.maxHeight = '';
    // Twice, because the size text can wrap and take height from the card.
    for (let pass = 0; pass < 2; pass++) {
      const across = (stage.clientWidth - px(stage, 'paddingLeft', 'paddingRight')) / width;
      const free = view - (result.offsetHeight - stage.offsetHeight) - px(stage, 'paddingTop', 'paddingBottom');
      const down = free / height, withList = (free - publicPanel.offsetHeight - px(side, 'rowGap')) / height;
      const whole = Math.min(1, across);
      let scale = whole;
      mode = 'loose';
      if (beside) {
        const joined = [1.5, 1.25, whole].find((x) => x <= across && x <= withList);
        scale = joined ?? [1.5, 1.25].find((x) => x <= across && x <= down) ?? Math.min(whole, down);
        mode = joined ? 'together' : 'sticky';
        if (scale < SMALLEST && down < across) { scale = whole; mode = 'loose'; }
      }
      const small = scale < 1, scrolls = small && actualSize;
      image.style.width = `${width * (scrolls ? 1 : scale)}px`;
      stage.style.maxHeight = scrolls && mode !== 'loose' ? `${stage.offsetHeight - stage.clientHeight + Math.max(free, height * scale) + px(stage, 'paddingTop', 'paddingBottom')}px` : '';
      stage.classList.toggle('cards-stage-scroll', scrolls);
      for (const [name, value] of [['tabindex', '0'], ['role', 'region'], ['aria-label', 'Card at actual size']]) scrolls ? stage.setAttribute(name, value) : stage.removeAttribute(name);
      size.textContent = `${width} × ${height} pixels, shown at ${Math.round((scrolls ? 1 : scale) * 100)}%`;
      if (!small && document.activeElement === sizeButton) saveButton.focus(); // Hiding it would drop the focus.
      sizeButton.hidden = !small;
      sizeButton.textContent = actualSize ? 'Show whole card' : 'Show actual size';
      show();
    }
  }

  function say(text, bad = false) {
    status.textContent = text;
    status.classList.toggle('danger', bad);
    fit(); // A long message takes height from the card.
  }
  const markdown = () => `![${(options.title || 'AI coding usage').replace(/[\\[\]]/g, '\\$&')}](./${encodeURIComponent(fileName).replace(/[()]/g, (c) => (c === '(' ? '%28' : '%29'))})`;

  async function save() {
    if (!svg) return;
    saveButton.disabled = true;
    try {
      const result = await api.saveFile({ kind: 'svg', suggestedName: fileName, content: svg });
      if (destroyed) return;
      if (result.saved) {
        fileName = result.fileName?.split(/[\\/]/).at(-1) || FILE_NAME;
        snippet.textContent = markdown();
        say(`Saved ${fileName}. Now add it to your profile.`);
      } else if (result.ok) say('Nothing was saved.');
      else say(errorText(result.error, 'The card could not be saved. Try another folder.'), true);
    } catch { say('The card could not be saved. Try another folder.', true); } finally { saveButton.disabled = !svg; saveButton.focus(); }
  }
  async function copy() {
    try {
      const result = await api.copyText(markdown());
      say(result.ok ? 'Markdown copied.' : 'Could not copy. Select the line at the end of this page.', !result.ok);
    } catch { say('Could not copy. Select the line at the end of this page.', true); }
  }
  const errorText = (error, fallback) => (typeof error === 'string' ? error : error?.message) || fallback;

  // ---- Right: options ----
  const group = (title, ...children) => h('fieldset', { class: 'cards-group' }, h('legend', null, title), children);
  const field = (label, control, hint) => {
    control.id = uid('cards');
    return h('div', { class: 'field' }, h('label', { for: control.id }, label), control, hint);
  };
  const check = (label, checked, onchange, extra) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked, onchange, ...extra }), h('span', null, label));

  const layout = segmented({ label: 'Layout', value: options.layout, options: Object.entries(LAYOUTS).map(([id, { name }]) => [id, name]), onchange: (v) => change({ layout: v }) });
  layout.classList.add('cards-layouts');
  const layoutHint = h('p', { class: 'fine' }, 'Breakdown is built around the model and tool breakdowns. Select one of them below.');
  const range = h('select', { onchange: () => change({ range: range.value }) }, Object.entries(RANGE_NAMES).map(([id, name]) => h('option', { value: id }, name)));
  range.value = options.range;
  const title = h('input', { type: 'text', maxlength: TITLE_MAX, value: options.title, spellcheck: 'false', oninput: () => change({ title: title.value }) });

  const themeName = uid('cards-theme');
  const themes = h('div', { class: 'cards-themes', role: 'radiogroup', 'aria-label': 'Theme' }, Object.entries(THEMES).map(([id, theme]) => {
    const swatch = (c) => h('span', { class: 'cards-swatch', vars: { '--cards-bg': c.background, '--cards-ink': c.text, '--cards-accent': c.accent } }, h('i'), h('i'), h('i'));
    return h('label', { class: 'cards-theme' },
      h('input', { type: 'radio', name: themeName, value: id, checked: id === options.theme, onchange: () => change({ theme: id }) }),
      h('span', { class: 'cards-swatches', 'aria-hidden': 'true' }, swatch(theme.colors), theme.darkColors && swatch(theme.darkColors)),
      h('span', { class: 'cards-theme-name' }, id === 'auto' ? 'Auto' : theme.name,
        svgNode('svg', { viewBox: '0 0 12 12', 'aria-hidden': 'true' }, svgNode('path', { d: 'M2 6.5 4.75 9.25 10 3.5' }))));
  }));

  const colorInputs = Object.fromEntries(COLOR_KEYS.map((key) => [key, h('input', { type: 'color', 'aria-label': `${COLOR_NAMES[key]} color`, oninput: (e) => change({ colors: { ...options.colors, [key]: e.target.value } }) })]));
  const colorValues = Object.fromEntries(COLOR_KEYS.map((key) => [key, h('span', { class: 'mono muted', 'aria-hidden': 'true' })]));
  const resetColors = h('button', { type: 'button', class: 'btn', onclick: () => { change({ colors: {} }); say('Colors reset to the theme.'); colorInputs.background.focus(); } }, 'Reset colors');
  const autoNote = h('p', { class: 'fine' }, 'Auto follows each visitor\'s light or dark setting. A color you set here is used in both.');
  const colorNote = h('p', { class: 'fine danger' }, 'These colors are hard to read together. Choose a stronger difference from the background.');

  // Selected statistics come first, in card order. The rest follow in their usual order.
  const statList = h('ul', { class: 'cards-stats' });
  const statHint = h('p', { class: 'fine' }, 'The first number is shown largest. Charts come after numbers.');
  const live = h('p', { class: 'sr-only', 'aria-live': 'polite' });
  const arrow = (up) => svgNode('svg', { viewBox: '0 0 12 12', 'aria-hidden': 'true' }, svgNode('path', { d: up ? 'M2.5 7.5 6 4l3.5 3.5' : 'M2.5 4.5 6 8l3.5-3.5' }));
  function drawStats(focus) {
    const chosen = options.stats;
    statList.replaceChildren(...[...chosen, ...Object.keys(STATS).filter((id) => !chosen.includes(id))].map((id) => {
      const at = chosen.indexOf(id), last = at === 0 && chosen.length === 1, name = STATS[id].name;
      const move = (by, verb) => h('button', {
        type: 'button', class: 'cards-move', 'data-focus': `${id}:${verb}`, 'aria-label': `Move ${name} ${verb}`, title: `Move ${verb}`, disabled: by < 0 ? at === 0 : at === chosen.length - 1,
        onclick: () => {
          const next = [...chosen];
          [next[at], next[at + by]] = [next[at + by], next[at]];
          change({ stats: next });
          drawStats([`${id}:${verb}`, `${id}:${by < 0 ? 'down' : 'up'}`]);
          live.textContent = `${name} is now ${at + by + 1} of ${next.length}.`;
        },
      }, arrow(by < 0));
      const hintId = HINTS[id] && uid('cards-hint');
      return h('li', { class: at < 0 ? 'cards-off' : null },
        check(name, at >= 0, (e) => { change({ stats: e.target.checked ? [...chosen, id] : chosen.filter((s) => s !== id) }); drawStats([`${id}:toggle`]); },
          { 'data-focus': `${id}:toggle`, disabled: last, title: last ? 'A card needs at least one statistic' : null, 'aria-describedby': hintId }),
        at >= 0 && chosen.length > 1 && h('span', { class: 'cards-moves' }, move(-1, 'up'), move(1, 'down')),
        HINTS[id] && h('p', { class: 'fine', id: hintId }, HINTS[id]));
    }));
    for (const key of focus ?? []) {
      const target = statList.querySelector(`[data-focus="${key}"]`);
      if (target && !target.disabled) { target.focus(); break; }
    }
  }

  const toolList = h('div', { class: 'cards-tools' });
  function drawTools(focus) {
    const tools = (snapshot?.sources ?? []).filter((s) => s.status === 'active' || options.sources.includes(s.id)).map((s) => ({ ...s, on: !options.sources.length || options.sources.includes(s.id) }));
    const on = tools.filter((s) => s.on).map((s) => s.id);
    toolList.replaceChildren(...tools.map((s) => check(s.name, s.on, (e) => {
      const next = e.target.checked ? [...on, s.id] : on.filter((id) => id !== s.id);
      change({ sources: next.length === tools.length ? [] : next }); // An empty list means every tool.
      drawTools(s.id);
    }, { 'data-tool': s.id, disabled: s.on && on.length === 1, title: s.on && on.length === 1 ? 'A card needs at least one tool' : null })));
    if (focus) [...toolList.querySelectorAll('input')].find((i) => i.dataset.tool === focus)?.focus();
  }

  const publicTitle = uid('cards-public');
  const publicPanel = h('section', { class: 'cards-privacy panel', 'aria-labelledby': publicTitle, tabIndex: -1 }, h('h2', { id: publicTitle }, 'This card makes public'), publicList,
    h('p', { class: 'fine' }, 'Nothing else is in the file. It holds no project names, file paths, prompts, or conversations.'));
  const toPublic = h('button', { type: 'button', class: 'link', onclick: () => { publicPanel.focus({ preventScroll: true }); publicPanel.scrollIntoView({ block: 'nearest' }); } }, 'See what it makes public');
  const result = h('div', { class: 'cards-result panel' },
    h('div', { class: 'cards-head' }, h('h2', null, 'Preview'),
      segmented({ label: 'Preview on a light or dark page', value: page, options: [['light', 'Light page'], ['dark', 'Dark page']], onchange: (v) => { page = v; draw(); } }),
      h('div', { class: 'cards-actions' }, saveButton, copyButton)),
    stage,
    h('div', { class: 'cards-note' }, status, h('p', { class: 'cards-size fine' }, size, ' ', sizeButton), toPublic));
  const side = h('div', { class: 'cards-side' }, h('div', { class: 'cards-track' }, result), publicPanel); // The track is as far as the sticky preview can go.
  // Two panels, so a wide window can show them side by side.
  const optionPanels = h('div', { class: 'cards-options', role: 'group', 'aria-label': 'Card options' },
    h('div', { class: 'panel' },
      group('Layout', layout, layoutHint),
      group('Content', field('Title', title), field('Period', range)),
      group('Statistics', statHint, statList, live)),
    h('div', { class: 'panel' },
      group('Tools counted', toolList),
      group('Theme', themes),
      group('Colors', h('ul', { class: 'cards-colors' }, COLOR_KEYS.map((key) => h('li', null, h('label', null, h('span', null, COLOR_NAMES[key]), colorValues[key], colorInputs[key])))), autoNote, colorNote, h('div', null, resetColors)),
      group('Details', h('div', { class: 'cards-details' },
        check('Border', !options.hideBorder, (e) => change({ hideBorder: !e.target.checked })),
        check('Dates', options.showDate, (e) => change({ showDate: e.target.checked })),
        check(`${BRAND.name} name`, options.showBranding, (e) => change({ showBranding: e.target.checked }))))));
  const builder = h('div', { class: 'cards-builder' }, side, optionPanels);
  // The steps are outside the builder, so the sticky preview stops before them.
  const root = h('div', { class: 'cards-page' },
    builder,
    h('section', { class: 'panel' }, h('h2', null, 'Add it to your GitHub profile'),
      h('ol', { class: 'cards-steps' },
        h('li', null, 'On GitHub, open the repository named exactly like your username. If you do not have one, create it as a public repository with a README.'),
        h('li', null, 'Save the card here, then upload the SVG file next to README.md.'),
        h('li', null, 'Edit README.md, paste this line where the card should appear, and commit.', snippet)),
      h('p', { class: 'fine' }, 'The card is a snapshot and does not update itself. To refresh it, save it again and replace the file. GitHub can take a few minutes to show the new version.')));

  function drawColors() {
    const theme = THEMES[options.theme], modes = [theme.colors, theme.darkColors].filter(Boolean).map((c) => ({ ...c, ...options.colors }));
    for (const key of COLOR_KEYS) if (colorInputs[key].value !== modes[0][key]) colorInputs[key].value = modes[0][key];
    // Auto has two values for a color until one is set here.
    for (const key of COLOR_KEYS) colorValues[key].textContent = modes.every((c) => c[key] === modes[0][key]) ? modes[0][key] : 'Auto';
    const custom = Object.keys(options.colors).length > 0;
    resetColors.disabled = !custom;
    autoNote.hidden = !theme.darkColors;
    colorNote.hidden = !custom || !modes.some((c) => contrast(c.text, c.background) < 4.5 || contrast(c.muted, c.background) < 4.5 || contrast(c.accent, c.background) < 3);
  }

  function draw() {
    if (destroyed) return;
    drawColors();
    layoutHint.hidden = options.layout !== 'breakdown' || options.stats.some((id) => id === 'models' || id === 'tools');
    stage.classList.toggle('cards-stage-dark', page === 'dark');
    snippet.textContent = markdown();
    svg = null;
    let lines = [];
    if (snapshot) {
      try {
        const data = buildCardData(snapshot, options);
        svg = renderCard(data, options);
        lines = describeCard(data, options);
      } catch (error) {
        console.error(error);
        say('This card could not be drawn. Change an option, or reset the colors, and try again.', true);
      }
    }
    image.hidden = !svg;
    waiting.hidden = Boolean(snapshot);
    if (svg) {
      image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
      image.alt = `Card preview. ${lines.join('. ')}`;
    } else image.removeAttribute('src');
    publicList.replaceChildren(...(lines.length ? lines : ['Nothing yet.']).map((line) => {
      const at = line.indexOf(': ') + 1;
      return h('li', null, at > 0 && h('span', { class: 'muted' }, line.slice(0, at)), line.slice(at));
    }));
    saveButton.disabled = !svg;
    fit();
  }

  function update(next) {
    snapshot = next ?? null;
    // A saved tool that this version no longer knows would make the card fail.
    if (snapshot && options.sources.length) {
      const known = new Set(snapshot.sources.map((s) => s.id));
      if (options.sources.some((id) => !known.has(id))) options = { ...options, sources: options.sources.filter((id) => known.has(id)) };
    }
    drawTools(toolList.contains(document.activeElement) ? document.activeElement.dataset.tool : null);
    draw();
  }

  container.append(root);
  window.addEventListener('resize', fit);
  drawStats();
  update(snapshot);
  return {
    update,
    destroy() {
      destroyed = true;
      window.removeEventListener('resize', fit);
      root.remove();
    },
  };
}
