import { chromium } from '@playwright/test';
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startFixtureServer } from './fixture-server.mjs';
import { startNetworkSwitch } from './network-switch.mjs';
import { endGroup, quitApp, startApp } from './app-window.mjs';
import { appProcesses, endAppProcesses, installedVersion, installInto, restoreKeys, restorePending, saveKeys, startInstalled, uninstallFrom, updatePaths } from './update-world.mjs';

// The abnormal-path exam: e2e/abnormal-playbook.mjs on a throwaway home, with a world the
// playbook can break and repair (provider faults, runtime kills, a slow runtime start, a
// frozen app, bad files). It never touches a user's data folder and only ever stops
// processes it started itself.
//
// The world a case needs (ABN_WORLD, set per case by the runner from the case's own list entry):
//   (empty)          a person who uses Jouzu: the fixture model saved, old sessions, the runtime linked
//   new-user         nothing prepared: no runtime, model, settings or sessions; the host is laid out as
//                    an installation and installs its runtime itself (needs the network, as a person's
//                    first run does; the machine's proxy and CA settings are passed on)
//   new-user-offline as new-user, and the app's system proxy is the world's network switch
//                    (network-switch.mjs), blocked when the app starts: the internet is cut and
//                    loopback stays direct. POST /network {blocked} opens or cuts it (INST-006).
//   new-user-deep    as new-user, in a world folder the runner made deep on purpose (INST-007)
//   shisa-stand-in   as empty, and JOUZU_SHISA_PLATFORM_URL points Shisa.AI sign-in at the fixture's stand-in
// Three ways to run it:
//   Installed app, as a person starts it (release acceptance, Windows):
//     ABN_SHELL    the installed "Jouzu Desktop.exe"; it runs with its own LOCALAPPDATA, so
//                  its data folder, WebView profile and host files are all throwaway.
//                  Windows lets one Jouzu Desktop run at a time: if the person's own app is
//                  open the exam stops and says so; it never closes it.
//     ABN_MANAGED  as below
//   Installed package's host and UI in a test browser (no app window):
//     ABN_INSTALL  the installed app folder (holds jouzu-host.exe or resources\host\)
//     ABN_MANAGED  a seed folder: runtime/, app/ and bin/ that the package under test installed
//                  (the suite runner builds it once per run, ABN_SEED_BUILD below); linked read-only.
//                  Never the account's own %LOCALAPPDATA%\Shisa.ai\JouzuDesktop: the exam refuses it
//   Source build (development):
//     ABN_HOST     a built jouzu-host
//     ABN_DIST     the built UI
//     ABN_RUNTIME_APP  a folder with the runtime's bootstrap.mjs (node_modules/jouzu)
//     ABN_UNIX_LAYOUT  macOS/Linux: run the runtime as an installation there does, from
//                  <home>/runtime/node/bin/node and <home>/app, without --runtime (#181)
// Common:
//   ABN_APP      macOS/Linux: the installed app's executable (/usr/bin/jouzu-desktop, the AppImage,
//                or ".../Jouzu Desktop.app/Contents/MacOS/Jouzu Desktop"). Cases of the installed-package
//                world start it on throwaway homes of their own through /app/* (app-window.mjs).
//   ABN_APP_SEED a seed folder of that same app (as ABN_MANAGED); cases that are not about the
//                first run link it in so the app starts without downloading
//   ABN_SEED_BUILD=<folder>  build a seed: start the package on an empty home (ABN_WORLD=new-user for
//                ABN_SHELL/ABN_INSTALL), wait for its first-run installation, keep runtime/, app/, bin/
//   ABN_EXTENSIONS the desktop extensions folder to install into the throwaway home (source build or unpacked package)
//   ABN_LANGS    interface languages to run, comma separated (default en,ja)
//   ABN_ONLY     run only the cases whose names contain this text (several: separate with |)
//   ABN_OUT      report folder (default ./abnormal-exam-<time>)
//   ABN_PLAYBOOK the playbook in e2e/ to run in this world (default abnormal-playbook.mjs;
//                ui-states.mjs records every screen and state for a UI audit, no pass/fail)
const here = import.meta.dirname;
const launcher = resolve(here, '..');
const out = resolve(process.env.ABN_OUT ?? `abnormal-exam-${new Date().toISOString().replace(/[:.]/g, '-')}`);
mkdirSync(out, { recursive: true });
const windows = process.platform === 'win32';
// The kind of world a case needs: '' (a person who uses Jouzu: the fixture model, old sessions),
// 'new-user' (nothing prepared), or 'shisa-stand-in' (as '' and Shisa.AI sign-in goes to the fixture's stand-in).
const offlineWorld = process.env.ABN_WORLD === 'new-user-offline';
// 'new-user-deep': as new-user, in a world the runner put deep on purpose (INST-007, long paths).
const deepWorld = process.env.ABN_WORLD === 'new-user-deep';
const newUser = process.env.ABN_WORLD === 'new-user' || offlineWorld || deepWorld;
// The network switch of a new-user-offline world, while its language runs.
let networkNow = null;
const shisaStandIn = process.env.ABN_WORLD === 'shisa-stand-in';
// 'installed-app' (Windows): the earlier version installed into a throwaway folder and updated in the app (update-world.mjs).
const updateWorld = process.env.ABN_WORLD === 'installed-app' && windows;
let fixturePortNow = null;
const children = new Set();
// Process groups of installed apps started through /app/start; all are ended when the exam ends.
const appGroups = new Set();
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** The account's own Jouzu Desktop folder (a person's installation, when there is one). Never used by a case. */
function ownJouzu() {
  if (windows) return join(process.env.LOCALAPPDATA ?? '', 'Shisa.ai', 'JouzuDesktop');
  if (process.platform === 'darwin') return join(process.env.HOME ?? '', 'Library', 'Application Support', 'Shisa.ai', 'JouzuDesktop');
  return join(process.env.XDG_DATA_HOME ?? join(process.env.HOME ?? '', '.local', 'share'), 'Shisa.ai', 'JouzuDesktop');
}
/** A seed folder (runtime/, app/, bin/ installed by the package under test), never the account's own installation.
 *  Not needed in the new-user world, which installs its own; the suite runner builds one per run (ABN_SEED_BUILD). */
