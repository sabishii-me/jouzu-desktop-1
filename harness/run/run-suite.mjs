import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, copyFileSync, mkdtempSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statfsSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { ciRun, platformName, readResults, roleOf, roleProblems, roleWorlds, slug } from './common.mjs';
import { ALL_LANGUAGES, listPlaybook, loadCatalog, matchCode, selected } from './catalog.mjs';

// The neutral suite runner. It runs the cases the plan selects from the case catalog
// (release-checks/cases/*.yaml; plan.select {suites, scenarios, priorities, ids}, none = all),
// each on its own, in its own throwaway home, host, browser and fixture provider (abnormal-exam.mjs with
// ABN_ONLY set to that one case), and records what happened. It judges nothing beyond
// the case's own checks, never stops early, and never decides what a failure means.
//
//   node harness/run/run-suite.mjs --version <version under test> --out <folder> --role <role>
//     [--langs en,ja] [--baseline <earlier version>] [--baselines <folder>] [--plan <plan.json>]
//
// Nothing in the harness names a version: the version under test, the baseline it is compared
// with (release-checks/baselines/<version>/<platform>-<language>.txt by default) and the plan
// are inputs. A test round's plan is release-checks/<version>/plan.json (docs/QA.md 9.3); it is
// read when --plan is not given, and without one every automated case runs with the defaults below.
//
// The app under test is given exactly as for abnormal-exam.mjs (ABN_HOST + ABN_DIST +
// ABN_RUNTIME_APP [+ ABN_UNIX_LAYOUT], or ABN_INSTALL, or ABN_SHELL, and ABN_APP on macOS/Linux);
// those variables are passed through unchanged. For an installed package the runner builds the
// seed itself, once per run (<out>/seed: the package installed as a first run does), and gives
// it to the cases as ABN_MANAGED and ABN_APP_SEED; values given for those are not used.
//
// Rules it keeps:
//   - One case = one fresh world. A case that crashes or hangs the app cannot touch the next.
//   - Every case has a time limit (plan.caseTimeoutMinutes). Past it, everything the case
//     started is stopped and the case is recorded as ERROR. The run goes on.
//   - Four results only: PASS, FAIL (the case's checks failed), ERROR (no verdict: timeout,
//     crash, the world could not start, or the case skipped itself without a reason the plan
//     declared), SKIP (only for a reason declared in the plan for this platform).
//   - Every result is appended to <out>/results.jsonl the moment the case ends, so nothing is
//     lost if the machine stops. Started again with the same --out, the runner carries on
//     after the last recorded case.
//   - Re-runs come only after every case ran once: each FAIL and ERROR is run again
//     plan.reruns times (default 3). A re-run never changes the first result; it is recorded
//     next to it.
//   - At the end it writes report.md and results.txt (report.mjs). It writes no conclusions.
//   - Disk: when a case ends (PASS, FAIL, ERROR or timeout alike) its throwaway world is
//     deleted; only small evidence is kept (the case's screenshots and reports, and log, session
//     and settings files of at most 1 MB each, 20 MB per case, copied to <case>/kept/). Before
//     each case the runner checks the disk: if the run's folder is over plan.diskCapMB (default
//     2000) or the drive has less than plan.minFreeMB free (default 5000), it stops the run
//     with an error that says so, and the report lists the cases not run.
//   - At the end every product FAIL is filed as a GitHub issue, deduplicated against the issues
//     already there (file-issues.mjs; plan.issueRepo; --no-issues turns it off).

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, item, index, all) => item.startsWith('--') ? [...pairs, [item.slice(2), all[index + 1]]] : pairs, []));
if (!args.out) { console.error('--out is required'); process.exit(2); }
const role = roleOf(args);
if (!args.version) { console.error('--version (the version under test) is required'); process.exit(2); }
const version = args.version;
// The round's plan: --plan, else release-checks/<version>/plan.json when there is one.
const planFile = args.plan ? resolve(args.plan) : [join(import.meta.dirname, '..', '..', 'release-checks', version, 'plan.json')].find(existsSync) ?? null;
const plan = planFile ? JSON.parse(readFileSync(planFile, 'utf8')) : {};
if (plan.version && plan.version !== version) { console.error(`The plan ${planFile} is for ${plan.version}, not ${version}`); process.exit(2); }
const baselineVersion = args.baseline ?? plan.baselineVersion ?? null;
const out = resolve(args.out);
mkdirSync(out, { recursive: true });
const here = import.meta.dirname;
// RUN_EXAM / RUN_CATALOG replace the exam and the case catalog only to test this runner (test/selftest.sh).
const exam = resolve(process.env.RUN_EXAM ?? join(here, '..', 'e2e-runtime', 'abnormal-exam.mjs'));
const catalog = loadCatalog(process.env.RUN_CATALOG ? resolve(process.env.RUN_CATALOG) : undefined);
const chosen = selected(catalog, plan.select);
const platform = platformName();
// Interface languages: --langs, else the plan's `languages`, else every supported language
// (docs/QA.md 1). Each case runs in those of its catalog languages, so by default a case runs in
// every language its entry lists; a narrower plan says why in its own notes.
const languageList = args.langs || process.env.ABN_LANGS || (plan.languages ?? ALL_LANGUAGES).join(',');
const languages = languageList.split(',').map(item => item.trim()).filter(Boolean);
const unknownLanguages = languages.filter(item => !ALL_LANGUAGES.includes(item));
if (unknownLanguages.length) { console.error(`Unknown interface language: ${unknownLanguages.join(', ')} (supported: ${ALL_LANGUAGES.join(', ')})`); process.exit(2); }
const timeoutMs = (plan.caseTimeoutMinutes ?? 10) * 60_000;
const reruns = plan.reruns ?? 3;
const diskCapMB = plan.diskCapMB ?? 2000;
const minFreeMB = plan.minFreeMB ?? 5000;
const resultsFile = join(out, 'results.jsonl');
// The update world saves the installer's registry entries here, inside this run's folder, so
// that the runner can put back any still pending after a case (update-world.mjs); never in the account's own folders.
process.env.QA_REGISTRY_BACKUP ??= join(out, 'registry-backup');
// The version the update cases expect the feed to offer is the version under test (#3).
if (version) process.env.ABN_UPDATE_TO ??= version;
let port = Number(process.env.ABN_PORT ?? 9400);

