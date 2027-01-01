// Small DOM helpers. Strings always become text nodes.
const SVG = 'http://www.w3.org/2000/svg';

function build(node, props, children) {
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k === 'class') node.setAttribute('class', v);
    else if (k === 'vars') for (const [name, value] of Object.entries(v)) node.style.setProperty(name, value);
    else if (k in node && ['checked', 'value', 'disabled', 'hidden', 'tabIndex'].includes(k)) node[k] = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}
export const h = (tag, props, ...children) => build(document.createElement(tag), props, children);
export const s = (tag, props, ...children) => build(document.createElementNS(SVG, tag), props, children);

let ids = 0;
export const uid = (prefix) => `${prefix}-${++ids}`;

/** A model or folder name. Long ones may wrap anywhere. */
export const code = (text) => h('span', { class: `mono${text.length > 30 ? ' long' : ''}` }, text);

/** A radio group. options: [[value, label]] */
export function segmented({ label, options, value, onchange }) {
  const name = uid('choice');
  return h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': label },
    options.map(([v, text]) => h('label', null,
      h('input', { type: 'radio', name, value: v, checked: v === value, onchange: () => onchange(v) }), h('span', null, text))));
}

/**
 * columns: [{ key, label, num, head, cell(row), sort(row) }]
 * With sort + onsort the header becomes a button.
 */
export function table({ label, columns, rows, foot, sort, onsort, className = '' }) {
  const cell = (c, content, tag = 'td') => h(tag, { class: [c.num && 'num', c.className].filter(Boolean).join(' ') || null, scope: tag === 'th' ? 'row' : null }, content);
  return h('div', { class: `table-wrap ${className}`, role: 'region', 'aria-label': label, tabIndex: 0 },
    h('table', null,
      h('thead', null, h('tr', null, columns.map((c) => h('th', {
        scope: 'col', class: c.num ? 'num' : null, 'aria-sort': sort?.key === c.key ? (sort.desc ? 'descending' : 'ascending') : null,
      }, onsort && c.sort ? h('button', { type: 'button', class: 'sort', 'data-key': c.key, onclick: () => onsort(c.key) }, c.label,
        s('svg', { class: `sort-mark${sort?.key === c.key ? ' on' : ''}${sort?.desc ? '' : ' up'}`, viewBox: '0 0 8 8', 'aria-hidden': 'true' }, s('path', { d: 'M1 2.5 4 5.5 7 2.5' }))) : c.label)))),
      h('tbody', null, rows.map((r) => h('tr', null, columns.map((c, i) => cell(c, c.cell(r), i === 0 ? 'th' : 'td'))))),
      foot && h('tfoot', null, h('tr', null, columns.map((c, i) => cell(c, c.foot ? c.foot(foot) : c.cell(foot), i === 0 ? 'th' : 'td'))))));
}
