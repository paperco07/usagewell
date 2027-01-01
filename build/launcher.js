// Text of the command-line launcher. Setup copies it to a folder on PATH, and only replaces or removes a file
// whose first line starts with the same mark (see installer.nsh).
export const launcherText = ({ name, id }) => [
  `@rem ${id} command-line launcher for ${name}`,
  '@echo off',
  'setlocal',
  `set "APP=%LOCALAPPDATA%\\Programs\\${id}"`,
  `if not exist "%APP%\\${name}.exe" (`,
  `  echo ${name} is not installed for this user. 1>&2`,
  '  exit /b 1',
  ')',
  'set ELECTRON_RUN_AS_NODE=1',
  `"%APP%\\${name}.exe" "%APP%\\resources\\app.asar\\src\\cli\\main.js" %*`,
  'exit /b %ERRORLEVEL%',
  '',
].join('\r\n');