// ---- Entry check: a normal user account. As root or an administrator the app can write
// read-only files, so 'Settings file cannot be written' could not test anything (2026-11-26:
// every case runs everywhere, as a normal user). ----
function elevated() {
  if (process.platform === 'win32') { try { execFileSync('net', ['session'], { stdio: 'ignore' }); return true; } catch { return false; } }
  return typeof process.getuid === 'function' && process.getuid() === 0;
}
if (elevated() && !process.env.RUN_SELFTEST) { console.error('Entry criterion not met: this account is root or an administrator. Run the suite as a normal user.'); process.exit(2); }
// ---- Entry check: this machine meets the role's requirements (common.mjs ROLE_REQUIREMENTS). ----
const missing = roleProblems(role);
if (missing.length) { console.error(`Entry criterion not met: this machine does not meet the role:\n${missing.join('\n')}`); process.exit(2); }

// ---- The cases: chosen from the catalog, run by the playbook code the catalog names. ----
const playbookFiles = [...new Set(catalog.filter(entry => entry.automation.impl?.case).map(entry => entry.automation.impl.file))];
const listed = playbookFiles.flatMap(file => listPlaybook(file, { ...process.env, TMPDIR: out }));
const mismatch = matchCode(catalog, listed);
if (mismatch.length) { console.error(`Entry criterion not met: the case catalog and the code do not match:\n${mismatch.join('\n')}`); process.exit(2); }
// ABN_ONLY matches by contained text: one name inside another would run two cases at once.
const clashes = listed.flatMap(a => listed.filter(b => a !== b && b.name.toLowerCase().includes(a.name.toLowerCase())).map(b => `"${a.name}" is inside "${b.name}"`));
if (clashes.length) { console.error(`Case names overlap; the runner cannot run them one by one:\n${clashes.join('\n')}`); process.exit(2); }
const codeOf = entry => listed.find(item => item.file === entry.automation.impl.file && item.name === entry.automation.impl.case);
const confirmation = new Set(plan.confirmation ?? []);
const excluded = new Set(plan.exclude ?? []);
const worlds = roleWorlds(role);
const runnable = chosen.filter(entry => entry.automation.status === 'automated' && entry.automation.impl.case && entry.platforms.includes(platform) && !excluded.has(entry.id) && (!worlds || worlds.includes(entry.world)));
const queue = languages.flatMap(language => runnable.filter(entry => entry.languages.includes(language)).map(entry => ({
  id: entry.id, name: entry.automation.impl.case, language, suite: confirmation.has(entry.id) || confirmation.has(entry.automation.impl.case) ? 'B' : 'A',
  layer: entry.suite, playbook: codeOf(entry).playbook, scenario: entry.scenario, world: entry.world === 'user' ? null : entry.world,
})));
// Chosen cases this platform should run but no code runs: listed in the report as not covered.
const notCovered = chosen.filter(entry => entry.platforms.includes(platform) && (!worlds || worlds.includes(entry.world)) && entry.automation.status !== 'automated')
  .map(entry => ({ id: entry.id, title: entry.title, suite: entry.suite, status: entry.automation.status, why: entry.automation.reason ?? entry.automation.note ?? '' }));
