import { BRAND } from '../../core/brand.js';
import { sourceName } from '../../core/catalog.js';
import { buildCsv, buildExport } from '../../core/export.js';
import { h, segmented, uid } from './dom.js';
import { PERIOD_LABELS, RANGE_LABELS } from './model.js';

const names = (ids) => new Intl.ListFormat('en-US').format(ids.map(sourceName));

/** The export button and its popover. getContext() returns { snapshot, selection, range, period } or null. */
export function exportControl({ api, getContext, onresult }) {
  const id = uid('export');
  const choice = { kind: 'csv', projects: false };
  const button = h('button', { type: 'button', class: 'btn', popovertarget: id, 'aria-haspopup': 'dialog' }, 'Export');
  const panel = h('div', { id, class: 'popover export-panel', popover: 'auto', role: 'dialog', 'aria-label': 'Export usage' });

  function draw() {
    const context = getContext();
    if (!context) return;
    const { snapshot, selection, range, period } = context;
    const hasProjects = selection.projectRows.length > 0;
    const supported = snapshot.sources.filter((x) => x.projects).map((x) => x.id);
    const leftOut = [...new Set(selection.rows.map((r) => r.source))].filter((id) => !supported.includes(id));
    const projects = choice.projects && hasProjects;
    const rows = selection.rows.length;
    const save = h('button', { type: 'button', class: 'btn btn-primary', disabled: !rows, onclick: () => run(save) }, `Save ${choice.kind.toUpperCase()}`);
    const message = h('p', { class: 'fine danger', role: 'alert' });
    save.message = message;
    const top = panel.querySelector('.export-body')?.scrollTop ?? 0;
    panel.replaceChildren(h('div', { class: 'export-body' },
      h('div', null, h('h2', null, 'Export usage'),
        h('p', { class: 'muted' }, `${RANGE_LABELS[range]}, ${selection.shown.length === selection.tools.length ? 'all tools' : selection.shown.map(sourceName).join(', ') || 'no tools'}. Uses the filters on this page.`)),
      h('div', { class: 'field' }, h('span', null, 'Format'), segmented({ label: 'Format', options: [['csv', 'CSV'], ['json', 'JSON']], value: choice.kind, onchange: (v) => { choice.kind = v; draw(); panel.querySelector(`input[value=${v}]`).focus(); } }),
        h('p', { class: 'fine' }, choice.kind === 'csv' ? 'One line per day, tool, and model.' : `Totals, ${PERIOD_LABELS[period].toLowerCase()} history, tools, providers, and models. Change the history grouping in History.`)),
      h('div', { class: 'export-projects' }, h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: projects, disabled: !hasProjects, onchange: (e) => { choice.projects = e.target.checked; draw(); panel.querySelector('[type=checkbox]').focus(); } }), h('span', null, 'Include project names')),
        h('p', { class: 'fine' }, !hasProjects ? 'There is no project data in this selection.'
          : 'Folder names can reveal clients or private work. Leave this off if you plan to share the file.')),
      projects && choice.kind === 'csv' && leftOut.length > 0 && h('p', { class: 'notice' }, `This CSV will contain only ${names(supported)} usage. Left out, because they have no project data: ${names(leftOut)}.`)),
    message, h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn', onclick: () => panel.hidePopover() }, 'Cancel'), save));
    panel.firstChild.scrollTop = top;
  }

  async function run(save) {
    const { snapshot, selection, range, period } = getContext();
    const options = { filter: selection.filter, period, includeProjects: choice.projects && selection.projectRows.length > 0 };
    save.disabled = true;
    let result;
    try {
      const content = choice.kind === 'csv' ? buildCsv(snapshot, options) : `${JSON.stringify(buildExport(snapshot, options), null, 2)}\n`;
      result = await api.saveFile({ kind: choice.kind, suggestedName: `${BRAND.cli}-${range}-${snapshot.today}.${choice.kind}`, content });
    } catch { result = { ok: false, error: 'The export could not be created.' }; }
    save.disabled = false;
    if (panel.matches(':popover-open')) save.focus(); // Disabling it dropped the focus.
    if (!result.ok) save.message.textContent = result.error;
    else if (result.saved) {
      panel.hidePopover();
      button.focus();
      onresult(`Saved ${result.fileName}`);
    }
  }

  panel.addEventListener('beforetoggle', (e) => { if (e.newState === 'open') draw(); });
  panel.addEventListener('toggle', (e) => { if (e.newState === 'open') panel.querySelector('input:checked')?.focus(); });
  // Tab can leave the panel, which would then cover the focused control. A press on the button closes the panel by itself.
  panel.addEventListener('focusout', (e) => { if (e.relatedTarget && !panel.contains(e.relatedTarget) && !button.matches(':active')) panel.hidePopover(); });
  return [button, panel];
}
