// Reads the finished setup program without running it: which files, shortcuts, and registry entries its
// instructions can create or delete. Works on the compiled NSIS program itself, not on our build script.
import { inflateRawSync } from 'node:zlib';
import { readFileSync } from 'node:fs';

const VARIABLES = ['$0', '$1', '$2', '$3', '$4', '$5', '$6', '$7', '$8', '$9', '$R0', '$R1', '$R2', '$R3', '$R4', '$R5', '$R6', '$R7', '$R8', '$R9',
  '$CMDLINE', '$INSTDIR', '$OUTDIR', '$EXEDIR', '$LANGUAGE', '$TEMP', '$PLUGINSDIR', '$EXEPATH', '$EXEFILE', '$HWNDPARENT', '$_CLICK', '$_OUTDIR'];
const FOLDERS = { 0x02: '$SMPROGRAMS', 0x07: '$SMSTARTUP', 0x0b: '$STARTMENU', 0x10: '$DESKTOP', 0x1a: '$APPDATA', 0x1c: '$LOCALAPPDATA', 0x25: '$SYSDIR', 0x24: '$WINDIR' };
const ROOTS = { 0: 'HKCU', [-2147483647]: 'HKCU', [-2147483646]: 'HKLM', [-2147483648]: 'HKCR' }; // 0 is the current user in a per-user setup.

/** In the order of the file. @returns {{ kind: string, target: string, value?: string }[]} */
export function readInstaller(path) {
  const file = readFileSync(path);
  const at = file.indexOf(Buffer.concat([Buffer.from([0xef, 0xbe, 0xad, 0xde]), Buffer.from('NullsoftInst')]));
  if (at < 0) throw new Error('This is not an NSIS setup program');
  const size = file.readUInt32LE(at + 24) & 0x7fffffff, header = inflateRawSync(file.subarray(at + 28, at + 28 + size));
  const block = (i) => [header.readUInt32LE(4 + i * 8), header.readUInt32LE(8 + i * 8)];
  const [entries, count] = block(2), [strings] = block(3);
  const string = (offset) => {
    if (offset < 0) return '(message)';
    let out = '';
    for (let p = strings + offset * 2; ;) {
      const c = header.readUInt16LE(p); p += 2;
      if (c === 0) return out;
      if (c > 4) { out += String.fromCharCode(c); continue; }
      const v = header.readUInt16LE(p), low = v & 0x7f, high = (v >> 8) & 0x7f; p += 2;
      out += c === 3 ? VARIABLES[low | (high << 7)] ?? `$var${low | (high << 7)}` : c === 2 ? FOLDERS[v & 0xff] ?? `$folder${v & 0xff}` : c === 1 ? '(message)' : String.fromCharCode(v);
    }
  };
  const out = [];
  for (let i = 0; i < count; i++) {
    const [code, ...p] = Array.from({ length: 7 }, (_, k) => header.readInt32LE(entries + i * 28 + k * 4));
    const add = (kind, target, value) => out.push({ kind, target, value });
    const variable = (n) => VARIABLES[n] ?? `$var${n}`;
    if (code === 11) add('create folder', string(p[0]));
    else if (code === 16) add('move', string(p[1]), string(p[0]));
    else if (code === 20) add('extract', string(p[1]));
    else if (code === 21) add('delete file', string(p[0]));
    else if (code === 23) add(p[1] & 2 ? 'delete folder with contents' : 'delete folder if empty', string(p[0]));
    else if (code === 25) add('set', variable(p[0]), p[2] || p[3] ? undefined : string(p[1])); // A shortened text is not followed.
    else if (code === 52) add('set', variable(p[0]), `<${ROOTS[p[1]] ?? p[1]}\\${string(p[2])}>`);
    else if (code === 31 && p[1] === 1) add('set', variable(p[0])); // Taken from the stack: unknown.
    else if (code === 41) add('start program', string(p[0]));
    else if (code === 45) add('create shortcut', string(p[0]));
    else if (code === 46) add('copy', string(p[1]), string(p[0]));
    else if (code === 50) add('delete registry entry', `${ROOTS[p[1]] ?? p[1]}\\${string(p[2])}`);
    else if (code === 51) add('write registry entry', `${ROOTS[p[0]] ?? p[0]}\\${string(p[1])}`, string(p[2]));
    else if (code === 31 && p[1] === 0 && /powershell|taskkill|tasklist|stop-process|cmd\.exe|where\.exe/i.test(string(p[0]))) add('command', string(p[0]));
  }
  return out;
}

