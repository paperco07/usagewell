// Installer settings. Names come from src/core/brand.js.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { launcherText } from './build/launcher.js';
import { BRAND } from './src/core/brand.js';

export default {
  appId: BRAND.id,
  productName: BRAND.name,
  copyright: 'MIT License',
  directories: { output: 'dist', buildResources: 'build' },
  files: ['src/**', 'package.json', 'LICENSE', 'THIRD_PARTY_NOTICES.md', '!node_modules/ccusage/config-schema.json'],
  asarUnpack: ['node_modules/@ccusage/**'],
  extraResources: ['LICENSE', 'THIRD_PARTY_NOTICES.md'].map((name) => ({ from: name, to: name })),
  afterPack: ({ appOutDir }) => writeFile(join(appOutDir, 'resources', `${BRAND.cli}.cmd`), launcherText(BRAND)),
  npmRebuild: false,
  publish: null,
  electronLanguages: ['en-US'],
  electronFuses: {
    runAsNode: true, // the installed CLI runs on the bundled runtime
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
  },
  win: {
    icon: 'build/icon.png',
    target: [{ target: 'nsis', arch: ['x64'] }, { target: 'zip', arch: ['x64'] }],
  },
  nsis: {
    packElevateHelper: false,
    oneClick: true,
    perMachine: false,
    deleteAppDataOnUninstall: true,
    // Setup overwrites and deletes shortcuts by file name. A Start menu folder of our own keeps it away from
    // another product's shortcut. The desktop has no such folder, so none is created there.
    menuCategory: BRAND.menuFolder,
    createDesktopShortcut: false,
    artifactName: '${productName}-Setup-${version}.${ext}',
    include: 'build/installer.nsh',
  },
};
