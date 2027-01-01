// The one place to rename the product. The desktop page loads this file too, so it holds only plain values.
// The installer script reads the command name from this file as text, so keep its line in this form.
//
// `id` names everything setup and the app own on a computer: install, settings, and updater folders, and
// registry keys. It is random so no other product can share it. Never change it once released,
// not even in a rename: installed copies are found by it. package.json `name` must equal it, because Electron
// names the settings folder after that.
export const BRAND = Object.freeze({
  name: 'Usagewell',
  cli: 'usagewell',
  id: 'usage-tracker-45264d39',
  menuFolder: 'Local AI Usage Tracker', // Start menu folder. Plain words that no product uses as its name.
  version: '0.1.0',
});