const declaredSkip = (item) => (plan.declaredSkips ?? []).find(skip => (skip.case === item.id || skip.case === item.name) && (!skip.platforms || skip.platforms.includes(platform)));

writeFileSync(join(out, 'run.json'), `${JSON.stringify({
  plan: planFile ? relative(resolve(import.meta.dirname, '..', '..'), planFile).split('\\').join('/') : null, version, baseline: baselineVersion, baselines: args.baselines ? resolve(args.baselines) : null, role, platform, languages, ci: ciRun(),
  // Only the last part of each path: run.json is published with the evidence (#24), a person's folders never are.
  app: Object.fromEntries(['ABN_HOST', 'ABN_DIST', 'ABN_RUNTIME_APP', 'ABN_UNIX_LAYOUT', 'ABN_INSTALL', 'ABN_SHELL', 'ABN_APP', 'ABN_EXTENSIONS'].filter(name => process.env[name]).map(name => [name, String(process.env[name]).split(/[\\/]/).filter(Boolean).pop() ?? ''])),
  harness: harnessCommit(), ownInstallation: existsSync(ownJouzu()), select: plan.select ?? 'all', cases: queue.length, notCovered, startedAt: new Date().toISOString(),
}, null, 2)}\n`);

function harnessCommit() {
  try { return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: here, encoding: 'utf8' }).trim(); } catch { return 'unknown'; }
}

