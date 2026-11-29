#!/usr/bin/env node
// Files every product FAIL of a run as a GitHub issue, without waiting for a review, and never twice.
//
//   node harness/run/file-issues.mjs --out <run folder> [--repo owner/name] [--qa-repo owner/name] [--plan-only]
//
// The runner calls it at the end of every run (plan.issueRepo, default shisa-ai/jouzu-desktop;
// plan.qaRepo, default shisa-ai/jouzu-desktop-qa; --no-issues on the runner, or RUN_SELFTEST,
// turns it off).
//
// One issue per finding, not per language or attempt:
//   - cases are grouped by case ID (every language and attempt of a case is one finding);
//   - the issue it belongs to is, in this order: an issue that names the case ID (in its title,
//     text or a comment; open ones first) and says the same failure (at least half of the
//     failure's words); else an issue the failure names (#179: ...) or the catalog links (#123);
//     else a new one. An issue that names the case but describes another failure is mentioned
//     in the comment or new issue, not commented on;
//   - an open issue gets a comment with this run's results; a closed one gets the comment and is
//     listed as needing a decision, never reopened here (its fix may not be in the build under
//     test, or the case's expectation may be out of date); a new one is opened with the label bug.
//   - each comment carries "QA run: <version> <role> <CI run or start time>", so filing the same
//     run again changes nothing. The role names the kind of machine, never the machine (#25).
// Severity: a new product issue gets QA's first guess as its severity label (docs/QA.md 8.3,
// common.mjs guessSeverity). Development may change it during root-cause analysis, with the
// product owner, so a comment on an existing issue never touches its labels. QA writes no root
// cause.
// ERROR results are not product findings (the harness could not run the case): each is filed the
// same way in the QA repository with the label qa-harness (#30), never in the product's.
//
// GitHub access: only the QA bot's own token, QA_BOT_TOKEN (#23). There is no fallback to a
// person's sign-in: with no token, or one GitHub refuses, nothing is filed, every planned action
// is in <out>/issue-actions.json, the run says so loudly (exit 4), and the actions can be carried
// out later with the bot's token.
// --plan-only writes the actions without writing to GitHub (searching still happens).
// <out>/filed.json gets each case's issue number and the severity guessed for it, so report.md shows them.

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { publishableLine } from '../../tools/public-patterns.mjs';
import { loadCatalog } from './catalog.mjs';
import { SEVERITY_LABELS, guessSeverity, mostSevere, readResults } from './common.mjs';

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, item, index, all) => item.startsWith('--') ? [...pairs, [item.slice(2), all[index + 1]?.startsWith('--') || all[index + 1] === undefined ? true : all[index + 1]]] : pairs, []));
if (!args.out) { console.error('--out is required'); process.exit(2); }
const out = args.out;
const productRepo = typeof args.repo === 'string' ? args.repo : 'shisa-ai/jouzu-desktop';
const qaRepo = typeof args['qa-repo'] === 'string' ? args['qa-repo'] : 'shisa-ai/jouzu-desktop-qa';
const planOnly = Boolean(args['plan-only']);
const CATALOG_URL = 'https://github.com/shisa-ai/jouzu-desktop-qa/blob/main/release-checks/cases/CASES.md';