function seedFolder(name) {
  const value = process.env[name];
  if (!value) {
    if (newUser || process.env.ABN_SEED_BUILD) return null;
    throw new Error(`${name} is not set: give the seed folder the suite runner builds for the package under test (it is never the machine's own installation)`);
  }
  const folder = resolve(value);
  const own = resolve(ownJouzu());
  if (folder.toLowerCase() === own.toLowerCase() || folder.toLowerCase().startsWith(`${own.toLowerCase()}${windows ? '\\' : '/'}`)) throw new Error(`${name} is the account's own Jouzu Desktop folder (${own}); the exam never uses it. Give the seed the suite runner builds.`);
  return folder;
}

function installed() {
  if (process.env.ABN_SHELL) {
    const managed = seedFolder('ABN_MANAGED');
    if (!existsSync(process.env.ABN_SHELL)) throw new Error(`No app at ${process.env.ABN_SHELL}`);
    return { shell: process.env.ABN_SHELL, managed };
  }
  const install = process.env.ABN_INSTALL;
  if (!install) return null;
  const managed = seedFolder('ABN_MANAGED');
  const host = [join(install, 'jouzu-host.exe'), join(install, 'resources', 'host', 'jouzu-host.exe'), join(install, 'host', 'jouzu-host.exe')].find(existsSync);
  const dist = [join(install, 'dist'), join(install, 'resources', 'dist'), join(install, '_up_', 'dist')].find(path => existsSync(join(path, 'index.html')));
  if (!host || !dist) throw new Error(`No host or UI found in ${install}`);
  return { install, managed, host, dist };
}

/** A throwaway root: the host's home, its data folder, a workspace, the runtime linked in. */
function makeRoot(fixturePort, pkg, at = null) {
  const root = at?.root ?? mkdtempSync(join(tmpdir(), process.platform === 'win32' ? 'w' : 'jouzu-abnormal-'));
  if (newUser) {
    // ABN_WORLD=new-user: a person who never used Jouzu. Nothing is prepared: no runtime, no
    // model, no settings, no sessions. The app installs its runtime itself (INST-001).
    const home = pkg?.shell ? join(root, 'localappdata', 'Shisa.ai', 'JouzuDesktop') : join(root, 'home');
    const data = join(home, 'data');
    const workspace = join(root, 'workspace');
    for (const dir of [home, workspace]) mkdirSync(dir, { recursive: true });
    writeFileSync(join(root, 'runtime-delay.json'), '{"ms":0}');
    return { root, home, data, workspace };
  }
  // The app keeps its files in %LOCALAPPDATA%\Shisa.ai\JouzuDesktop; the exam gives it its own
  // (the update world: its throwaway profile's LOCALAPPDATA).
  const home = at?.home ?? (pkg?.shell ? join(root, 'localappdata', 'Shisa.ai', 'JouzuDesktop') : join(root, 'home'));
  const data = join(home, 'data');
  const workspace = join(root, 'workspace');
  for (const dir of [home, join(data, 'agent'), workspace]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(workspace, 'README.md'), '# Abnormal path workspace\n');
  if (pkg && !at) {
    for (const part of ['runtime', 'app', 'bin']) {
      if (existsSync(join(pkg.managed, part))) symlinkSync(join(pkg.managed, part), join(home, part), 'junction');
    }
  }
  // The fixture provider as a saved provider: the only model this home has.
  writeFileSync(join(data, 'agent', 'models.json'), JSON.stringify({
    providers: {
      fixture: {
        baseUrl: `http://127.0.0.1:${fixturePort}/v1`, api: 'openai-completions', apiKey: '$FIXTURE_SECRET',
        models: [
          { id: 'deterministic', name: 'Fixture model', reasoning: false, input: ['text', 'image'], contextWindow: 32000, maxTokens: 1024 },
          { id: 'second', name: 'Fixture second model', reasoning: false, input: ['text'], contextWindow: 32000, maxTokens: 1024 },
        ],
      },
      // A second custom connection, as a person adds one in Settings: it can be removed (#171).
      extra: {
        baseUrl: `http://127.0.0.1:${fixturePort}/v1`, api: 'openai-completions', apiKey: '$FIXTURE_SECRET',
        models: [{ id: 'extra-model', name: 'Extra model', reasoning: false, input: ['text'], contextWindow: 32000, maxTokens: 1024 }],
      },
    },
  }, null, 2));
  // A packaged install writes the desktop extensions into the runtime's agent folder; a source
  // build or an unpacked package does not, so they are copied in (ABN_EXTENSIONS = the package's
  // packaging/desktop/extensions folder). Without them the image tool's refresh reaches the model.
  if (process.env.ABN_EXTENSIONS) cpSync(resolve(process.env.ABN_EXTENSIONS), join(data, 'agent', 'extensions'), { recursive: true });
  writeFileSync(join(data, 'agent', 'settings.json'), JSON.stringify({ defaultProvider: 'fixture', defaultModel: 'deterministic' }, null, 2));
  writeFileSync(join(root, 'runtime-delay.json'), '{"ms":0}');
  writeOldSessions(data, workspace);
  return { root, home, data, workspace };
}

/**
 * Saved sessions as earlier versions and accidents leave them: an older format, a file
 * cut off mid-line (power loss), an entry type this version does not know, an empty
 * file, and a session whose folder was deleted. The playbook opens them.
 */
function writeOldSessions(data, workspace) {
  const directory = join(data, 'state', 'sessions');
  mkdirSync(directory, { recursive: true });
  const at = minute => `2026-01-0${minute}T00:00:00.000Z`;
  const user = (text, minute) => JSON.stringify({ type: 'message', timestamp: at(minute), message: { role: 'user', content: [{ type: 'text', text }] } });
  const reply = (text, minute) => JSON.stringify({ type: 'message', timestamp: at(minute), message: { role: 'assistant', content: [{ type: 'text', text }], stopReason: 'stop' } });
  const write = (name, lines) => writeFileSync(join(directory, `${at(name[0]).replace(/[:.]/g, '-')}_${name}.jsonl`), lines.join('\n') + (lines.length ? '\n' : ''));
  write('1-older-version', [
    JSON.stringify({ type: 'session', version: 1, id: 'older-version', timestamp: at(1), cwd: workspace }),
    JSON.stringify({ type: 'message', timestamp: at(1), message: { role: 'user', content: 'Session from an older version' } }),
    JSON.stringify({ type: 'message', timestamp: at(1), message: { role: 'assistant', content: 'An answer written by an older version.' } }),
  ]);
  write('2-half-written', [
    JSON.stringify({ type: 'session', version: 3, id: 'half-written', timestamp: at(2), cwd: workspace }),
    user('Half written session', 2),
    reply('The last line of this file was cut off.', 2),
    '{"type":"message","timestamp":"2026-01-02T00:00:01.000Z","message":{"role":"assistant","content":[{"type":"text","text":"cut of',
  ]);
  write('3-unknown-entry', [
    JSON.stringify({ type: 'session', version: 3, id: 'unknown-entry', timestamp: at(3), cwd: workspace }),
    user('Session with an unknown entry', 3),
    JSON.stringify({ type: 'entry_from_a_future_version', timestamp: at(3), data: { anything: true } }),
    reply('An answer after an unknown entry.', 3),
  ]);
  write('4-empty', []);
  write('5-folder-deleted', [
    JSON.stringify({ type: 'session', version: 3, id: 'folder-deleted', timestamp: at(5), cwd: join(dirname(workspace), 'deleted-folder') }),
    user('Session whose folder was deleted', 5),
    reply('This folder no longer exists.', 5),
  ]);
}

