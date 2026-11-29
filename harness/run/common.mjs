import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const slug = text => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

/**
 * The machine roles a run may name (#25): the requirements a machine meets, never which machine
 * it is. A role is posted on GitHub with the results, so a machine's own name never is. Any
 * machine that meets a role's requirements may run it, and every role has a CI workflow
 * (docs/QA.md 6.1). `needs` are the inputs the runner checks before anything runs.
 */
export const ROLE_REQUIREMENTS = {
  'windows-clean': {
    platform: 'windows',
    account: 'a normal user (not an administrator) with no Jouzu Desktop of its own',
    needs: [],
    runs: 'every Windows case; the UPD cases also need the earlier installers (ABN_UPDATE_FROM_RELEASE, ABN_UPDATE_FROM_RC), else they record ERROR',
    ci: '.github/workflows/windows-run.yml (role: windows-clean)',
  },
  'windows-upgrade': {
    platform: 'windows',
    account: 'a normal user (not an administrator) with no Jouzu Desktop of its own',
    needs: ['ABN_UPDATE_FROM_RELEASE', 'ABN_UPDATE_FROM_RC', 'ABN_UPDATE_TO'],
    runs: 'only the update cases (world installed-app): each installs the earlier version into a throwaway folder and updates it in the app',
    ci: '.github/workflows/windows-run.yml (role: windows-upgrade)',
  },
  'linux-clean': {
    platform: 'linux',
    account: 'a normal user (not root) with no Jouzu Desktop of its own; xvfb, dbus and webkit2gtk-driver installed',
    needs: [],
    runs: 'every Linux case',
    ci: '.github/workflows/linux-run.yml',
  },
  'macos-clean': {
    platform: 'macos',
    account: 'a normal user (not root) with no Jouzu Desktop of its own',
    needs: [],
    runs: 'every macOS case',
    ci: '.github/workflows/macos-run.yml',
  },
};
export const ROLES = Object.keys(ROLE_REQUIREMENTS);
/** The worlds a role runs, or null for every world. */
export const roleWorlds = role => role === 'windows-upgrade' ? ['installed-app'] : null;
/** The --role of a run, checked against ROLES (the runner's self-test may use 'selftest'). Exits when it is not one. */
export function roleOf(args) {
  const role = args.role;
  if (ROLES.includes(role) || (process.env.RUN_SELFTEST && role === 'selftest')) return role;
  console.error(`--role must be one of ${ROLES.join(', ')} (got ${role === undefined ? 'nothing' : JSON.stringify(role)})`);
  process.exit(2);
}
/** What this machine lacks for the role: [] when it meets the role's checkable requirements. */
export function roleProblems(role, env = process.env, platform = platformName()) {
  const want = ROLE_REQUIREMENTS[role];
  if (!want) return [];
  const problems = [];
  if (want.platform !== platform) problems.push(`role ${role} is a ${want.platform} machine; this one is ${platform}`);
  for (const name of want.needs) if (!env[name]) problems.push(`role ${role} needs ${name}`);
  return problems;
}

/** The severity labels in the product repository, by level (docs/QA.md 8.3). */
export const SEVERITY_LABELS = { S1: 'severity: critical', S2: 'severity: high', S3: 'severity: medium', S4: 'severity: low' };
const MAIN_SCENARIOS = ['U1', 'U2', 'U4', 'U5'];
/**
 * QA's first guess at a failing case's severity, put on the issue when it is opened
 * (docs/QA.md 8.3). Development may change it during root-cause analysis, with the product
 * owner. In order: the case's own `severity` in the catalog; S1 for security; S2 for a smoke
 * case or a high-priority case of a main scenario (U1, U2, U4, U5); S3 otherwise.
 */
export function guessSeverity(entry) {
  if (entry?.severity && SEVERITY_LABELS[entry.severity]) return entry.severity;
  if (entry?.type === 'security' || entry?.scenario === 'U12') return 'S1';
  if (entry?.suite === 'smoke' || (MAIN_SCENARIOS.includes(entry?.scenario) && entry?.priority === 'high')) return 'S2';
  return 'S3';
}
/** The most severe of several guesses (S1 is the most severe). */
export const mostSevere = levels => levels.filter(Boolean).sort()[0] ?? 'S3';

/** The CI run this happens in, when it does: a link people can open (evidence, #24). */
export function ciRun() {
  const { GITHUB_SERVER_URL: server, GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: id, GITHUB_RUN_ATTEMPT: attempt } = process.env;
  return server && repo && id ? { id: `${id}${attempt && attempt !== '1' ? `.${attempt}` : ''}`, url: `${server}/${repo}/actions/runs/${id}` } : null;
}

export function platformName() {
  return process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux';
}

/** Every record in <out>/results.jsonl (suite runs and acceptance records), oldest first. */
export function readResults(out) {
  const file = join(out, 'results.jsonl');
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
}

/**
 * A baseline: the recorded results of an earlier version on the same platform, one line per
 * case ID ("PASS [en] CHAT-001", "FAIL [ja] RT-003: <problems>"; without a language tag the
 * line holds for every language). Re-run lines are ignored. Returns Map("<lang>\t<id>" -> status).
 */
export function readBaseline(file) {
  // One line per case: "PASS [en] CHAT-001" or "FAIL [ja] RT-003: what failed". Keyed by case ID.
  const map = new Map();
  if (!file) return map;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^(PASS|FAIL|SKIP|ERROR)\s+(?:\[([\w-]+)\]\s+)?([A-Z]+-\d+)\b/);
    if (!m || /\(re-run \d+\)/.test(line)) continue;
    const [, status, language, id] = m;
    map.set(`${language ?? '*'}\t${id}`, status);
  }
  return map;
}
export function baselineOf(map, language, id) {
  return map.get(`${language}\t${id}`) ?? map.get(`*\t${id}`) ?? null;
}

/** What the two results say together. A fact for the report; it never decides anything. */
export function comparison(base, now, hasBaseline) {
  if (!hasBaseline) return 'N/A: no release on this platform';
  if (!base) return 'no baseline record';
  if (base === 'SKIP' || now === 'SKIP') return '-';
  const bad = status => status === 'FAIL' || status === 'ERROR';
  if (base === 'PASS' && bad(now)) return 'REGRESSION';
  if (bad(base) && bad(now)) return 'also fails in baseline';
  if (bad(base) && now === 'PASS') return 'fixed since baseline';
  return 'same';
}
