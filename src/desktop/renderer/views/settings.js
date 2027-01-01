import { h, segmented } from '../dom.js';

const THEMES = [['system', 'Auto'], ['light', 'Light'], ['dark', 'Dark']];
const SIZES = [['standard', 'Standard'], ['large', 'Large'], ['larger', 'Larger']];

const setting = (name, text, className, control) => h('div', { class: `setting ${className}` },
  h('div', null, h('h3', null, name), h('p', { class: 'fine' }, text)), control);

/** Appearance choices. They apply at once and are kept on this computer. */
export function settingsView({ settings, save }) {
  return [h('section', { class: 'panel settings' }, h('h2', null, 'Appearance'),
    setting('Theme', 'Auto follows the Windows setting.', 'theme',
      segmented({ label: 'Theme', value: settings.theme, options: THEMES, onchange: (theme) => save({ theme }) })),
    setting('Text size', 'Changes text, controls, and charts together. You can also zoom with Ctrl\u00a0and\u00a0+\u00a0or\u00a0-.', 'text-size',
      segmented({ label: 'Text size', value: settings.textSize, options: SIZES, onchange: (textSize) => save({ textSize }) })))];
}