/** Only what a person's machine would give the app: no keys or tokens of this machine. */
function cleanEnv(root, extra) {
  const keep = ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'windir', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS',
    // The machine's network settings, as a person's machine gives them to every app.
    'HTTPS_PROXY', 'https_proxy', 'NO_PROXY', 'no_proxy', 'SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS'];
  const env = {};
  for (const name of keep) if (process.env[name] !== undefined) env[name] = process.env[name];
  return {
    ...env,
    HOME: root, USERPROFILE: root, LOCALAPPDATA: join(root, 'localappdata'), APPDATA: join(root, 'appdata'),
    NODE_OPTIONS: `--import=${pathToFileURL(join(here, 'runtime-delay.mjs')).href}`,
    // The fixture provider's key comes from the environment, as a person's own variable
    // would: a change in Settings > Environment must reach open sessions (#173).
    FIXTURE_SECRET: 'fixture-key',
    JOUZU_E2E_RUNTIME_DELAY: join(root, 'runtime-delay.json'),
    // The address switch the runtime has for Shisa.AI sign-in, pointed at the fixture's stand-in (SIGN-001).
    ...(shisaStandIn && fixturePortNow ? { JOUZU_SHISA_PLATFORM_URL: `http://127.0.0.1:${fixturePortNow}/shisa` } : {}),
    // new-user-offline: the world's network switch is the app's system proxy (INST-006).
    ...(networkNow ? networkNow.env : {}),
    ...extra,
  };
}

/**
 * The runtime folder the world gives the host: ABN_RUNTIME_APP, with its bootstrap.mjs first
 * loading runtime-delay.mjs. The host does not pass NODE_OPTIONS on to a runtime, so the
 * delay (a runtime slow to start, #275) has to be in the runtime's own entry. Everything else
 * is the real folder: its directories linked, its files copied, the real bootstrap imported.
 */
function runtimeApp(root) {
  const real = resolve(process.env.ABN_RUNTIME_APP);
  const app = join(root, 'runtime-app');
  if (existsSync(join(app, 'bootstrap.mjs'))) return app;
  mkdirSync(app, { recursive: true });
  for (const name of readdirSync(real)) {
    if (name === 'bootstrap.mjs') continue;
    const from = join(real, name);
    if (statSync(from).isDirectory()) symlinkSync(from, join(app, name), 'junction'); else cpSync(from, join(app, name));
  }
  writeFileSync(join(app, 'bootstrap.mjs'), [
    '// Test-only (abnormal-exam.mjs): hold the runtime at its start as the exam asks, then run the real bootstrap.',
    `await import(${JSON.stringify(pathToFileURL(join(here, 'runtime-delay.mjs')).href)});`,
    `await import(${JSON.stringify(pathToFileURL(join(real, 'bootstrap.mjs')).href)});`,
    '',
  ].join('\n'));
  return app;
}
/** A source build's stand-in for the installation: its app/ is the runtime folder, so the configuration service runs. */
function sourceInstall(root) {
  const install = join(root, 'install');
  if (!existsSync(join(install, 'app'))) { mkdirSync(install, { recursive: true }); symlinkSync(runtimeApp(root), join(install, 'app'), 'junction'); }
  return install;
}