// ---- GitHub: the QA bot's token only (#23) ----
const token = process.env.QA_BOT_TOKEN;
async function api(method, path, body) {
  if (!token) throw new Error('QA_BOT_TOKEN is not set: issues are filed only as the QA bot, never as a person');
  const response = await fetch(`https://api.github.com${path}`, { method, headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'content-type': 'application/json', 'user-agent': 'jouzu-qa-runner' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path}: HTTP ${response.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}
const search = async q => (await api('GET', `/search/issues?q=${encodeURIComponent(q)}&per_page=20`)).items ?? [];
const comments = async (repo, number) => api('GET', `/repos/${repo}/issues/${number}/comments?per_page=100`);
const issue = async (repo, number) => api('GET', `/repos/${repo}/issues/${number}`);

// ---- The run's findings ----
const results = readResults(out).filter(row => row.phase);
const meta = existsSync(join(out, 'run.json')) ? JSON.parse(readFileSync(join(out, 'run.json'), 'utf8')) : {};
const runMark = `QA run: ${meta.version ?? '?'} ${meta.role ?? meta.machine ?? '?'} ${meta.ci ? `CI ${meta.ci.id}` : meta.startedAt ?? ''}`.trim();
const catalog = new Map(loadCatalog().map(entry => [entry.id, entry]));
const firsts = results.filter(row => row.phase === 'first');
const reruns = (row) => results.filter(other => other.phase === 'rerun' && other.case === row.case && other.language === row.language);
const fails = firsts.filter(row => row.status === 'FAIL' && row.id);
const errorsRun = firsts.filter(row => row.status === 'ERROR' && row.id);

const linkedIssues = entry => (entry?.links ?? []).map(String).map(item => item.match(/^#(\d+)$/)?.[1]).filter(Boolean).map(Number);
const byCase = rows => {
  const groups = [];
  for (const row of rows) {
    let group = groups.find(item => item.ids.includes(row.id));
    if (!group) groups.push(group = { ids: [row.id], rows: [] });
    group.rows.push(row);
  }
  return groups;
};

// ---- Words ----
const sentence = text => { const s = String(text).replace(/^the case could not finish: /i, ''); return s.charAt(0).toUpperCase() + s.slice(1); };
function titleOf(group) {
  const problems = group.rows.flatMap(row => row.problems ?? []);
  const best = problems.find(item => !/could not finish|Timeout \d+ms/i.test(item)) ?? problems[0] ?? `${group.ids.join(', ')} fails`;
  const whole = sentence(best).replace(/^#\d+: /, '');
  let title = whole.split(/ \(|; |: "/)[0];
  if (title.length < 45) title = whole.split(/ \(|; /)[0];
  if (title.length > 100) title = `${title.slice(0, 97).replace(/\s+\S*$/, '')}...`;
  return title;
}
const fence = text => String(text).replace(/\|/g, '\\|');
function resultsOf(group) {
  const lines = [];
  for (const row of group.rows) {
    const again = reruns(row);
    const passed = again.filter(item => item.status === 'PASS').length;
    lines.push(`- **${row.id}**, ${meta.version ?? ''}, ${row.platform ?? meta.platform ?? ''}, ${row.language}: ${row.status}${again.length ? ` (re-runs: ${passed} of ${again.length} passed)` : ''}`);
    for (const problem of row.problems ?? []) lines.push(`  - ${fence(problem)}`);
    for (const note of row.notes ?? []) if (!/^scenario U\d+$/.test(note)) lines.push(`  - note: ${fence(note)}`);
  }
  return lines.join('\n');
}
function stepsOf(group) {
  return group.ids.map(id => {
    const entry = catalog.get(id);
    if (!entry) return `**${id}**`;
    const steps = entry.steps.map((step, index) => `${index + 1}. ${step.do} Expected: ${step.expect}`).join('\n');
    return `**${id}: ${entry.title}**\n\n${entry.preconditions?.state ? `Before: ${entry.preconditions.state}\n\n` : ''}${steps}`;
  }).join('\n\n');
}
const caseLines = group => group.ids.map(id => `QA case: ${id}`).join('\n');
// The last lines of the host's log of a failing case, on the issue itself (#24), so a developer
// sees them without the run folder. The run's own folders are written as <run>, <home> and
// <temp>; a line that still holds anything tools/public-patterns.mjs forbids (a key, a token, a
// personal folder, an e-mail address, a private word) is withheld, never published.
const LOG_LINES = 15;
const places = [[resolve(out), '<run>'], [homedir(), '<home>'], [tmpdir(), '<temp>']].filter(([path]) => path && path.length > 3).sort((a, b) => b[0].length - a[0].length);
const publishable = line => publishableLine(line, places);
function hostLogTail(row) {
  if (!row.evidence) return null;
  const folder = join(out, row.evidence);
  const logs = [];
  const look = (dir, depth) => { let names = []; try { names = readdirSync(dir); } catch { return; } for (const name of names) { const path = join(dir, name); let info; try { info = statSync(path); } catch { continue; } if (info.isDirectory() && depth < 3) look(path, depth + 1); else if (info.isFile() && /host.*\.log$/i.test(name)) logs.push({ path, at: info.mtimeMs }); } };
  look(folder, 0);
  const newest = logs.sort((a, b) => b.at - a.at)[0];
  if (!newest) return null;
  const lines = readFileSync(newest.path, 'utf8').split(/\r?\n/).filter(line => line.trim()).slice(-LOG_LINES).map(publishable);
  return lines.length ? `<details><summary>${row.id} ${row.language}: last ${lines.length} lines of the host log</summary>\n\n\`\`\`\n${lines.join('\n')}\n\`\`\`\n</details>` : null;
}
const logTails = group => group.rows.map(hostLogTail).filter(Boolean).join('\n\n');
const evidence = group => {
  const folders = [...new Set(group.rows.map(row => row.evidence))].join(', ');
  const tails = logTails(group);
  return (tails ? `${tails}\n\n` : '') + (meta.ci ? `Evidence: [the CI run](${meta.ci.url}); its artifact holds results.jsonl and the case folders (${folders}).` : `Evidence: the run's results.jsonl and case folders (${folders}), kept with the QA run.`);
};
const severityLine = group => { const level = mostSevere(group.ids.map(id => guessSeverity(catalog.get(id)))); return `Severity: ${level} (\`${SEVERITY_LABELS[level]}\`), QA's first guess from the case (docs/QA.md 8.3). Development may change it during root-cause analysis, with the product owner.`; };
const newBody = group => `## What happens\n\n${resultsOf(group)}\n\n${severityLine(group)}\n\n## Steps and expected result\n\n${stepsOf(group)}\n\n${evidence(group)}\nThe cases are described in the [case catalog](${CATALOG_URL}).\n\n---\n${caseLines(group)}\n${runMark}\n`;
const harnessBody = group => `## The harness could not run this case\n\nNo verdict about the product: the case could not give one on this machine (ERROR).\n\n${resultsOf(group)}\n\n## The case\n\n${stepsOf(group)}\n\n${evidence(group)}\n\n---\n${caseLines(group)}\n${runMark}\n`;
const harnessTitle = group => `${group.ids.join(', ')}: the harness could not run the case (${titleOf(group).replace(/^The case could not finish: /i, '')})`.slice(0, 120);
const commentBody = (group, closed) => `${closed ? `The case fails on ${meta.version ?? 'this build'}${closed === 'unknown' ? '' : ' while this issue is closed'}. The issue is left as it is: reopening is decided by people (the fix may not be in this build yet, or the case may need updating).\n\n` : 'Seen again.\n\n'}${resultsOf(group)}\n\n${evidence(group)}\n\n---\n${caseLines(group)}\n${runMark}\n`;

// ---- Decide and act ----
const actions = [];
const errors = [];
// How much of a failure's wording an issue already says: the share of the failure's words (4
// letters or more, quoted UI text included) found in the issue's title, text and comments.
const words = text => [...new Set(String(text).toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [])];
const overlap = (problem, text) => { const want = words(problem); if (!want.length) return 0; const have = new Set(words(text)); return want.filter(word => have.has(word)).length / want.length; };
const SAME = 0.5;
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Issues this run is already on (its run mark, in the text or a comment), found by search.
async function decide(repo, groups, harness) {
let marked = new Set();
try { marked = new Set((await search(`repo:${repo} is:issue "${runMark}"`)).map(item => item.number)); } catch (error) { errors.push(`searching for this run's mark in ${repo}: ${error.message}`); }

for (const group of groups) {
  let target = null;
  const related = [];
  const problems = group.rows.flatMap(row => row.problems ?? []).filter(item => !/could not finish|Timeout \d+ms/i.test(item));
  const score = text => Math.max(0, ...problems.map(problem => overlap(problem, text)));
  try {
    // 1. An issue that names the case ID (open first, newest first) and says the same failure.
    //    One that names the case but describes another failure is a different finding: it is
    //    mentioned, not commented on.
    const candidates = [];
    for (const id of group.ids) {
      for (const item of await search(`repo:${repo} is:issue "${id}"`)) {
        const text = `${item.title}\n${item.body ?? ''}\n${(await comments(repo, item.number)).map(c => c.body).join('\n')}`;
        if (!new RegExp(`(^|[^A-Z0-9-])${escape(id)}([^0-9]|$)`).test(text)) continue;
        if (!candidates.some(c => c.item.number === item.number)) candidates.push({ item, score: score(text) });
      }
    }
    candidates.sort((a, b) => (a.item.state === 'open' ? 0 : 1) - (b.item.state === 'open' ? 0 : 1) || b.item.number - a.item.number);
    target = candidates.find(c => c.score >= SAME)?.item ?? null;
    for (const c of candidates) if (c.item !== target) related.push(c.item.number);
    // 2. An issue the failure itself names ("#179: ..."), then the issues the catalog links.
    const named = group.rows.flatMap(row => row.problems ?? []).map(item => item.match(/^#(\d+):/)?.[1]).filter(Boolean).map(Number);
    if (!target && !harness) for (const number of [...new Set([...named, ...group.ids.flatMap(id => linkedIssues(catalog.get(id)))])]) { target = await issue(repo, number); if (target) break; }
  } catch (error) { errors.push(`searching for ${group.ids.join(', ')}: ${error.message}`); }
  const also = related.filter(number => number !== target?.number);
  const alsoLine = also.length ? `\n\nThe same case also has ${also.map(n => `#${n}`).join(', ')}, which describes a different failure.` : '';
  if (target) {
    const already = marked.has(target.number) || (await comments(repo, target.number).catch(() => [])).some(c => (c.body ?? '').includes(runMark)) || (target.body ?? '').includes(runMark);
    // A closed issue is never reopened here: whether its fix is in the build under test, or the
    // case's expectation is still right, is for people to decide. It is commented on and listed.
    const closed = target.state === 'closed';
    const kind = already ? 'nothing (this run is already on it)' : closed ? 'comment (issue closed: needs a decision)' : 'comment';
    actions.push({ repo, harness, ids: group.ids, kind, issue: target.number, title: target.title, related: also, body: already ? null : commentBody(group, closed).replace('\n\n---\n', `${alsoLine}\n\n---\n`) });
  } else {
    const severity = harness ? null : mostSevere(group.ids.map(id => guessSeverity(catalog.get(id))));
    actions.push({ repo, harness, ids: group.ids, kind: 'open', issue: null, severity, title: harness ? harnessTitle(group) : titleOf(group), related: also, body: (harness ? harnessBody(group) : newBody(group)).replace('\n\n---\n', `${alsoLine}\n\n---\n`), labels: harness ? ['qa-harness'] : ['bug', SEVERITY_LABELS[severity]] });
  }
}
}
await decide(productRepo, byCase(fails), false);
await decide(qaRepo, byCase(errorsRun), true);

if (!planOnly) {
  for (const action of actions) {
    try {
      if (action.kind === 'open') action.issue = (await api('POST', `/repos/${action.repo}/issues`, { title: action.title, body: action.body, labels: action.labels })).number;
      else if (action.body) {
        await api('POST', `/repos/${action.repo}/issues/${action.issue}/comments`, { body: action.body });
      }
      action.done = true;
    } catch (error) { action.done = false; errors.push(`${action.kind} for ${action.ids.join(', ')}: ${error.message}`); }
  }
}

writeFileSync(join(out, 'issue-actions.json'), `${JSON.stringify({ productRepo, qaRepo, runMark, planOnly, actions, errors }, null, 2)}\n`);
writeFileSync(join(out, 'issues.json'), `${JSON.stringify({ productRepo, qaRepo, findings: actions.filter(a => !a.harness).map(a => ({ ids: a.ids, issue: a.issue, kind: a.kind, severity: a.severity ?? null, related: a.related, done: a.done ?? false })), closedIssuesFailing: actions.filter(a => /closed/.test(a.kind)).map(a => ({ repo: a.repo, ids: a.ids, issue: a.issue })), harnessGaps: actions.filter(a => a.harness).map(a => ({ ids: a.ids, issue: a.issue, kind: a.kind, done: a.done ?? false })) }, null, 2)}\n`);
const filedFile = join(out, 'filed.json');
const filed = existsSync(filedFile) ? JSON.parse(readFileSync(filedFile, 'utf8')) : {};
for (const action of actions) if (action.issue) for (const row of [...fails, ...errorsRun].filter(item => action.ids.includes(item.id))) {
  const key = `${row.language}\t${row.case}`;
  filed[key] = { ...(filed[key] ?? {}), issue: action.harness ? `${action.repo}#${action.issue}` : `#${action.issue}`, ...(action.severity ? { severity: action.severity } : {}) };
}
writeFileSync(filedFile, `${JSON.stringify(filed, null, 2)}\n`);

for (const action of actions) console.log(`${action.harness ? '[harness] ' : ''}${action.ids.join(', ')}: ${action.kind}${action.issue ? ` ${action.repo}#${action.issue}` : ''}${planOnly ? ' (planned)' : action.done === false ? ' NOT DONE' : ''}`);
if (errors.length) { console.error(`*** ISSUES NOT FILED: ${errors.length} problem(s); the planned actions are in ${join(out, 'issue-actions.json')} ***\n${errors.join('\n')}`); process.exit(4); }
