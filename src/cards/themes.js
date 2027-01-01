// Built-in themes. text and muted meet 4.5:1 on the background, accent meets 3:1 (it only colors marks).
const c = (background, text, muted, accent, border) => Object.freeze({ background, text, muted, accent, border });
const light = c('#ffffff', '#16191d', '#59626d', '#0a7a5a', '#d5dbe1');
const dark = c('#0e1217', '#eef2f6', '#98a4b1', '#4fcf9f', '#2b343f');
const theme = (name, colors, darkColors) => Object.freeze(darkColors ? { name, colors, darkColors } : { name, colors });

export const THEMES = Object.freeze({
  auto: theme('Auto (light and dark)', light, dark),
  light: theme('Light', light),
  dark: theme('Dark', dark),
  ink: theme('Ink', c('#ffffff', '#0a0a0a', '#565656', '#0a0a0a', '#0a0a0a')),
  graphite: theme('Graphite', c('#1f2022', '#f5f5f4', '#aaabad', '#f5f5f4', '#3c3e42')),
  glacier: theme('Glacier', c('#dfecf4', '#0c2434', '#435c6c', '#0b5cad', '#b5cddc')),
  broadsheet: theme('Broadsheet', c('#fbe3d6', '#2c1710', '#734d3e', '#a92a16', '#e6bfac')),
  lemon: theme('Lemon', c('#f7e14c', '#1c1900', '#57500c', '#a3201a', '#d3bd25')),
  signal: theme('Signal', c('#ff6a2b', '#210a00', '#4a1900', '#210a00', '#d94c10')),
  blueprint: theme('Blueprint', c('#12398f', '#f4f7ff', '#b8caf6', '#ffd64a', '#3a60b8')),
  fern: theme('Fern', c('#0e3024', '#eef8ef', '#a2c6b2', '#f4b63f', '#27503f')),
  plum: theme('Plum', c('#2c1236', '#faf0fd', '#caaad5', '#ff86ad', '#4e2a5b')),
});