/** The installed app as a person starts it; the host is its child. */
function startShell(stack, port) {
  const { pkg, paths } = stack;
  // USERPROFILE is the exam root too, and WebView2 opens no debugging port when that
  // profile has no AppData\Local, so give it the folders a real profile has.
  for (const dir of ['localappdata', 'appdata', join('AppData', 'Local'), join('AppData', 'Roaming')]) mkdirSync(join(paths.root, dir), { recursive: true });
  const env = cleanEnv(paths.root, { WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` });
  const child = spawn(pkg.shell, [], { env, cwd: paths.workspace, stdio: 'ignore', detached: false });
  children.add(child);
  child.on('exit', () => children.delete(child));
  stack.shell = child;
}
async function shellHost(stack, timeout = 60_000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    if (stack.shell.exitCode !== null) throw new Error('Jouzu Desktop exited at once: another Jouzu Desktop is probably open on this computer. Close it to run the installed-app exam (the exam never closes it).');
    const host = descendants(stack.shell.pid).find(row => /jouzu-host/i.test(row.name));
    // The app reads the host's token itself; the exam only needs the host's process.
    if (host && existsSync(join(stack.paths.home, 'host.json'))) { stack.host = { pid: host.pid }; return; }
    await sleep(500);
  }
  throw new Error('The installed app did not start its host within 60 s');
}

function startHost(stack) {
  const { pkg, paths } = stack;
  // stack.managed: the source build runs its runtime as an installation does, from <home>\app
  // and a Node it is given, so the runtime's files can go missing and come back (#87).
  // A new user's host is laid out as an installation is and given no runtime: it installs one (INST-001).
  const args = pkg || newUser
    ? ['--dist', pkg ? pkg.dist : resolve(process.env.ABN_DIST), '--home', paths.home, '--runtime-home', paths.data, '--install', paths.home]
    : stack.managed
      ? ['--dist', resolve(process.env.ABN_DIST), '--home', paths.home, '--runtime-home', paths.data, '--install', sourceInstall(paths.root)]
      : process.env.ABN_UNIX_LAYOUT
        // An installation's layout on macOS/Linux (#181): <install>/runtime/node/bin/node and <install>/app; no --runtime.
        ? (() => { const install = sourceInstall(paths.root); const bin = join(paths.home, 'runtime', 'node', 'bin'); if (!existsSync(join(paths.home, 'app'))) symlinkSync(runtimeApp(paths.root), join(paths.home, 'app')); if (!existsSync(join(bin, 'node'))) { mkdirSync(bin, { recursive: true }); symlinkSync(process.execPath, join(bin, 'node')); } return ['--dist', resolve(process.env.ABN_DIST), '--home', paths.home, '--runtime-home', paths.data, '--install', install]; })()
      : ['--dist', resolve(process.env.ABN_DIST), '--home', paths.home, '--runtime-home', paths.data, '--install', sourceInstall(paths.root),
        '--runtime', process.execPath, '--runtime-arg', join(runtimeApp(paths.root), 'bootstrap.mjs'), '--runtime-arg', '--mode', '--runtime-arg', 'rpc'];
  for (const dir of ['localappdata', 'appdata']) mkdirSync(join(paths.root, dir), { recursive: true });
  try { rmSync(join(paths.home, 'host.json')); } catch { /* first start */ }
  const env = cleanEnv(paths.root, !pkg && !newUser && stack.managed ? { JOUZU_HOST_NODE: process.execPath } : {});
  const child = spawn(pkg ? pkg.host : resolve(process.env.ABN_HOST), args, { env, cwd: paths.workspace, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  children.add(child);
  child.on('exit', () => children.delete(child));
  stack.host = child;
  // Since #130 the host gives its port and token only to its starter, on its first output
  // line; host.json no longer has the token. Older hosts have it there.
  stack.ready = null;
  let text = '';
  child.stdout.on('data', chunk => {
    if (stack.ready) return;
    text += chunk;
    const end = text.indexOf('\n');
    if (end < 0) return;
    try { stack.ready = JSON.parse(text.slice(0, end)); } catch { stack.ready = {}; }
  });
}

async function hostInfo(stack, timeout = 30_000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    if (stack.ready?.token && stack.ready?.port) return stack.ready;
    try {
      const file = JSON.parse(readFileSync(join(stack.paths.home, 'host.json'), 'utf8'));
      if (file.token && file.port) return file;
    } catch { /* not yet */ }
    if (stack.host?.exitCode != null) throw new Error(`The host exited (${stack.host.exitCode}) before it was ready`);
    await sleep(200);
  }
  throw new Error('The host did not start');
}

// ---- Processes: only descendants of the host this exam started. ----
function processTable() {
  if (windows) {
    const text = execFileSync('powershell.exe', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId)|$($_.ParentProcessId)|$($_.Name)|$($_.CommandLine)" }'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    return text.trim().split(/\r?\n/).map(line => { const [pid, ppid, name, ...args] = line.trim().split('|'); return { pid: Number(pid), ppid: Number(ppid), name, args: args.join('|') }; });
  }
  if (process.platform === 'darwin') {
    // macOS has no /proc: one ps for pid, parent and short name (ucomm), one for full command lines.
    const ps = format => execFileSync('ps', ['-axww', '-o', format], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\n');
    const args = new Map();
    for (const line of ps('pid=,args=')) { const m = line.match(/^\s*(\d+)\s(.*)$/); if (m) args.set(Number(m[1]), m[2].trim()); }
    return ps('pid=,ppid=,ucomm=').flatMap(line => {
      const m = line.match(/^\s*(\d+)\s+(\d+)\s+(.*)$/);
      if (!m) return [];
      const commandLine = args.get(Number(m[1])) ?? '';
      // A runtime renames itself "jouzu": on macOS that changes its command line, not its ucomm.
      return [{ pid: Number(m[1]), ppid: Number(m[2]), name: /^jouzu\b/.test(commandLine) ? 'jouzu' : m[3].trim(), args: commandLine }];
    });
  }
  return readdirSync('/proc').filter(name => /^\d+$/.test(name)).flatMap(pid => {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
      const ppid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
      const args = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').join(' ');
      return [{ pid: Number(pid), ppid, name: stat.slice(stat.indexOf('(') + 1, stat.lastIndexOf(')')), args }];
    } catch { return []; }
  });
}
function descendants(rootPid) {
  const table = processTable();
  const found = [];
  let frontier = [rootPid];
  while (frontier.length) {
    const next = table.filter(row => frontier.includes(row.ppid));
    found.push(...next);
    frontier = next.map(row => row.pid);
  }
  return found;
}
/**
 * Runtime processes: the host's own children that run Jouzu in RPC mode. A runtime renames
 * its process to "jouzu" (Linux), so the name is enough there; on Windows it is node.exe
 * and its command line says rpc. Helpers such as the configuration service are not runtimes.
 */
/** The host's open handles (files, sockets, pipes): /proc on Linux, lsof on macOS, the process's HandleCount on Windows. */
function handleCount(pid) {
  try {
    if (windows) return Number(execFileSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Process -Id ${pid}).HandleCount`], { encoding: 'utf8' }).trim());
    if (process.platform === 'darwin') return execFileSync('lsof', ['-p', String(pid)], { encoding: 'utf8' }).trim().split('\n').length - 1;
    return readdirSync(`/proc/${pid}/fd`).length;
  } catch { return null; }
}
function runtimes(hostPid) {
  return processTable().filter(row => row.ppid === hostPid && (/^jouzu$/.test(row.name) || (/node/i.test(row.name) && /\brpc\b/.test(row.args))));
}
function kill(pid) { return killAll([pid]).length === 1; }
/**
 * Kill these processes at the same moment. One by one took about 2 s on Windows, and the
 * host meanwhile moved the session onto a warm runtime that was also on the list: one
 * "kill" became a crash loop. Returns the ids that are gone afterwards.
 */
function killAll(pids) {
  if (!pids.length) return [];
  if (windows) {
    try { execFileSync('taskkill.exe', [...pids.flatMap(pid => ['/PID', String(pid)]), '/T', '/F'], { stdio: 'ignore' }); } catch { /* some were gone already */ }
    const alive = new Set(processTable().map(row => row.pid));
    return pids.filter(pid => !alive.has(pid));
  }
  return pids.filter(pid => { try { process.kill(pid, 'SIGKILL'); return true; } catch { return false; } });
}
function suspend(pids, on) {
  if (!pids.length) return;
  if (windows) {
    const script = `Add-Type -Name P -Namespace W -MemberDefinition '[DllImport("ntdll.dll")] public static extern int Nt${on ? 'Suspend' : 'Resume'}Process(System.IntPtr h);'; foreach ($p in @(${pids.join(',')})) { try { [W.P]::Nt${on ? 'Suspend' : 'Resume'}Process((Get-Process -Id $p).Handle) | Out-Null } catch {} }`;
    execFileSync('powershell.exe', ['-NoProfile', '-Command', script], { stdio: 'ignore' });
  } else {
    for (const pid of pids) { try { process.kill(pid, on ? 'SIGSTOP' : 'SIGCONT'); } catch { /* gone */ } }
  }
}

