import { totals } from '../../../core/aggregate.js';
import { SOURCES, sourceName } from '../../../core/catalog.js';
import { code, h, table } from '../dom.js';
import { formatDate, projects } from '../model.js';
import { barColumn, costColumn, shareColumn, stickyHead, tokenColumns, totalColumn } from '../shared.js';

const SORTS = { key: (r) => r.key.toLowerCase(), last: (r) => r.last, days: (r) => r.days, total: (r) => r.total, cost: (r) => r.cost ?? -1 };

const names = (ids) => new Intl.ListFormat('en-US').format(ids.map(sourceName));

export function projectsView({ snapshot, selection, ui, showTool }) {
  const supported = snapshot.sources.filter((x) => x.projects).map((x) => x.id);
  const without = selection.shown.filter((id) => !supported.includes(id) && !SOURCES[id]?.projects);
  const hiddenSupported = supported.filter((id) => selection.tools.includes(id) && !selection.shown.includes(id));
  const unavailable = without.length > 0 && h('p', { class: 'notice' },
    `Project statistics are unavailable for ${names(without)}. The engine does not report projects for ${without.length === 1 ? 'it' : 'them'}, so that usage is not listed here.`);

  if (!selection.projectRows.length) {
    return [hiddenSupported.length
      ? h('div', { class: 'state' }, h('h2', null, `${names(hiddenSupported)} is filtered out`), h('p', null, 'It is the only tool in this data with project statistics.'),
        h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn btn-primary', onclick: () => showTool(hiddenSupported[0]) }, `Include ${sourceName(hiddenSupported[0])}`)))
      : h('div', { class: 'state' }, h('h2', null, supported.length ? 'No project usage in this range' : 'Project statistics are unavailable'),
        h('p', null, supported.length ? 'Claude Code is the only tool with project statistics, and it has no usage here. Try a longer range.' : 'The engine could not report Claude Code projects. Data sources has the details.')),
    unavailable];
  }

  const list = projects(selection.projectRows);
  const host = h('div');
  const draw = (focus) => {
    const { key, desc } = ui.projectSort, by = SORTS[key];
    const rows = [...list].sort((a, b) => (by(a) < by(b) ? -1 : by(a) > by(b) ? 1 : 0) * (desc ? -1 : 1) || a.key.localeCompare(b.key));
    host.replaceChildren(stickyHead(table({
      label: 'Projects', className: 'wide', rows, foot: totals(selection.projectRows), sort: ui.projectSort,
      onsort: (k) => { ui.projectSort = { key: k, desc: k === key ? !desc : k !== 'key' }; draw(k); },
      columns: [
        { key: 'key', label: 'Project folder', sort: true, cell: (r) => code(r.key), foot: () => `Total, ${names(supported)}` },
        barColumn(), shareColumn, { ...totalColumn, sort: true }, { ...costColumn, sort: true },
        { key: 'last', label: 'Last used', num: true, sort: true, cell: (r) => formatDate(r.last), foot: () => '' },
        { key: 'days', label: 'Days used', num: true, sort: true, cell: (r) => String(r.days), foot: () => '' },
        ...tokenColumns.filter((c) => c.key !== 'other' || list.some((r) => r.other > 0)),
      ],
    })));
    if (focus) host.querySelector(`[data-key="${focus}"]`).focus();
  };
  draw();
  return [unavailable, h('section', { class: 'panel' }, h('h2', null, 'Usage by project'), host,
    h('p', { class: 'fine' }, 'Names are the folder names Claude Code stores, where slashes, spaces, and dots all become dashes. Your home folder prefix is removed. The original path cannot be recovered from them.'))];
}
