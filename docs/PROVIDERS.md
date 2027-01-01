# Adding a usage provider

A provider is a small module that reads usage records already on the user's computer and returns token counts as plain rows. The app validates the rows, then uses them in the dashboard, CLI, exports, and cards.

**Try ccusage first.** Most tools are read by [ccusage](https://github.com/ccusage/ccusage), the engine this app includes. If your tool can be supported there, add it there: pricing and duplicate handling already exist, and other projects benefit. Read its `CONTRIBUTING.md` first; it asks for an issue before a pull request. This app pins one ccusage version, so new tools arrive when a maintainer updates the pin. Write a provider here only when ccusage cannot take the tool.

## Words used here

| Word | Meaning | Example |
| --- | --- | --- |
| Source | The tool that made the requests | `claude`, `codex` |
| Provider | The code that reads one or more sources | `ccusageProvider` |
| Vendor | The company behind a model. The app works it out from the model name; providers do not return it. The interface and exports call this "provider". | Anthropic |

| File | Purpose |
| --- | --- |
| `src/core/providers/index.js` | The list of active providers |
| `src/core/providers/ccusage.js` | The existing provider |
| `src/core/snapshot.js` | Runs providers and checks rows (`validateRow`) |
| `src/core/catalog.js` | Display names for sources, and vendor matching |

## The provider object

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Unique, lowercase id |
| `name` | string | Name shown to users |
| `version` | string | Version of the reader or engine. Included in exports. |
| `sources` | string[] | Every source id this provider may return |
| `collect` | async function | Reads the records |

`collect({ env, timezone, onStep })` receives:

- `env`: environment variables. Find the home folder with `env.USERPROFILE || env.HOME`, not `process.env`, so that tests and `USAGEWELL_DATA_HOME` work.
- `timezone`: an IANA name such as `Europe/Paris`.
- `onStep`: optional to use. Call it with `'check'`, `'read'`, or `'codex'` when that step begins. The app shows it while the first read runs. Never report a step that did not begin.

It must return the first four fields, using empty arrays when there is nothing to report:

```js
{
  rows: [],           // usage per day, source, and model
  projectRows: [],    // the same usage, split by project
  projectSources: [], // source ids for which you can supply projects
  warnings: [],       // short messages for the user
  damagedSources: [], // optional: source ids with records you had to leave out
}
```

If the tool is not installed, return empty arrays. The app shows "no data". If records exist but cannot be read at all, throw an `Error`: that provider's sources show an error and other providers keep working. If only some records are bad, skip them, add one warning with the count, and list the source in `damagedSources`. Rows dated before 2000 or after tomorrow are left out for you. Errors and warnings are shown to users, so never put file paths or record contents in them.

## Row fields

| Field | Rule |
| --- | --- |
| `date` | `YYYY-MM-DD`, the calendar day **in the given `timezone`**. Do not cut the date out of a UTC timestamp. |
| `source` | One of the provider's `sources` |
| `model` | Model name as recorded, passed through `publicModel` from `src/core/catalog.js`, or `null` if unknown. Do not guess, and do not pass on a name that your engine guessed. |
| `input` | Input tokens that were **not** served from or written to a cache |
| `output` | Output tokens |
| `cacheRead` | Input tokens read from a cache |
| `cacheWrite` | Input tokens written to a cache |
| `other` | Tokens the tool counted but did not put in a category above. Use `0` if there are none. |
| `total` | Exactly `input + output + cacheRead + cacheWrite + other` |
| `cost` | API-equivalent estimate in US dollars, or `null` if no price is known |
| `costStatus` | `priced`, `estimated` (an approximate price was used; both need a `cost`), `unpriced` (no price known), or `included` (`cost` is `null` because these tokens are already priced in other rows) |

All six token fields are required, and each must be a whole number of 0 or more. Several rows may share a day, source, and model; the app adds them up.

Two mistakes to avoid:

- **Counting cached tokens twice.** Some tools include cached tokens in their input count. Subtract them from `input` first.
- **Reporting an unknown price as free.** Use `cost: null` with `costStatus: 'unpriced'`, never `0`. Cost is an estimate at API prices, not what a subscriber paid.

### What the code checks

`validateRow` rejects undeclared sources, dates that are malformed or do not exist, bad model types, model names that `publicModel` would change, a slash in `project`, missing, negative, or fractional token counts, totals that do not add up, negative costs, a `cost` of `0` marked `unpriced`, a `null` cost marked `priced` or `estimated`, unknown `costStatus` values, project rows without a project name, and ordinary rows with one. One invalid row makes the whole provider fail, so check records before you build rows. A row in `rows` with an undeclared source is skipped with a warning; in `projectRows` it is an error.

`validateRow` does **not** detect the wrong timezone, duplicates, a guessed model, or a private name in `project`. Your tests and the reviewer must cover those.

## Projects

A project row is a normal row plus `project`, a short label. Project rows are a second view of the same usage and are never added to `rows`. For a source in `projectSources`, both should have the same total.

Never return a full path: it can reveal a username, client, or employer. Use the last folder name, as in the example. Folders with the same name are then combined. If the tool records no project information, leave `projectRows` and `projectSources` empty.

## Rules

1. **One source, one provider.** If two providers claim the same source, the app stops with an error, because the usage would be counted twice. It cannot detect the same records under two different ids, so check that ccusage does not already read them.
2. **Count each request once.** Tools often repeat records in resumed sessions or log running totals. Remove duplicates by a stable id.
3. **Read only.** Never write, move, lock, or delete a tool's files. For SQLite, open the database read-only.
4. **No network.** Do not fetch prices, check accounts, or send anything.
5. **No content.** Do not return, log, or store prompts, replies, source code, credentials, or full paths.
6. **No new processes or dependencies** without agreement in an issue first.

### Why there is no plugin folder

Providers are reviewed, merged, and shipped with the app. Nothing is discovered, downloaded, or loaded at runtime. A provider runs with the user's full permissions, next to files that contain private conversations and credentials. Loading outside code automatically would let one bad file read all of it. Please do not propose a runtime loader.

## Complete example

"Acme Coder" is invented. It writes one JSON object per line to `~/.acme-coder/usage.jsonl`, and its input count excludes cached tokens.

`src/core/providers/acme.js`:

```js
// Reads token counts from "Acme Coder", an invented tool used as an example.
// It writes one JSON object per line to ~/.acme-coder/usage.jsonl.
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, win32 } from 'node:path';
import { publicModel } from '../catalog.js';

const SOURCE = 'acme';

// Turns an instant into YYYY-MM-DD in the requested timezone.
const dayIn = (timezone) => {
  const format = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
  return (timestamp) => format.format(new Date(timestamp));
};

const isCount = (n) => Number.isSafeInteger(n) && n >= 0;

function toRow(record, day) {
  const u = record.usage;
  const [input, output, cacheRead, cacheWrite] = [u.input, u.output, u.cache_read ?? 0, u.cache_write ?? 0];
  const parts = input + output + cacheRead + cacheWrite;
  const total = u.total ?? parts;
  if (![input, output, cacheRead, cacheWrite, total].every(isCount) || total < parts) throw new TypeError('bad counts');
  return {
    date: day(record.timestamp), source: SOURCE, model: typeof record.model === 'string' ? publicModel(record.model) : null,
    input, output, cacheRead, cacheWrite,
    other: total - parts, // tokens the tool counted but did not categorize
    total,
    cost: null, costStatus: 'unpriced', // the tool records no price, so do not report 0
  };
}

export const acmeProvider = {
  id: 'acme',
  name: 'Acme Coder',
  version: '1',
  sources: [SOURCE],

  async collect({ env, timezone }) {
    const result = { rows: [], projectRows: [], projectSources: [SOURCE], warnings: [] };
    const home = env.USERPROFILE || env.HOME || homedir();
    let text;
    try {
      text = await readFile(join(home, '.acme-coder', 'usage.jsonl'), 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return result; // not installed: no data, not an error
      throw new Error(`Acme Coder records could not be read (${error.code})`); // no path in the message
    }

    const day = dayIn(timezone);
    const seen = new Set();
    let skipped = 0;
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        const record = JSON.parse(line);
        if (typeof record.id !== 'string') throw new TypeError('missing id');
        if (seen.has(record.id)) continue; // the same request can be logged twice
        const row = toRow(record, day);
        seen.add(record.id);
        result.rows.push(row);
        // Keep only the last folder name. The full path is private.
        const project = typeof record.cwd === 'string' ? win32.basename(record.cwd) : '';
        result.projectRows.push({ ...row, project: project || 'Unknown' });
      } catch {
        skipped++;
      }
    }
    if (skipped) result.warnings.push(`Acme Coder: skipped ${skipped} unreadable record(s)`);
    return result;
  },
};
```

### Connect it

1. Add it to `src/core/providers/index.js`:

   ```js
   import { ccusageProvider } from './ccusage.js';
   import { acmeProvider } from './acme.js';

   export const PROVIDERS = [ccusageProvider, acmeProvider];
   ```

2. Give the source a display name in `SOURCES` in `src/core/catalog.js`: `acme: { name: 'Acme Coder' }`. Without this, users see the id. If the tool never records a token type, list it there too, for example `unrecorded: ['cacheWrite']`, so it is shown as unavailable instead of 0.
3. If your provider supplies projects, the test "project rows reconcile with the tool total" in `test/core.test.js` will fail, because it expects only `claude` to have them. Add your source id to that expected list.
4. If you read an environment variable that moves the tool's data folder, add its name to `OVERRIDES` in `src/core/env.js`. Otherwise `USAGEWELL_DATA_HOME` could still read the user's real records.

## Test it

Use invented records only. Never commit real logs, even edited ones. Build a temporary home folder and pass it through `env`. This tests your provider alone, through the same checks the app uses.

`test/acme.test.js`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectSnapshot } from '../src/core/snapshot.js';
import { acmeProvider } from '../src/core/providers/acme.js';