/**
 * The world the playbook may change, over HTTP on 127.0.0.1:
 *   GET  /state                       host and runtime process ids, and whether it is the app window
 *   POST /host/restart {runtime}      the host ends and starts again on the same home; answers the new page URL;
 *                                     runtime "missing" starts it without the runtime's files, "normal" as before
 *   POST /runtime/restore             the runtime's files are put in place while the app runs
 *   POST /runtime/kill {which}        kill the newest runtime, or "all" of them
 *   POST /host/quit {ms}              the person quits: the host is asked to stop; answers what is left, then starts again
 *   POST /runtime/kill-loop {ms}      kill every runtime that appears, for ms
 *   POST /runtime/delay {ms}          later runtime starts wait ms
 *   POST /freeze {ms}                 freeze the host and its runtimes for ms (a computer asleep)
 *   POST /file {path, text|remove|readOnly}  change a file under the home (path relative to it)
 *   GET  /file?path=                  read it back
 *   POST /workspace {name}            make another workspace folder beside the first; answers its path
 *   GET  /list?path=                  the files in a folder under the home (name, size, mtimeMs)
 *   POST /workspace {name, linkTo}    with linkTo: a symlink of that name to the folder linkTo
 * The installed app (ABN_APP, macOS/Linux), on a throwaway home of its own:
 *   POST /app/start {name, seed}      start it as a person does (name: the same name starts it again on the
 *                                     same home; seed: link ABN_APP_SEED's runtime in); answers {managed, window}
 *                                     window: a WebDriver session URL for its window (Linux), or null (macOS)
 *   GET  /app/processes?name=         the app, its host and the host's runtimes
 *   POST /app/end {name, how, ms}     how "quit" (as a person quits) or "kill"; answers what was left after ms
 *   POST /app/file {name, path, remove}  remove a file or folder under its managed folder
 *   GET  /app/file?name=&path=        read one back
 */
