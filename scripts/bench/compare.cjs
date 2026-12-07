#!/usr/bin/env node
// Compare two baseline JSON files; fail when a scenario regresses past tolerance.
const fs = require('node:fs');

const args = process.argv.slice(2);
const [baselinePath, candidatePath] = args.filter((arg) => !arg.startsWith('--'));
const toleranceAt = args.indexOf('--tolerance');
const tolerance = Number(toleranceAt >= 0 ? args[toleranceAt + 1] : 0.2);
if (!baselinePath || !candidatePath) {
  console.error('usage: node scripts/bench/compare.cjs <baseline.json> <candidate.json> [--tolerance 0.2]');
  process.exit(2);
}

const median = (values) => {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
};
const metric = (run) => run.coldMs ?? run.readyMs ?? null;
const summarize = (file) => {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const groups = new Map();
  for (const run of data.runs) {
    const key = String(run.scenario).replace(/-\d+$/, '');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(run);
  }
  return { file, commit: data.env?.commit, scenarios: new Map([...groups].map(([key, runs]) => [key, {
    samples: runs.length,
    metric: median(runs.map(metric)),
    frameP95: median(runs.map((run) => run.frameMs?.p95 ?? run.cold?.frameMs?.p95)),
  }])) };
};

const baseline = summarize(baselinePath);
const candidate = summarize(candidatePath);
let failed = false;
const rows = [];
for (const key of new Set([...baseline.scenarios.keys(), ...candidate.scenarios.keys()])) {
  const before = baseline.scenarios.get(key);
  const after = candidate.scenarios.get(key);
  if (!before || !after || before.metric == null || after.metric == null) {
    rows.push({ scenario: key, before: before?.metric ?? null, after: after?.metric ?? null, delta: null, status: 'N/A' });
    continue;
  }
  const delta = (after.metric - before.metric) / before.metric;
  const status = delta > tolerance ? 'REGRESSION' : 'ok';
  if (status === 'REGRESSION') failed = true;
  rows.push({ scenario: key, before: before.metric, after: after.metric, delta: Number(delta.toFixed(3)), status });
}
console.log(JSON.stringify({ baseline: baseline.file, candidate: candidate.file, tolerance, rows }, null, 2));
if (failed) process.exitCode = 1;