const record = (id, timestamp, usage, extra = {}) =>
  JSON.stringify({ id, timestamp, model: 'acme-large', cwd: 'C:\\Users\\Jo\\work\\alpha', prompt: 'SECRET-PROMPT-MARKER', usage, ...extra });

function makeHome(t, lines) {
  const home = mkdtempSync(join(tmpdir(), 'acme-test-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  if (lines) {
    mkdirSync(join(home, '.acme-coder'));
    writeFileSync(join(home, '.acme-coder', 'usage.jsonl'), lines.join('\n') + '\n');
  }
  return home;
}
const collect = (home, timezone = 'UTC') =>
  collectSnapshot({ env: { USERPROFILE: home, HOME: home }, timezone, providers: [acmeProvider] });

test('reads synthetic Acme Coder records', async (t) => {
  const first = record('r1', '2026-01-05T23:30:00Z', { input: 100, output: 20, cache_read: 50, cache_write: 5, total: 180 });
  const home = makeHome(t, [
    first,
    first, // duplicate: count once
    '{"id":"r2","timest', // truncated line
    record('r3', '2026-01-06T10:00:00Z', { input: 10, output: 5 }, { model: undefined }), // older record: no model, cache, or total
  ]);
  const file = join(home, '.acme-coder', 'usage.jsonl');
  const before = readFileSync(file, 'utf8');
  const snap = await collect(home);

  assert.deepEqual(snap.rows.map((r) => [r.date, r.model, r.total, r.other]), [['2026-01-05', 'acme-large', 180, 5], ['2026-01-06', null, 15, 0]]);
  assert.ok(snap.rows.every((r) => r.cost === null && r.costStatus === 'unpriced'));
  assert.deepEqual(snap.projectRows.map((r) => r.project), ['alpha', 'alpha']);
  assert.deepEqual(snap.warnings, ['Acme Coder: skipped 1 unreadable record(s)']);
  assert.equal(snap.sources[0].status, 'active');

  const text = JSON.stringify(snap);
  assert.ok(!text.includes('SECRET-PROMPT-MARKER') && !text.includes('Users'));
  assert.equal(readFileSync(file, 'utf8'), before);
});

test('uses the requested timezone for dates', async (t) => {
  const home = makeHome(t, [record('r1', '2026-01-05T23:30:00Z', { input: 1, output: 1 })]);
  assert.equal((await collect(home, 'Asia/Tokyo')).rows[0].date, '2026-01-06');
});

test('reports no data when Acme Coder is not installed', async (t) => {
  assert.equal((await collect(makeHome(t))).sources[0].status, 'no-data');
});
```

Run `npm test`. The existing tests show more cases: `test/core.test.js`, with fixtures in `test/fixtures/build-home.js`.

Then compare the totals with the tool's own usage report on your computer. Describe the result in the pull request, but do not paste private data.

## Pull request checklist

- [ ] ccusage cannot support this tool, and the pull request says why.
- [ ] No other provider reads the same records.
- [ ] The record format is documented or explained, with the tool versions checked.
- [ ] Categories add up to `total`, and cached tokens are not counted twice.
- [ ] Unknown prices are `null` with `unpriced`. Unknown and guessed models are `null`, and names go through `publicModel`.
- [ ] Dates use the given timezone, with a test near midnight.
- [ ] Tests cover duplicates, damaged lines, older records, and a missing tool.
- [ ] Tests show that no prompt text or full path is returned and that files are unchanged.
- [ ] No network access, new processes, new dependencies, or writes.
- [ ] Fixtures are fully invented.
- [ ] The provider is connected in `index.js` and `catalog.js`, and in `env.js` if needed.
- [ ] `npm test` passes.