function worldServer(stack) {
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', chunk => { body += chunk; });
    request.on('end', async () => {
      const url = new URL(request.url, 'http://x');
      const input = body ? JSON.parse(body) : {};
      const reply = value => response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value));
      try {
        const hostPid = stack.host?.pid ?? null;
        // MCP-001: a local MCP server (fixture-mcp.mjs) added to the runtime's MCP settings as a
        // person's agent writes it (<runtime home>/agent/mcp.json), and stopped again.
        if (url.pathname === '/mcp/add') {
          const file = join(stack.paths.data, 'agent', 'mcp.json');
          mkdirSync(dirname(file), { recursive: true });
          let config = {};
          try { config = JSON.parse(readFileSync(file, 'utf8')); } catch { /* none yet */ }
          // One stop file for every fixture server of the world: /mcp/stop ends them all.
          const stop = join(stack.paths.root, 'mcp-stop');
          rmSync(stop, { force: true });
          config.mcpServers = { ...(config.mcpServers ?? {}), [input.name ?? 'qa-fixture']: { command: process.execPath, args: [join(here, 'fixture-mcp.mjs'), stop, input.tool ?? 'qa_echo'], exposure: 'direct' } };
          writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
          return reply({ path: file, servers: Object.keys(config.mcpServers) });
        }
        if (url.pathname === '/mcp/stop') { writeFileSync(join(stack.paths.root, 'mcp-stop'), 'stop\n'); return reply({ stopped: true }); }
        if (url.pathname === '/network') {
          if (!networkNow) throw new Error('this world has no network switch (ABN_WORLD=new-user-offline)');
          return reply(request.method === 'POST' && input.blocked !== undefined ? networkNow.set(input.blocked) : networkNow.state());
        }
        if (url.pathname === '/state') return reply({ world: offlineWorld ? 'new-user-offline' : deepWorld ? 'new-user-deep' : newUser ? 'new-user' : shisaStandIn ? 'shisa-stand-in' : 'user', proxy: Boolean(process.env.HTTPS_PROXY || process.env.https_proxy), host: hostPid, runtimes: runtimes(hostPid).map(row => row.pid), handles: handleCount(hostPid), home: stack.paths.home, workspace: stack.paths.workspace, shell: Boolean(stack.shell), app: process.env.ABN_APP ? process.platform : null });
        if (url.pathname === '/host/restart') {
          // The app ends and starts again on the same home (#162). Only when the exam started
          // the host itself; the installed app's own window is not restarted here.
          if (stack.shell) return reply({ unsupported: 'installed app window' });
          killAll([hostPid, ...descendants(hostPid).map(row => row.pid)]);
          await sleep(1_000);
          // {runtime: "missing"}: the runtime's files are gone when the app starts (#87).
          const app = join(stack.paths.home, 'app');
          if (input.runtime === 'missing') {
            stack.managed = true;
            if (existsSync(app)) renameSync(app, `${app}.away`);
          } else if (input.runtime === 'normal') {
            stack.managed = false;
            if (existsSync(`${app}.away`) && !existsSync(app)) renameSync(`${app}.away`, app);
          }
          startHost(stack);
          const info = await hostInfo(stack, 30_000);
          return reply({ url: `http://127.0.0.1:${info.port}/?token=${info.token}` });
        }
        if (url.pathname === '/host/quit') {
          // The person quits: the window asks the host to stop (on macOS and Linux it closes the
          // host's input, which ends it as SIGTERM does; on Windows the window's job ends the host
          // and everything it started). Answers what is still running afterwards, then starts
          // the app again on the same home so the case can go on.
          if (stack.shell) return reply({ unsupported: 'installed app window' });
          const before = [hostPid, ...descendants(hostPid).map(row => row.pid)];
          if (windows) killAll(before); else process.kill(hostPid, 'SIGTERM');
          const alive = () => { const table = new Map(processTable().map(row => [row.pid, row])); return before.filter(pid => table.has(pid)).map(pid => ({ pid, name: table.get(pid).name })); };
          const until = Date.now() + (input.ms ?? 15_000);
          let left = alive();
          while (left.length && Date.now() < until) { await sleep(250); left = alive(); }
          const stoppedMs = (input.ms ?? 15_000) - Math.max(0, until - Date.now());
          killAll(left.map(row => row.pid));
          startHost(stack);
          const info = await hostInfo(stack, 30_000);
          return reply({ before: before.length, left, stoppedMs, url: `http://127.0.0.1:${info.port}/?token=${info.token}` });
        }
        if (url.pathname === '/runtime/kill') {
          const list = runtimes(hostPid).sort((a, b) => b.pid - a.pid);
          const chosen = input.which === 'all' ? list : list.slice(0, 1);
          return reply({ killed: killAll(chosen.map(row => row.pid)) });
        }
        if (url.pathname === '/runtime/kill-loop') {
          const until = Date.now() + (input.ms ?? 10_000);
          let killed = 0;
          while (Date.now() < until) { killed += killAll(runtimes(hostPid).map(row => row.pid)).length; await sleep(300); }
          return reply({ killed });
        }
        if (url.pathname === '/runtime/restore') {
          // The runtime's files are put in place while the app runs (a late first-run
          // preparation or a repair, #87).
          const app = join(stack.paths.home, 'app');
          if (existsSync(`${app}.away`)) renameSync(`${app}.away`, app);
          else if (!existsSync(app)) symlinkSync(runtimeApp(stack.paths.root), app, 'junction');
          return reply({ restored: existsSync(join(app, 'bootstrap.mjs')) });
        }
        if (url.pathname === '/runtime/starting') {
          // Runtimes still held in their start (runtime-delay.mjs marks them) and those that have started.
          const marks = join(stack.paths.root, 'runtime-delay.json.starting');
          const held = new Set(existsSync(marks) ? readdirSync(marks).map(Number) : []);
          const list = runtimes(hostPid);
          return reply({ starting: list.filter(row => held.has(row.pid)).length, started: list.filter(row => !held.has(row.pid)).length, held: [...held], runtimes: list.map(row => ({ pid: row.pid, name: row.name })) });
        }
        if (url.pathname === '/runtime/delay') {
          writeFileSync(join(stack.paths.root, 'runtime-delay.json'), JSON.stringify({ ms: input.ms ?? 0 }));
          return reply({ ms: input.ms ?? 0 });
        }
        if (url.pathname === '/freeze') {
          const pids = [hostPid, ...descendants(hostPid).map(row => row.pid)];
          suspend(pids, true);
          await sleep(input.ms ?? 30_000);
          suspend(pids, false);
          return reply({ frozen: pids.length });
        }
        if (url.pathname === '/workspace') {
          // Another folder the person works in, beside the first one (SESS-002).
          const path = join(stack.paths.root, String(input.name ?? 'second-workspace').replace(/[^A-Za-z0-9_-]/g, '-'));
          // A symlink to another folder, as a person makes one (#239).
          if (input.linkTo) { symlinkSync(resolve(input.linkTo), path, windows ? 'junction' : 'dir'); return reply({ path, linkTo: resolve(input.linkTo) }); }
          mkdirSync(path, { recursive: true });
          writeFileSync(join(path, 'README.md'), `# ${input.name ?? 'second workspace'}\n`);
          return reply({ path });
        }
        if (url.pathname === '/list') {
          // The files in a folder under the home, with size and time (release playbook: which session file was written).
          const path = resolve(stack.paths.home, input.path ?? url.searchParams.get('path') ?? '');
          if (!path.startsWith(resolve(stack.paths.home))) throw new Error('outside the home');
          if (!existsSync(path)) return reply({ files: [] });
          return reply({ files: readdirSync(path).map(name => { const info = statSync(join(path, name)); return { name, size: info.size, mtimeMs: info.mtimeMs, dir: info.isDirectory() }; }) });
        }
        if (url.pathname === '/file') {
          const path = resolve(stack.paths.home, input.path ?? url.searchParams.get('path') ?? '');
          if (!path.startsWith(resolve(stack.paths.home))) throw new Error('outside the home');
          if (request.method === 'GET') return reply({ exists: existsSync(path), text: existsSync(path) && statSync(path).isFile() ? readFileSync(path, 'utf8') : null });
          if (input.remove) rmSync(path, { recursive: true, force: true });
          if (input.text !== undefined) { mkdirSync(dirname(path), { recursive: true }); try { chmodSync(path, 0o644); } catch { /* new */ } writeFileSync(path, input.text); }
          if (input.readOnly !== undefined) {
            if (windows) execFileSync('attrib.exe', [input.readOnly ? '+R' : '-R', path], { stdio: 'ignore' });
            else chmodSync(path, input.readOnly ? 0o444 : 0o644);
            // An administrator (root) writes read-only files anyway: say whether it held.
            let writable = true;
            try { const handle = (await import('node:fs')).openSync(path, 'r+'); (await import('node:fs')).closeSync(handle); } catch { writable = false; }
            return reply({ ok: true, effective: input.readOnly ? !writable : writable });
          }
          return reply({ ok: true });
        }
        if (url.pathname.startsWith('/update/')) {
          if (!updateWorld) throw new Error('the update world runs on Windows with ABN_WORLD=installed-app');
          const paths = updatePaths(stack.paths.root);
          // The app's environment: every user folder throwaway, as in the other worlds.
          const appEnv = () => ({ ...cleanEnv(stack.paths.root, {}), HOME: paths.profile, USERPROFILE: paths.profile, LOCALAPPDATA: paths.localappdata, APPDATA: paths.appdata });
          if (url.pathname === '/update/prepare') {
            // The earlier version installed by its own installer into a throwaway folder and used: the fixture model saved, old sessions.
            const installer = { release: process.env.ABN_UPDATE_FROM_RELEASE, rc: process.env.ABN_UPDATE_FROM_RC }[input.from ?? 'release'];
            if (!installer || !existsSync(installer)) throw new Error(`no installer for "${input.from}" (ABN_UPDATE_FROM_${String(input.from ?? 'release').toUpperCase()})`);
            for (const dir of [paths.localappdata, paths.appdata, paths.profile, join(paths.profile, 'AppData', 'Local'), join(paths.profile, 'AppData', 'Roaming')]) mkdirSync(dir, { recursive: true });
            // Only on a clean account: with the account's own installation there, nothing is installed and no entry is touched.
            if (!stack.keys && installedVersion()) throw new Error(`this account has its own Jouzu Desktop (${installedVersion()} in the registry); the update world runs only on a clean account and touched nothing`);
            stack.keys ??= saveKeys(paths.install);
            stack.update = paths;
            const exe = await installInto(installer, paths, appEnv());
            makeRoot(fixturePortNow, { shell: exe }, { root: stack.paths.root, home: paths.managed });
            stack.paths.home = paths.managed;
            stack.paths.data = join(paths.managed, 'data');
            startInstalled(paths, appEnv(), input.port, stack.paths.workspace);
            return reply({ version: installedVersion(), exe, to: process.env.ABN_UPDATE_TO ?? null });
          }
          if (url.pathname === '/update/state') return reply({ version: installedVersion(), processes: appProcesses(paths.install), to: process.env.ABN_UPDATE_TO ?? null });
          if (url.pathname === '/update/files') {
            // The package's own files in the install folder, as relative paths (app, runtime, updates and data are not the package's).
            const files = [];
            const walk = (dir, rel) => {
              for (const name of readdirSync(dir)) {
                if (!rel && ['app', 'runtime', 'updates', 'data'].includes(name.toLowerCase())) continue;
                const full = join(dir, name), path = rel ? `${rel}/${name}` : name;
                if (statSync(full).isDirectory()) walk(full, path); else files.push(path);
                if (files.length >= 5000) return;
              }
            };
            if (existsSync(paths.install)) walk(paths.install, '');
            return reply({ files });
          }
          if (url.pathname === '/update/start') { startInstalled(paths, appEnv(), input.port, stack.paths.workspace); return reply({ ok: true }); }
          if (url.pathname === '/update/quit') { const ended = endAppProcesses(paths.install); return reply({ ended, left: appProcesses(paths.install) }); }
          if (url.pathname === '/update/uninstall') {
            const removed = await uninstallFrom(paths, appEnv());
            return reply({ uninstalled: removed.removed, dataKept: existsSync(join(paths.managed, 'data', 'state', 'sessions')), left: existsSync(paths.managed) ? readdirSync(paths.managed) : [] });
          }
          if (url.pathname === '/update/restore') {
            // The throwaway installation removed and the registry entries put back as they were.
            if (stack.update) await uninstallFrom(stack.update, appEnv());
            restoreKeys(stack.keys);
            stack.update = null; stack.keys = null;
            return reply({ restored: true });
          }
        }
        if (url.pathname.startsWith('/app/')) {
          if (!process.env.ABN_APP) throw new Error('ABN_APP is not set: no installed app to start');
          const name = String(input.name ?? url.searchParams.get('name') ?? 'app').replace(/[^A-Za-z0-9_-]/g, '-');
          stack.apps ??= new Map();
          const started = stack.apps.get(name);
          const processes = () => {
            if (!started) return { app: null, host: null, runtimes: [], all: [] };
            const base = process.env.ABN_APP.split(/[\\/]/).pop().slice(0, 15);
            const tree = descendants(started.group);
            const app = tree.find(row => row.name === base || row.name.startsWith(base.slice(0, 12)));
            const host = tree.find(row => /jouzu-host/.test(row.name));
            return { app: app?.pid ?? null, host: host?.pid ?? null, runtimes: host ? runtimes(host.pid).map(row => row.pid) : [], all: app ? [app.pid, ...descendants(app.pid).map(row => row.pid)] : [] };
          };
          if (url.pathname === '/app/start') {
            if (started) endGroup(started.group);
            const app = await startApp({ executable: process.env.ABN_APP, root: stack.paths.root, env: cleanEnv(stack.paths.root, {}), name, seed: input.seed ? seedFolder('ABN_APP_SEED') : null });
            stack.apps.set(name, app);
            appGroups.add(app.group);
            return reply({ managed: app.managed, window: app.window });
          }
          if (!started) throw new Error(`no app named ${name} was started`);
          if (url.pathname === '/app/processes') return reply(processes());
          if (url.pathname === '/app/end') {
            const now = processes();
            if (!now.app) return reply({ error: 'the app is not running', left: [] });
            const how = input.how === 'kill' ? (process.kill(now.app, 'SIGKILL'), 'SIGKILL') : quitApp(started, now.app);
            const alive = () => { const table = new Map(processTable().map(row => [row.pid, row])); return now.all.filter(pid => table.has(pid)).map(pid => ({ pid, name: table.get(pid).name })); };
            const limit = input.ms ?? 5_000;
            const from = Date.now();
            let left = alive();
            while (left.length && Date.now() - from < limit) { await sleep(200); left = alive(); }
            const stoppedMs = Date.now() - from;
            killAll(left.map(row => row.pid));
            endGroup(started.group);
            return reply({ how, before: now.all.length, left, stoppedMs });
          }
          if (url.pathname === '/app/file') {
            const path = resolve(started.managed, input.path ?? url.searchParams.get('path') ?? '');
            if (!path.startsWith(resolve(started.managed))) throw new Error('outside the app home');
            if (request.method === 'GET') return reply({ exists: existsSync(path), text: existsSync(path) && statSync(path).isFile() ? readFileSync(path, 'utf8') : null });
            if (input.remove) rmSync(path, { recursive: true, force: true });
            return reply({ ok: true, exists: existsSync(path) });
          }
        }
        response.writeHead(404).end();
      } catch (error) {
        response.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ error: String(error?.message ?? error) }));
      }
    });
  });
  return new Promise(resolvePromise => server.listen(0, '127.0.0.1', () => resolvePromise({ server, url: `http://127.0.0.1:${server.address().port}` })));
}

