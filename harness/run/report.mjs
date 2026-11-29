import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { baselineOf, comparison, readBaseline, readResults } from './common.mjs';

// Writes <out>/report.md and <out>/results.txt from <out>/results.jsonl. Runs nothing.
//
//   node harness/run/report.mjs --out <folder> [--plan <plan.json>] [--version <v>] [--baseline <version> | --baseline-file <results.txt>] [--baselines <folder>]
//
// Without options the version, plan and baseline are those the run recorded in run.json.
//
// The report holds facts only: each case's result, its re-runs, the baseline result and
// what the two say together, the evidence folder, and (if <out>/filed.json exists) the
// issue each finding was filed under and the severity QA guessed when filing it. Acceptance items of the plan that have no record
// are listed as NOT RUN. Cases the plan chose that no code runs yet (planned, gap, deferred in the
// case catalog) are listed as not covered: a scenario without coverage counts in the release decision.

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, item, index, all) => item.startsWith('--') ? [...pairs, [item.slice(2), all[index + 1]]] : pairs, []));
const out = resolve(args.out);
const run = existsSync(join(out, 'run.json')) ? JSON.parse(readFileSync(join(out, 'run.json'), 'utf8')) : {};
// The plan (time limits, acceptance items) is optional; the version and the baseline are inputs of the run.
// run.json names the plan relative to this repository's root.
const planPath = args.plan ? resolve(args.plan) : run.plan ? resolve(import.meta.dirname, '..', '..', run.plan) : null;
const plan = planPath && existsSync(planPath) ? JSON.parse(readFileSync(planPath, 'utf8')) : {};
const version = args.version ?? run.version ?? plan.version ?? 'unknown version';
const records = readResults(out);
const filed = existsSync(join(out, 'filed.json')) ? JSON.parse(readFileSync(join(out, 'filed.json'), 'utf8')) : {};
const platform = run.platform ?? records[0]?.platform;
// The baseline: --baseline-file <file> (every language), or the recorded results of a version,
// <baselines folder>/<version>/<platform>-<language>.txt (--baseline <version>, --baselines <folder>;
// the folder defaults to release-checks/baselines).
const baselineVersion = args.baseline ?? run.baseline ?? null;
const baselineRoot = resolve(args.baselines ?? run.baselines ?? join(import.meta.dirname, '..', '..', 'release-checks', 'baselines'));
const languagesRun = [...new Set(records.filter(r => r.phase === 'first' || r.phase === 'rerun').map(r => r.language).filter(Boolean))];
const planned_ = args['baseline-file'] ? args['baseline-file']
  : baselineVersion ? Object.fromEntries(languagesRun.map(language => [language, join(baselineRoot, baselineVersion, `${platform}-${language}.txt`)])) : null;
