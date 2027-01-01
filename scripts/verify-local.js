// Cross-checks Usagewell totals against a separate ccusage run on this machine's records.
// Prints totals only. The end date is yesterday so an active session cannot change the result.
import { collectSnapshot } from '../src/core/snapshot.js';
import { runCcusage } from '../src/core/ccusage.js';
import { engineEnv } from '../src/core/env.js';
import { addDays, filterRows, history, totals } from '../src/core/aggregate.js';

const started = performance.now();
const snap = await collectSnapshot();
const elapsed = Math.round(performance.now() - started);
const until = addDays(snap.today, -1);
const { json } = await runCcusage(['daily', '--sections', 'daily,weekly,monthly', '--by-agent', '--until', until], { timezone: snap.timezone, env: engineEnv().env });
const rows = filterRows(snap.rows, { until });
const mine = totals(rows);
const checks = [['total tokens', mine.total, json.totals.totalTokens], ['input', mine.input, json.totals.inputTokens], ['output', mine.output, json.totals.outputTokens],
  ['cache read', mine.cacheRead, json.totals.cacheReadTokens], ['cache write', mine.cacheWrite, json.totals.cacheCreationTokens], ['cost', mine.cost ?? 0, json.totals.totalCost]];
for (const p of ['daily', 'weekly', 'monthly']) {
  const h = history(rows, p);
  checks.push([`${p} periods`, h.length, json[p].length]);
  checks.push([`${p} mismatches`, h.filter((x, i) => x.key !== json[p][i]?.period || x.total !== json[p][i].totalTokens).length, 0]);
}
const claude = totals(filterRows(rows, { sources: ['claude'] })).total;
checks.push(['projects vs Claude Code', totals(filterRows(snap.projectRows, { until })).total, claude]);
let ok = true;
for (const [name, a, b] of checks) {
  const pass = Math.abs(a - b) < 1e-6;
  ok &&= pass;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}: ${a} / ${b}`);
}
console.log(`Loaded in ${elapsed} ms. Tools with usage: ${snap.sources.filter((s) => s.status === 'active').map((s) => s.name).join(', ') || 'none'}. Warnings: ${snap.warnings.length}`);
process.exitCode = ok ? 0 : 1;
