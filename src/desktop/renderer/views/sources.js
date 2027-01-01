import { sourceName } from '../../../core/catalog.js';
import { h, s, table } from '../dom.js';
import { formatDate } from '../model.js';

const STATUS = {
  active: ['Records found', 'M3 8.5 6.5 12 13 4.5'],
  'no-data': ['No records found', 'M4 8h8'],
  error: ['Could not be read', 'M4.5 4.5l7 7M11.5 4.5l-7 7'],
};
const status = (id) => h('span', { class: `status status-${id}` }, s('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' }, s('path', { d: STATUS[id][1] })), STATUS[id][0]);

export function sourcesView({ snapshot, info }) {
  const facts = new Map();
  for (const r of snapshot.rows) {
    const f = facts.get(r.source) ?? { days: new Set(), last: '' };
    f.days.add(r.date);
    if (r.date > f.last) f.last = r.date;
    facts.set(r.source, f);
  }
  const listed = snapshot.sources.filter((x) => x.primary || x.status !== 'no-data');
  const absent = snapshot.sources.filter((x) => !listed.includes(x));
  const updated = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'medium' }).format(new Date(snapshot.generatedAt));
  return [h('div', { class: 'source-layout' },
    h('div', { class: 'source-tools' }, h('section', { class: 'panel' }, h('h2', null, 'Tools'), table({
      label: 'Tools', rows: listed, className: 'sources',
      columns: [
        { key: 'name', label: 'Tool', cell: (x) => sourceName(x.id) },
        { key: 'status', label: 'Status', cell: (x) => [status(x.status), x.message && h('span', { class: 'fine block' }, x.message)] },
        { key: 'last', label: 'Last used', num: true, cell: (x) => (facts.has(x.id) ? formatDate(facts.get(x.id).last) : '') },
        { key: 'days', label: 'Days used', num: true, cell: (x) => (facts.has(x.id) ? String(facts.get(x.id).days.size) : '') },
        { key: 'projects', label: 'Projects', cell: (x) => (x.status !== 'active' ? '' : x.projects ? 'Available' : 'Unavailable') },
      ],
    }),
    absent.length > 0 && h('p', { class: 'fine' }, `Also checked, no records found: ${absent.map((x) => x.name).join(', ')}.`)),
    snapshot.warnings.length > 0 && h('section', { class: 'panel' }, h('h2', null, 'Warnings from the last read'), h('ul', { class: 'warnings' }, snapshot.warnings.map((w) => h('li', null, w))))),
    h('section', { class: 'panel' }, h('h2', null, 'How the data is read'),
      h('dl', { class: 'facts' }, [
        ['Last read', updated], ['Time zone for days', snapshot.timezone], ['Engine', snapshot.engines.map((e) => `${e.name} ${e.version}`).join(', ')],
        ['Data folder', snapshot.customHome ? 'Custom, set by USAGEWELL_DATA_HOME' : 'Default folders for this user account'], ['App version', `${info.name} ${info.version}`],
      ].map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, v)))),
      h('div', { class: 'prose' },
        h('p', null, 'Records are read from this computer and not changed. The app makes no network requests and sends nothing anywhere. Prompts and code are not shown or exported.'),
        h('p', null, 'Some tools delete old records. Usage they have already removed cannot be counted. Gemini CLI does not record cache writes, so they are unavailable for it.'),
        h('p', null, 'Cost estimates use the price list built into the engine. They can be out of date for recent models.')))),
  ];
}