const hasBaseline = Boolean(planned_) && (typeof planned_ === 'string' ? existsSync(resolve(planned_)) : Object.values(planned_).some(file => existsSync(file)));
const suiteRecords = records.filter(r => r.phase === 'first' || r.phase === 'rerun');
const baseline = new Map();
const baselineNotes = [];
for (const [language, file] of typeof planned_ === 'string' ? [['*', planned_]] : Object.entries(planned_ ?? {})) {
  const path = resolve(file);
  if (!existsSync(path)) { baselineNotes.push(`no baseline for ${language}: ${file}`); continue; }
  for (const [key, status] of readBaseline(path)) {
    const [tag, id] = key.split('\t');
    baseline.set(`${language === '*' ? tag : language}\t${id}`, status);
  }
}
const baselineFile = typeof planned_ === 'string' ? planned_ : `${baselineVersion} (${platform}-<language>.txt)`;
const cell = text => String(text ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
const tri = (language, name) => filed[`${language}\t${name}`] ?? filed[name] ?? {};

const firsts = suiteRecords.filter(r => r.phase === 'first');
const rows = firsts.map(first => {
  const again = suiteRecords.filter(r => r.phase === 'rerun' && r.case === first.case && r.language === first.language);
  const base = baselineOf(baseline, first.language, first.id);
  return { ...first, reruns: again, base, label: comparison(base, first.status, hasBaseline), filed: tri(first.language, first.case) };
});
const count = status => rows.filter(row => row.status === status).length;

// Acceptance items (suites C and D) planned for this role or platform.
const planned = (plan.acceptance ?? []).filter(item => (!item.platforms || item.platforms.includes(platform)) && (!(item.roles ?? item.machines) || !(run.role ?? run.machine) || (item.roles ?? item.machines).includes(run.role ?? run.machine)));
const accepted = records.filter(r => r.phase === 'acceptance');
const acceptanceRows = planned.map(item => {
  const last = accepted.filter(r => r.id === item.id).at(-1);
  return { item, record: last, status: last?.status ?? 'NOT RUN', filed: tri('*', item.id) };
});

const lines = [];
lines.push(`# ${version}: ${run.role ?? run.machine ?? ''} (${platform ?? ''})`, '');
if (run.ci) lines.push(`- CI run: ${run.ci.url}`);
lines.push(`- Plan: ${plan.planId ?? run.plan ?? 'defaults'}`);
lines.push(`- App: ${Object.entries(run.app ?? {}).map(([k, v]) => `${k}=${v}`).join(', ')}`);
lines.push(`- Harness commit: ${run.harness ?? 'unknown'}`);
lines.push(`- Languages: ${(run.languages ?? []).join(', ')}`);
lines.push(`- Baseline: ${hasBaseline ? baselineFile : 'none on this platform'}`);
for (const note of baselineNotes) lines.push(`- ${note}`);
lines.push(`- Started ${run.startedAt ?? '?'}, finished ${run.finishedAt ?? 'not finished'}`);
if (run.stoppedForDisk) lines.push(`- **The run was stopped early to protect the disk: ${run.stoppedForDisk}. Cases not started are NOT RUN.**`);
lines.push('');
lines.push('## Counts', '');
lines.push(`| Planned | Ran | PASS | FAIL | ERROR | SKIP | Regressions | Not covered | Acceptance planned | Acceptance recorded |`);
lines.push('|---|---|---|---|---|---|---|---|---|---|');
lines.push(`| ${run.cases ?? '?'} | ${rows.length} | ${count('PASS')} | ${count('FAIL')} | ${count('ERROR')} | ${count('SKIP')} | ${rows.filter(row => row.label === 'REGRESSION').length} | ${(run.notCovered ?? []).length} | ${planned.length} | ${acceptanceRows.filter(row => row.status !== 'NOT RUN').length} |`, '');

lines.push('## Every result that is not PASS', '');
lines.push('| # | Case | Lang | Suite | Result | Re-runs | Baseline | Together | Problems | Evidence | Issue | Severity |');
lines.push('|---|---|---|---|---|---|---|---|---|---|---|---|');
let number = 0;
for (const row of rows.filter(r => r.status !== 'PASS')) {
  number += 1;
  const reruns = row.reruns.length ? `${row.reruns.filter(r => r.status === 'PASS').length}/${row.reruns.length} PASS` : '-';
  lines.push(`| ${number} | ${cell(`${row.id ?? ''} ${row.case}`.trim())} | ${row.language} | ${row.suite} | ${row.status} | ${reruns} | ${row.base ?? '-'} | ${row.label} | ${cell([...row.problems, ...(row.leftProcesses?.length ? [`left running: ${row.leftProcesses.join(', ')}`] : [])].join('; '))} | ${row.evidence} | ${row.filed.issue ?? ''} | ${row.filed.severity ?? ''} |`);
}
for (const row of acceptanceRows.filter(r => r.status !== 'PASS')) {
  number += 1;
  lines.push(`| ${number} | ${cell(`${row.item.id} ${row.item.title}`)} | ${row.record?.language ?? '-'} | ${row.item.suite} | ${row.status} | - | - | - | ${cell(row.record?.actual ?? '')} | ${cell((row.record?.evidence ?? []).join(', '))} | ${row.filed.issue ?? ''} | ${row.filed.severity ?? ''} |`);
}
if (!number) lines.push('| - | none | | | | | | | | | | |');
lines.push('');

lines.push('## All suite cases', '');
lines.push('| Case | Lang | Suite | Result | Baseline | Together | Time (s) | Left running after the case |');
lines.push('|---|---|---|---|---|---|---|---|');
for (const row of rows) lines.push(`| ${cell(`${row.id ?? ''} ${row.case}`.trim())} | ${row.language} | ${row.suite} | ${row.status} | ${row.base ?? '-'} | ${row.label} | ${Math.round((row.ms ?? 0) / 1000)} | ${(row.leftProcesses ?? []).join(', ')} |`);
lines.push('');

lines.push('## Chosen but not covered', '');
lines.push('| ID | Suite | Title | Status | Why |');
lines.push('|---|---|---|---|---|');
for (const item of run.notCovered ?? []) lines.push(`| ${item.id} | ${item.suite} | ${cell(item.title)} | ${item.status} | ${cell(item.why)} |`);
if (!(run.notCovered ?? []).length) lines.push('| - | | none | | |');
lines.push('');

lines.push('## Acceptance items', '');
lines.push('| Item | Suite | Title | Result | Actual | Evidence |');
lines.push('|---|---|---|---|---|---|');
for (const row of acceptanceRows) lines.push(`| ${row.item.id} | ${row.item.suite} | ${cell(row.item.title)} | ${row.status} | ${cell(row.record?.actual ?? '')} | ${cell((row.record?.evidence ?? []).join(', '))} |`);
if (!acceptanceRows.length) lines.push('| - | | none planned for this role | | | |');
lines.push('');

writeFileSync(join(out, 'report.md'), `${lines.join('\n')}\n`);
// The same format as a baseline: a run's results.txt is the next version's baseline as it is.
const text = [`# ${version} on ${platform ?? '?'} (${run.role ?? run.machine ?? '?'}), ${(run.languages ?? []).join(', ')}, ${run.startedAt ?? ''}, harness ${run.harness ?? 'unknown'}`, ...suiteRecords.map(r => `${r.status} [${r.language}] ${r.id ?? r.case}${r.phase === 'rerun' ? ` (re-run ${r.attempt})` : ''}${r.problems.length ? `: ${r.problems.join('; ')}` : ''}`)];
writeFileSync(join(out, 'results.txt'), `${text.join('\n')}\n`);
console.log(`report: ${join(out, 'report.md')}`);