// ---- Processes: only what this runner started, found by the case's own temp folder. ----
function processesUnder(folder) {
  const needle = resolve(folder).toLowerCase();
  try {
    if (process.platform === 'win32') {
      const text = execFileSync('powershell.exe', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId)|$($_.Name)|$($_.CommandLine)" }'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
      return text.trim().split(/\r?\n/).map(line => { const [pid, name, ...rest] = line.trim().split('|'); return { pid: Number(pid), name, args: rest.join('|') }; }).filter(row => row.args.toLowerCase().includes(needle));
    }
    const text = execFileSync('ps', ['-axww', '-o', 'pid=,comm=,args='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    return text.split('\n').map(line => line.match(/^\s*(\d+)\s+(\S+)\s+(.*)$/)).filter(Boolean).map(m => ({ pid: Number(m[1]), name: m[2], args: m[3] })).filter(row => row.args.toLowerCase().includes(needle) && row.pid !== process.pid);
  } catch { return []; }
}
function killTree(child) {
  try {
    if (process.platform === 'win32') execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else process.kill(-child.pid, 'SIGKILL');
  } catch { /* already gone */ }
}
function killList(rows) {
  for (const row of rows) {
    try {
      if (process.platform === 'win32') execFileSync('taskkill.exe', ['/PID', String(row.pid), '/T', '/F'], { stdio: 'ignore' });
      else process.kill(row.pid, 'SIGKILL');
    } catch { /* gone */ }
  }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

/**
 * The case's throwaway world. Elsewhere it is <case>/tmp. On Windows that is too deep: an
 * installer or npm inside the world needs paths past Windows' 260-character limit (npm's
 * install-script folder reached 259 characters, PortableGit's deepest file needs 281), so
 * there the world is a short folder, <drive>:\q\w<6 random characters> (a fallback is %LOCALAPPDATA%\q), and only the evidence
 * stays in <case>. QA_WORLD_ROOT names another root on any platform.
 */
function caseTemp(folder) {
  mkdirSync(folder, { recursive: true });
  const roots = process.env.QA_WORLD_ROOT ? [process.env.QA_WORLD_ROOT]
    : process.platform === 'win32' ? [join(`${process.env.SystemDrive ?? 'C:'}\\`, 'q'), join(process.env.LOCALAPPDATA ?? tmpdir(), 'q')] : [];
  for (const root of roots) {
    try {
      mkdirSync(root, { recursive: true });
      const temp = mkdtempSync(join(root, 'w'));
      writeFileSync(join(folder, 'world.txt'), `${temp}\n`);
      return temp;
    } catch { /* not writable: the next root */ }
  }
  const temp = join(folder, 'tmp');
  mkdirSync(temp, { recursive: true });
  return temp;
}
/** One case, once, in its own world. Resolves to a result record; never throws. */
async function runOnce(item, phase, attempt) {
  const folder = join(out, 'cases', item.language, `${slug(item.name)}${phase === 'rerun' ? `-rerun-${attempt}` : ''}`);
  // Install and update cases change what an installer leaves on the account (registry entries,
  // shortcuts, the install location the update follows). They run only on a clean account
  // (docs/QA.md 5.3): on an account that has its own Jouzu Desktop they record ERROR and start nothing.
  const own = INSTALL_WORLDS.has(item.world) ? ownInstallation() : null;
  if (own) {
    mkdirSync(folder, { recursive: true });
    const record = {
      id: item.id, case: item.name, language: item.language, suite: item.suite, layer: item.layer, scenario: item.scenario, playbook: relative(join(here, '..', 'e2e'), item.playbook).split('\\').join('/'), phase, attempt, role, platform,
      status: 'ERROR', problems: [`not run: this account has its own Jouzu Desktop (${own}); install and update cases run only on a clean account, and nothing on this one was touched`], notes: [], ms: 0, exitCode: null,
      evidence: relative(out, folder).split('\\').join('/'), leftProcesses: [], at: new Date().toISOString(),
    };
    appendFileSync(resultsFile, `${JSON.stringify(record)}\n`);
    console.log(`${record.status} [${item.language}] ${item.name}: ${record.problems[0]}`);
    return record;
  }
  const temp = caseTemp(folder);
  const started = Date.now();
  const log = join(folder, 'exam.log');
  port += 2;
  const env = { ...process.env, ABN_PLAYBOOK: relative(join(here, '..', 'e2e'), item.playbook), ABN_ONLY: item.name, ABN_WORLD: item.world ?? '', ABN_LANGS: item.language, ABN_OUT: folder, ABN_PORT: String(port), TEMP: temp, TMP: temp, TMPDIR: temp };
  const child = spawn(process.execPath, [exam], { env, cwd: resolve(here, '..', '..'), stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32', windowsHide: true });
  let text = '';
  child.stdout.on('data', chunk => { text += chunk; });
  child.stderr.on('data', chunk => { text += chunk; });
  let timedOut = false;
  const code = await new Promise(resolveCode => {
    const timer = setTimeout(() => { timedOut = true; killTree(child); }, timeoutMs);
    child.on('error', error => { text += `\n${error.stack}`; clearTimeout(timer); resolveCode(null); });
    child.on('exit', exitCode => { clearTimeout(timer); resolveCode(exitCode); });
  });
  writeFileSync(log, text);
  // Whatever the case left running after it ended: recorded as a fact, then stopped.
  await sleep(timedOut ? 1_000 : 5_000);
  const left = processesUnder(temp);
  killList(left);
  // The update world saves the installer's registry entries outside the world; a case that timed out
  // or crashed has not put them back. Put back before the world (and the installation they name) is deleted.
  const restored = process.platform === 'win32' && item.world === 'installed-app' ? restoreRegistry() : null;
  const notDeleted = await keepAndDelete(temp, folder);

  const record = {
    id: item.id, case: item.name, language: item.language, suite: item.suite, layer: item.layer, scenario: item.scenario, playbook: relative(join(here, '..', 'e2e'), item.playbook).split('\\').join('/'), phase, attempt, role, platform,
    status: 'ERROR', problems: [], notes: [], ms: Date.now() - started, exitCode: code,
    evidence: relative(out, folder).split('\\').join('/'),
    leftProcesses: left.map(row => row.name), at: new Date().toISOString(),
  };
  if (notDeleted) record.notes.push(`harness: ${notDeleted}`);
  if (restored) record.notes.push(`harness: ${restored}`);
  let report = null;
  try { report = JSON.parse(readFileSync(join(folder, 'abnormal-exam.json'), 'utf8')); } catch { /* none written */ }
  const run = report?.runs?.find(entry => entry.language === item.language) ?? report?.runs?.[0];
  const found = run?.result?.cases?.find(entry => entry.name === item.name);
  if (run?.result?.errors?.length) record.notes.push(...run.result.errors);
  if (timedOut) {
    record.problems.push(`no verdict within ${timeoutMs / 60_000} min; everything the case started was stopped`);
  } else if (!found) {
    record.problems.push(run?.error ? `the case did not run: ${String(run.error).split('\n')[0]}` : `the case did not run (exam exit code ${code}); see exam.log`);
  } else if (found.skipped) {
    const declared = declaredSkip(item);
    record.notes.push(...found.notes);
    if (declared) { record.status = 'SKIP'; record.notes.push(`planned: ${declared.reason}`); }
    else record.problems.push(`the case skipped itself, and the plan declares no skip for it on ${platform}: ${found.notes.join('; ')}`);
  } else {
    record.status = found.ok ? 'PASS' : 'FAIL';
    record.problems.push(...found.problems);
    record.notes.push(...found.notes);
    record.metrics = found.metrics;
    record.ms = found.ms ?? record.ms;
  }
  appendFileSync(resultsFile, `${JSON.stringify(record)}\n`);
  console.log(`${record.status} [${item.language}] ${item.name}${phase === 'rerun' ? ` (re-run ${attempt})` : ''}${record.problems.length ? `: ${record.problems.join('; ')}` : ''}`);
  return record;
}

/** Put back registry entries the update world left pending (update-world.mjs --restore-pending). Answers what was done, or null. */
function restoreRegistry() {
  try {
    const text = execFileSync(process.execPath, [join(here, '..', 'e2e-runtime', 'update-world.mjs'), '--restore-pending'], { encoding: 'utf8', timeout: 10 * 60_000 }).trim();
    return text ? `the case left registry entries saved; the runner put them back (${text.split('\n').length})` : null;
  } catch (error) { return `the registry entries the case saved could not be put back: ${String(error.message).split('\n')[0]}`; }
}

// ---- Disk: each world is deleted when its case ends; a cap stops the run loudly. ----
/** Bytes under a folder (links not followed). */
function sizeOf(path) {
  let total = 0;
  const stack = [path];
  while (stack.length) {
    const next = stack.pop();
    let info; try { info = lstatSync(next); } catch { continue; }
    if (info.isDirectory()) { try { for (const name of readdirSync(next)) stack.push(join(next, name)); } catch { /* unreadable */ } } else total += info.size;
  }
  return total;
}
const KEEP = /\.(log|jsonl|json|txt|md)$/i;
const SKIP_DIRS = /^(node_modules|runtime|app|bin|cache|install|webview|EBWebView|warm|updates|\.cache|\.local)$/i;
/** Copy the world's small evidence files to <case>/kept/, then delete the world. Answers what could not be deleted. */
async function keepAndDelete(temp, folder) {
  const kept = join(folder, 'kept');
  let budget = 20 * 1024 * 1024;
  const stack = [temp];
  while (stack.length && budget > 0) {
    const next = stack.pop();
    let info; try { info = lstatSync(next); } catch { continue; }
    if (info.isSymbolicLink()) continue;
    if (info.isDirectory()) {
      if (next !== temp && SKIP_DIRS.test(next.split(/[\\/]/).pop())) continue;
      try { for (const name of readdirSync(next)) stack.push(join(next, name)); } catch { /* unreadable */ }
    } else if (KEEP.test(next) && info.size <= 1024 * 1024 && info.size <= budget) {
      const target = join(kept, relative(temp, next));
      try { mkdirSync(dirname(target), { recursive: true }); copyFileSync(next, target); budget -= info.size; } catch { /* in use */ }
    }
  }
  // Windows lets go of files a moment after their process ends: try a few times.
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try { rmSync(temp, { recursive: true, force: true, maxRetries: 3 }); } catch { /* retried below */ }
    if (!existsSync(temp)) return null;
    killList(processesUnder(temp));
    await sleep(2_000);
  }
  return `its throwaway world could not be deleted (${Math.round(sizeOf(temp) / 1048576)} MB left in ${temp})`;
}
/** Stop the run when it would fill the disk. */
function diskProblem() {
  const used = sizeOf(out) / 1048576;
  if (used > diskCapMB) return `the run's folder holds ${Math.round(used)} MB, over the plan's cap of ${diskCapMB} MB`;
  try {
    const fs = statfsSync(out);
    const free = (fs.bavail * fs.bsize) / 1048576;
    if (free < minFreeMB) return `the drive has ${Math.round(free)} MB free, under the plan's minimum of ${minFreeMB} MB`;
  } catch { /* statfs unavailable */ }
  return null;
}
let stoppedFor = null;
function checkDisk() {
  if (stoppedFor) return false;
  const problem = diskProblem();
  if (!problem) return true;
  stoppedFor = problem;
  const meta = JSON.parse(readFileSync(join(out, 'run.json'), 'utf8'));
  meta.stoppedForDisk = problem;
  writeFileSync(join(out, 'run.json'), `${JSON.stringify(meta, null, 2)}\n`);
  console.error(`\n*** RUN STOPPED: ${problem}. No more cases are started; the report lists the cases not run. ***\n`);
  return false;
}

// ---- The seed: the package under test installed once, as a first run does (#26). ----
// Cases that are not about the first run link its runtime/, app/ and bin/ in (ABN_MANAGED, ABN_APP_SEED),
// so every case runs on the version under test and none on what was last installed on this machine.
// The account's own Jouzu Desktop folder is never read; whether one exists is recorded as a fact.
const packaged = Boolean(process.env.ABN_SHELL || process.env.ABN_INSTALL || process.env.ABN_APP);
const INSTALL_WORLDS = new Set(['installed-app', 'installed-package']);
/** What shows this account has its own Jouzu Desktop: its data folder, or (Windows) the installer's uninstall entry. Null when clean. */
function ownInstallation() {
  if (existsSync(ownJouzu())) return 'its data folder exists';
  if (process.platform === 'win32') {
    try { execFileSync('reg.exe', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Jouzu Desktop'], { stdio: 'ignore' }); return 'the installer\'s uninstall entry exists'; } catch { /* none */ }
  }
  return null;
}
function ownJouzu() {
  if (process.platform === 'win32') return join(process.env.LOCALAPPDATA ?? '', 'Shisa.ai', 'JouzuDesktop', 'data');
  if (process.platform === 'darwin') return join(process.env.HOME ?? '', 'Library', 'Application Support', 'Shisa.ai', 'JouzuDesktop');
  return join(process.env.XDG_DATA_HOME ?? join(process.env.HOME ?? '', '.local', 'share'), 'Shisa.ai', 'JouzuDesktop');
}
async function buildSeed() {
  const seed = join(out, 'seed');
  if (existsSync(join(seed, 'seed.json'))) return { seed, note: 'kept from the earlier start of this run' };
  const folder = join(out, 'seed-build');
  const temp = caseTemp(folder);
  port += 2;
  const env = { ...process.env, ABN_SEED_BUILD: seed, ABN_WORLD: 'new-user', ABN_OUT: folder, ABN_PORT: String(port), TEMP: temp, TMP: temp, TMPDIR: temp };
  delete env.ABN_MANAGED; delete env.ABN_APP_SEED;
  const child = spawn(process.execPath, [exam], { env, cwd: resolve(here, '..', '..'), stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32', windowsHide: true });
  let text = '';
  child.stdout.on('data', chunk => { text += chunk; });
  child.stderr.on('data', chunk => { text += chunk; });
  const code = await new Promise(resolveCode => {
    const timer = setTimeout(() => killTree(child), timeoutMs + 15 * 60_000);
    child.on('error', error => { text += `\n${error.stack}`; clearTimeout(timer); resolveCode(null); });
    child.on('exit', exitCode => { clearTimeout(timer); resolveCode(exitCode); });
  });
  writeFileSync(join(folder, 'exam.log'), text);
  killList(processesUnder(temp));
  await keepAndDelete(temp, folder);
  if (code !== 0 || !existsSync(join(seed, 'seed.json'))) return { seed: null, note: `the seed could not be built (exit ${code}): ${text.trim().split('\n').pop() ?? ''}` };
  return { seed, note: text.trim().split('\n').pop() };
}
if (packaged && queue.some(item => item.world !== 'new-user')) {
  const built = await buildSeed();
  console.log(`seed: ${built.note}`);
  if (built.seed) { process.env.ABN_MANAGED = built.seed; process.env.ABN_APP_SEED = built.seed; }
  else { delete process.env.ABN_MANAGED; delete process.env.ABN_APP_SEED; }
  const meta = JSON.parse(readFileSync(join(out, 'run.json'), 'utf8'));
  meta.seed = { built: Boolean(built.seed), note: built.note };
  writeFileSync(join(out, 'run.json'), `${JSON.stringify(meta, null, 2)}\n`);
}

// ---- First pass: every case once, whatever happens. ----
const done = readResults(out);
const have = (item, phase, attempt) => done.some(r => r.case === item.name && r.language === item.language && r.phase === phase && (phase === 'first' || r.attempt === attempt));
for (const [index, item] of queue.entries()) {
  if (have(item, 'first', 1)) continue;
  if (!checkDisk()) break;
  console.log(`--- ${index + 1}/${queue.length}`);
  done.push(await runOnce(item, 'first', 1));
}

// ---- Re-runs: only after the whole pass, for every FAIL and ERROR. ----
for (const item of queue) {
  const first = done.find(r => r.case === item.name && r.language === item.language && r.phase === 'first');
  if (!first || !['FAIL', 'ERROR'].includes(first.status)) continue;
  for (let attempt = 1; attempt <= reruns; attempt += 1) {
    if (have(item, 'rerun', attempt)) continue;
    if (!checkDisk()) break;
    done.push(await runOnce(item, 'rerun', attempt));
  }
}

const meta = JSON.parse(readFileSync(join(out, 'run.json'), 'utf8'));
meta.finishedAt = new Date().toISOString();
writeFileSync(join(out, 'run.json'), `${JSON.stringify(meta, null, 2)}\n`);
// The report is written by its own script so it can be written again later (with
// acceptance records, or after filing) without running anything.
// It reads the version, plan and baseline from run.json.
const reportArgs = [join(here, 'report.mjs'), '--out', out];
try { execFileSync(process.execPath, reportArgs, { stdio: 'inherit' }); } catch { console.log('report.mjs failed; results.jsonl holds every result'); }
// Every product FAIL is filed as a GitHub issue now, deduplicated (file-issues.mjs), and the
// report is written again with the issue numbers. --no-issues (or the selftest) turns it off.
let issuesFiled = true;
if (!('no-issues' in args) && !process.env.RUN_SELFTEST) {
  try { execFileSync(process.execPath, [join(here, 'file-issues.mjs'), '--out', out, '--repo', plan.issueRepo ?? 'shisa-ai/jouzu-desktop', '--qa-repo', plan.qaRepo ?? 'shisa-ai/jouzu-desktop-qa'], { stdio: 'inherit' }); }
  catch { issuesFiled = false; console.error(`*** Some FAILs were not filed as issues: see ${join(out, 'issue-actions.json')} ***`); }
  try { execFileSync(process.execPath, reportArgs, { stdio: 'inherit' }); } catch { /* written above */ }
}
if (stoppedFor) {
  console.error(`*** RUN STOPPED EARLY: ${stoppedFor}. Cases not started are NOT RUN in ${join(out, 'report.md')}. ***`);
  process.exit(3);
}
console.log(`All ${queue.length} cases ran. Results: ${join(out, 'report.md')}`);
process.exit(issuesFiled ? 0 : 4);