async function openBrowser(info, language, port) {
  const browser = await chromium.launch({ args: [`--remote-debugging-port=${port}`] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const base = `http://127.0.0.1:${info.port}`;
  await context.addInitScript(lang => { localStorage.setItem('jouzu.ui.language', lang); }, language);
  const page = await context.newPage();
  await page.goto(`${base}/?token=${info.token}`);
  return browser;
}

function runPlaybook(env) {
  return new Promise(resolvePromise => {
    const child = spawn(process.execPath, [join(launcher, 'e2e', process.env.ABN_PLAYBOOK ?? 'abnormal-playbook.mjs')], { cwd: launcher, env: { ...process.env, ...env }, stdio: ['ignore', 'ignore', 'inherit'] });
    child.on('exit', code => {
      let result = null;
      try { result = JSON.parse(readFileSync(env.PLAYBOOK_OUT, 'utf8')); } catch { /* none */ }
      resolvePromise({ code, result });
    });
  });
}

const pkg = installed();
if (process.env.ABN_SEED_BUILD) await buildSeed(resolve(process.env.ABN_SEED_BUILD));

/**
 * ABN_SEED_BUILD=<folder>: install the package under test once, as a person's first run does, and keep
 * what it installed (runtime/, app/, bin/) in <folder>. Cases that are not about the first run link it in
 * (ABN_MANAGED, ABN_APP_SEED), so they start without downloading and on the version under test, never on
 * whatever was last installed on the machine. Ready = the app started its warm runtime, which the host
 * does only once its installation is ready.
 */
async function buildSeed(target) {
  const started = Date.now();
  const limit = Number(process.env.ABN_SEED_MINUTES ?? 15) * 60_000;
  const root = mkdtempSync(join(tmpdir(), windows ? 's' : 'jouzu-seed-'));
  let home = null, pids = () => [], stop = () => {}, world = root;
  if (process.env.ABN_APP) {
    const app = await startApp({ executable: process.env.ABN_APP, root, env: cleanEnv(root, {}), name: 'seed' });
    home = app.managed;
    pids = () => descendants(app.group).filter(row => /^jouzu$/.test(row.name) || (/node/i.test(row.name) && /\brpc\b/.test(row.args)));
    stop = () => endGroup(app.group);
  } else if (pkg) {
    if (!newUser) throw new Error('ABN_SEED_BUILD runs in the new-user world (ABN_WORLD=new-user)');
    const stack = { pkg, paths: makeRoot(0, pkg, { root }) };
    if (pkg.shell) { startShell(stack, Number(process.env.ABN_PORT ?? 9240)); await shellHost(stack); } else startHost(stack);
    home = stack.paths.home;
    pids = () => (stack.host ? runtimes(stack.host.pid) : []);
    stop = () => { if (stack.host) kill(stack.host.pid); if (stack.shell) kill(stack.shell.pid); for (const child of children) kill(child.pid); };
  } else throw new Error('ABN_SEED_BUILD needs an installed package (ABN_APP, ABN_SHELL or ABN_INSTALL)');
  let seen = 0;
  while (Date.now() - started < limit && seen < 3) { seen = pids().length ? seen + 1 : 0; await sleep(2_000); }
  stop();
  await sleep(2_000);
  if (seen < 3) { console.error(`the package did not finish its first-run installation within ${limit / 60_000} min (no runtime started)`); process.exit(1); }
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  const parts = ['runtime', 'app', 'bin'].filter(part => existsSync(join(home, part)));
  for (const part of parts) cpSync(join(home, part), join(target, part), { recursive: true, verbatimSymlinks: true });
  writeFileSync(join(target, 'seed.json'), `${JSON.stringify({ builtAt: new Date().toISOString(), ms: Date.now() - started, parts }, null, 2)}\n`);
  // Everything the build started lived under root (and the run's temp folder); only the seed is kept.
  try { rmSync(world, { recursive: true, force: true, maxRetries: 3 }); } catch { /* the runner deletes its temp folder */ }
  console.log(`seed ready: ${parts.join(', ')} in ${Math.round((Date.now() - started) / 1000)} s`);
  process.exit(0);
}

const report = { startedAt: new Date().toISOString(), mode: null, runs: [] };
report.mode = updateWorld ? 'update world (throwaway install folder)' : pkg?.shell ? `installed app ${pkg.shell}` : pkg ? `installed package's host and UI in a test browser ${pkg.install}` : `source build ${process.env.ABN_HOST}`;
if (!pkg && !updateWorld) for (const name of ['ABN_HOST', 'ABN_DIST', 'ABN_RUNTIME_APP']) if (!process.env[name]) { console.error(`${name} is not set`); process.exit(2); }
const languages = (process.env.ABN_LANGS ?? 'en,ja').split(',').map(item => item.trim()).filter(Boolean);
let port = Number(process.env.ABN_PORT ?? 9240);
try {
  for (const language of languages) {
    const fixture = await startFixtureServer(0);
    fixturePortNow = fixture.port;
    const stack = { pkg, paths: makeRoot(fixture.port, pkg) };
    if (offlineWorld) networkNow = await startNetworkSwitch({ blocked: true });
    let browser = null;
    if (updateWorld) {
      // Nothing runs yet: the case installs the earlier version itself (/update/prepare).
    } else if (pkg?.shell) {
      startShell(stack, port);
      await shellHost(stack);
    } else {
      startHost(stack);
      const info = await hostInfo(stack);
      browser = await openBrowser(info, language, port);
    }
    const world = await worldServer(stack);
    const file = join(out, `abnormal-${language}.json`);
    const run = await runPlaybook({
      PLAYBOOK_CDP: `http://127.0.0.1:${port}`, PLAYBOOK_OUT: file, PLAYBOOK_SHOTS: join(out, language),
      PLAYBOOK_FIXTURE: `http://127.0.0.1:${fixture.port}`, PLAYBOOK_WORLD: world.url, PLAYBOOK_LANG: language,
      PLAYBOOK_ONLY: process.env.ABN_ONLY ?? '',
    });
    report.runs.push({ language, root: stack.paths.root, code: run.code, result: run.result });
    await browser?.close();
    world.server.close();
    fixture.server.close();
    if (networkNow) { await networkNow.close(); networkNow = null; }
    if (stack.host) kill(stack.host.pid);
    if (stack.shell) kill(stack.shell.pid);
    if (stack.update || stack.keys) { try { if (stack.update) await uninstallFrom(stack.update, process.env); restoreKeys(stack.keys); } catch (error) { report.runs.push({ error: `could not remove the test installation or put the registry entries back: ${error.message}` }); } }
    for (const app of stack.apps?.values() ?? []) endGroup(app.group);
    try { cpSync(join(stack.paths.home, 'logs'), join(out, `logs-${language}`), { recursive: true }); } catch { /* no logs */ }
    port += 1;
  }
} catch (error) {
  report.runs.push({ error: String(error?.stack ?? error) });
} finally {
  for (const child of children) kill(child.pid);
  for (const group of appGroups) endGroup(group);
  // Registry entries saved by the update world and not yet put back (the case threw before its own clean-up).
  if (updateWorld) { try { await restorePending(); } catch (error) { report.runs.push({ error: `could not put the registry entries back: ${error.message}` }); } }
}
report.finishedAt = new Date().toISOString();
report.pass = report.runs.length > 0 && report.runs.every(run => run.result?.pass);
writeFileSync(join(out, 'abnormal-exam.json'), `${JSON.stringify(report, null, 2)}\n`);
for (const run of report.runs) {
  if (run.error) { console.log(`ERROR ${run.error}`); continue; }
  for (const item of run.result?.cases ?? []) console.log(`${item.skipped ? 'SKIP' : item.ok ? 'PASS' : 'FAIL'} [${run.language}] ${item.name}${item.ok ? '' : `: ${item.problems.join('; ')}`}`);
}
console.log(report.pass ? 'Abnormal-path exam passed.' : 'Abnormal-path exam failed.');
process.exit(report.pass ? 0 : 1);
