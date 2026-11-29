// Checks a self-test run against the verdicts the runner must give, and prints one line per
// check and a summary ("N/N expected verdicts correct"). Exits 1 when any is wrong.
//
//   node harness/run/test/check.mjs --out <self-test run folder>
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { comparison, guessSeverity, mostSevere, readResults, roleProblems, roleWorlds } from '../common.mjs';
import { publishableLine } from '../../../tools/public-patterns.mjs';

const at = process.argv.indexOf('--out');
const out = at > 0 ? process.argv[at + 1] : null;
if (!out || !existsSync(join(out, 'results.jsonl'))) { console.error('--out <self-test run folder with results.jsonl> is required'); process.exit(2); }
const rows = readResults(out);
const first = (id, language = 'en') => rows.find(row => row.phase === 'first' && row.id === id && row.language === language);
const reruns = (id, language = 'en') => rows.filter(row => row.phase === 'rerun' && row.id === id && row.language === language);
const report = existsSync(join(out, 'report.md')) ? readFileSync(join(out, 'report.md'), 'utf8') : '';

const checks = [];
const expect = (what, got, want) => checks.push({ what, ok: JSON.stringify(got) === JSON.stringify(want), got, want });

// Verdicts of the suite cases.
expect('SELF-001 Passes [en] is PASS', first('SELF-001')?.status, 'PASS');
expect('SELF-001 Passes [ja] is PASS', first('SELF-001', 'ja')?.status, 'PASS');
expect('SELF-002 Fails is FAIL', first('SELF-002')?.status, 'FAIL');
expect('SELF-002 Fails is in suite B (confirmation)', first('SELF-002')?.suite, 'B');
expect('SELF-002 Fails runs again 3 times, all FAIL', reruns('SELF-002').map(row => row.status), ['FAIL', 'FAIL', 'FAIL']);
expect('SELF-003 Hangs is ERROR (time limit)', first('SELF-003')?.status, 'ERROR');
expect('SELF-003 Hangs runs again 3 times', reruns('SELF-003').length, 3);
expect('SELF-004 Crashes the exam is ERROR', first('SELF-004')?.status, 'ERROR');
expect('SELF-005 Skips with a planned reason is SKIP', first('SELF-005')?.status, 'SKIP');
expect('SELF-005 a declared SKIP is not run again', reruns('SELF-005').length, 0);
expect('SELF-006 Skips without a planned reason is ERROR', first('SELF-006')?.status, 'ERROR');
expect('SELF-007 Flaky stays FAIL although its re-runs pass', [first('SELF-007')?.status, reruns('SELF-007').map(row => row.status)], ['FAIL', ['PASS', 'PASS', 'PASS']]);
expect('SELF-008 a process left behind is recorded', (first('SELF-008')?.leftProcesses ?? []).length > 0, true);
expect('every planned case ran (9 first attempts)', rows.filter(row => row.phase === 'first').length, 9);

// Acceptance records, coverage and the baseline in the report.
expect('C1 is recorded as PASS', rows.find(row => row.phase === 'acceptance' && row.id === 'C1')?.status, 'PASS');
expect('C2 (no record) is NOT RUN in the report', /\| C2 \| C \| Not recorded yet \| NOT RUN \|/.test(report), true);
expect('SELF-009 (planned) is listed as not covered', /\| SELF-009 \|/.test(report), true);
expect('baseline PASS, now FAIL is a REGRESSION', comparison('PASS', 'FAIL', true), 'REGRESSION');
expect('baseline FAIL, now FAIL is "also fails in baseline"', comparison('FAIL', 'ERROR', true), 'also fails in baseline');
expect('no release on this platform is N/A', comparison(null, 'FAIL', false), 'N/A: no release on this platform');

// The first severity guess put on a new issue (docs/QA.md 8.3).
expect('severity: the case\'s own guess wins', guessSeverity({ severity: 'S4', type: 'security' }), 'S4');
expect('severity: security is S1', guessSeverity({ type: 'security', suite: 'main', scenario: 'U12', priority: 'high' }), 'S1');
expect('severity: a smoke case is S2', guessSeverity({ suite: 'smoke', scenario: 'U9', priority: 'low', type: 'functional' }), 'S2');
expect('severity: a high-priority main-scenario case is S2', guessSeverity({ suite: 'main', scenario: 'U4', priority: 'high', type: 'functional' }), 'S2');
expect('severity: anything else is S3', guessSeverity({ suite: 'abnormal', scenario: 'U6', priority: 'high', type: 'functional' }), 'S3');
expect('severity: several cases take the most severe', mostSevere(['S3', 'S2', 'S4']), 'S2');

// Machine roles are requirements, checked before a run (docs/QA.md 6.1).
expect('role: a Windows role on Linux is refused', roleProblems('windows-clean', {}, 'linux').length > 0, true);
expect('role: windows-upgrade without the earlier installers is refused', roleProblems('windows-upgrade', {}, 'windows').length, 3);
expect('role: windows-upgrade with its inputs is met', roleProblems('windows-upgrade', { ABN_UPDATE_FROM_RELEASE: 'a', ABN_UPDATE_FROM_RC: 'b', ABN_UPDATE_TO: 'c' }, 'windows'), []);
expect('role: linux-clean on Linux is met', roleProblems('linux-clean', {}, 'linux'), []);
expect('role: windows-upgrade runs only the update world', roleWorlds('windows-upgrade'), ['installed-app']);
expect('role: other roles run every world', roleWorlds('macos-clean'), null);

// Host log lines put on a public issue (#24): the run's folders by name, nothing private.
// The samples are put together here so that this file itself passes the public scan.
const sampleToken = ['gh', 'p_', 'a'.repeat(30)].join('');
const sampleHome = ['', 'home', 'someone', 'notes'].join('/');
const places = [['/srv/qa-run', '<run>'], ['C:\\q\\w1', '<temp>']];
expect('log line: the run folder is written <run>', publishableLine('wrote /srv/qa-run/cases/en/x/host.log', places), 'wrote <run>/cases/en/x/host.log');
expect('log line: a Windows world folder is written <temp>, either slash', publishableLine('cwd c:/q/w1/home', places), 'cwd <temp>/home');
expect('log line: a token is withheld', publishableLine(`auth ${sampleToken}`, places), '[line withheld: api key or token]');
expect('log line: a personal home folder is withheld', publishableLine(`open ${sampleHome}`, places), '[line withheld: personal home folder]');
expect('log line: a private word is withheld', publishableLine('machine qa-private-box ready', places, [['private word', /qa-private-box/iu]]), '[line withheld: private word]');

for (const check of checks) console.log(`${check.ok ? 'ok  ' : 'BAD '} ${check.what}${check.ok ? '' : ` (got ${JSON.stringify(check.got)}, expected ${JSON.stringify(check.want)})`}`);
const good = checks.filter(check => check.ok).length;
console.log(`\nSelf-test: ${good}/${checks.length} expected verdicts correct${good === checks.length ? '' : ` (${checks.length - good} wrong)`}.`);
process.exit(good === checks.length ? 0 : 1);