/**
 * Compares the instructions of one program with the places that are ours. Returns lines [ok, text, detail].
 * A name kept in a variable is replaced by its last value before the instruction, in the order of the file.
 */
export function reviewInstaller(all, name, brand, keys) {
  const resolve = (text, before, depth = 0) => text.replace(/\$(?:var\d+|R?\d)/g, (variable) => {
    const at = all.findLastIndex((x, i) => i < before && x.kind === 'set' && x.target === variable), value = all[at]?.value;
    return value === undefined || depth > 5 ? variable : value.startsWith('<') ? (keys.includes(value.slice(1, -1)) ? '<our entry>' : '<other entry>') : resolve(value, at, depth + 1);
  });
  const id = brand.id.toLowerCase(), menu = `$smprograms\\${brand.menuFolder}`.toLowerCase(), bin = '$localappdata\\microsoft\\windowsapps';
  const own = (path) => {
    const p = path.toLowerCase(), parts = p.split(/[\\/]/);
    if (parts.includes('..')) return false;
    return /^\$(instdir|pluginsdir)(\\|\$|$)/.test(p) || p === menu || p.startsWith(`${menu}\\`) || p === `${bin}\\${brand.cli}.cmd`
      || (/^\$(appdata|localappdata)$/.test(parts[0]) && (parts[1] === id || parts[1] === `${id}-updater`));
  };
  const steps = all.map((x, i) => ({ ...x, i, place: resolve(x.target, i) })), of = (...kinds) => steps.filter((x) => kinds.some((k) => x.kind.startsWith(k)));
  const show = (list) => [...new Set(list.map((x) => `${x.kind} ${x.target}${x.place === x.target ? '' : ` = ${x.place}`}`))].join(', ');
  const lines = [], rule = (list, ok, text) => { const bad = list.filter((x) => !ok(x)); lines.push([list.length > 0 && !bad.length, `${list.length} ${text}`, show(bad) || 'none found']); };

  rule(of('write registry', 'delete registry'), (x) => keys.includes(x.target), 'registry changes, all in our two entries');
  // NSIS makes its own temporary folder from a name in $0.
  const temporary = (x) => x.target === '$0' && all.slice(x.i, x.i + 4).some((y) => y.kind === 'set' && y.target === '$PLUGINSDIR' && y.value === '$0');
  const oldMenu = (path) => /^\$SMPROGRAMS\\<our entry>(\\[^\\$<]+\.lnk)?$/.test(path);
  rule(of('delete f'), (x) => own(x.place) || temporary(x) || (x.kind === 'delete folder if empty' && oldMenu(x.place)), 'deletions, all in our own places');
  if (name === 'removal') rule(of('delete file').filter((x) => /^\$var/.test(x.target)), (x) => x.place.toLowerCase() === `${menu}\\${brand.name}.lnk`.toLowerCase(), 'shortcut deleted, and it is ours');
  // A file name alone, and $OUTDIR, mean the folder chosen last. Setup chooses only $INSTDIR and its temporary folder.
  const written = of('copy', 'move', 'create shortcut', 'extract');
  rule(written, (x) => own(x.place) || (x.kind === 'extract' && !/[\\/$:]/.test(x.place)) || (x.kind === 'copy' && x.target === '$OUTDIR' && x.value === '$PLUGINSDIR\\7z-out\\*'), 'files, copies, and shortcuts written, all in our own places');
  if (of('move').length) rule(of('move').map((x) => ({ ...x, kind: 'move from', target: x.value, place: own(x.value) ? x.value : resolve(x.value, x.i) })), (x) => own(x.place) || oldMenu(x.place), 'files moved, all from our own places');
  const folders = of('create folder'), later = folders.filter((x) => /^\$R?\d$/.test(x.place) && !temporary(x));
  rule(folders.filter((x) => !later.includes(x)), (x) => own(x.place) || temporary(x) || x.target === '$TEMP' || x.place.toLowerCase() === bin, 'folders created or chosen, all ours, the temporary one, or the one for commands');
  const stops = of('command').filter((x) => /stop-process|taskkill/i.test(x.target)), byName = stops.filter((x) => /taskkill/i.test(x.target));
  rule(stops.filter((x) => !byName.includes(x)), (x) => /StartsWith\('\$INSTDIR'/.test(x.target), 'commands that close programs, all by our own folder');
  return { lines, own, byName: byName.length, later: show(later), list: [...new Set(of('write registry', 'delete').map((x) => `${x.kind}: ${x.target}${x.place === x.target ? '' : ` = ${x.place}`}`))] };
}
