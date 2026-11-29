import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const bootstrap = fileURLToPath(new URL('./bootstrap.mjs', import.meta.url));

// An installation as the host lays it out (<installation>/app/bootstrap.mjs beside the runtime
// package), with a stand-in runtime that only says it started. `lockFails` makes the settings
// lock refuse, as a lock left by a runtime that was killed does.
function installation({ lockFails = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'jouzu-bootstrap-'));
  const app = join(root, 'app');
  const runtime = join(app, 'node_modules', 'jouzu');
  mkdirSync(join(runtime, 'dist'), { recursive: true });
  copyFileSync(bootstrap, join(app, 'bootstrap.mjs'));
  writeFileSync(join(runtime, 'package.json'), JSON.stringify({ name: 'jouzu', type: 'module' }));
  writeFileSync(join(runtime, 'dist', 'args.js'), 'export const parseJouzuArgs = () => ({ options: {} });\n');
  writeFileSync(join(runtime, 'dist', 'paths.js'), [
    'import { join } from "node:path";',
    'export const resolveJouzuPaths = () => ({ agentDir: join(process.env.JOUZU_HOME, "agent"), cacheDir: join(process.env.JOUZU_HOME, "cache"), configDir: join(process.env.JOUZU_HOME, "config") });',
  ].join('\n'));
  writeFileSync(join(runtime, 'dist', 'cli.js'), 'process.stdout.write("runtime started\\n");\n');
  const lock = join(app, 'node_modules', 'proper-lockfile');
  mkdirSync(lock, { recursive: true });
  writeFileSync(join(lock, 'package.json'), JSON.stringify({ name: 'proper-lockfile', main: 'index.js' }));
  writeFileSync(join(lock, 'index.js'), lockFails
    ? 'exports.lock = async () => { const error = new Error("Lock file is already being held"); error.code = "ELOCKED"; throw error; };\n'
    : 'exports.lock = async () => async () => {};\n');
  const home = join(root, 'data');
  const agent = join(home, 'agent');
  mkdirSync(agent, { recursive: true });
  return { root, app, home, settings: join(agent, 'settings.json'), marker: join(agent, 'launcher-runtime.json') };
}

function start(place, shell = join(place.root, 'git', 'bin', 'bash.exe')) {
  const env = { ...process.env, JOUZU_HOME: place.home, JOUZU_LAUNCHER_BASH: shell };
  return spawnSync(process.execPath, [join(place.app, 'bootstrap.mjs'), '--mode', 'rpc'], { encoding: 'utf8', env, windowsHide: true });
}

// Whether this machine refuses to replace a read-only file (Windows does; elsewhere only the
// folder's permissions count, and an administrator ignores both).
function readOnlyRefusesReplace() {
  const dir = mkdtempSync(join(tmpdir(), 'jouzu-probe-'));
  const target = join(dir, 'target');
  writeFileSync(target, 'a');
  writeFileSync(join(dir, 'next'), 'b');
  chmodSync(target, 0o444);
  try { renameSync(join(dir, 'next'), target); return false; }
  catch { return true; }
  finally { try { chmodSync(target, 0o644); } catch { /* removed with the folder */ } }
}

test('the first start points the settings at this installation and keeps what the person set', () => {
  const place = installation();
  writeFileSync(place.settings, JSON.stringify({ theme: 'dark', npmCommand: ['my-npm'] }));
  const result = start(place);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, 'runtime started\n');
  const settings = JSON.parse(readFileSync(place.settings, 'utf8'));
  assert.equal(settings.theme, 'dark');
  assert.equal(settings.shellPath, join(place.root, 'git', 'bin', 'bash.exe'));
  assert.deepEqual(settings.npmCommand, ['my-npm']);
  assert.equal(JSON.parse(readFileSync(place.marker, 'utf8')).shellPath, settings.shellPath);
});

test('a start whose values did not change leaves the settings file alone, read-only included (#268)', () => {
  const place = installation();
  assert.equal(start(place).status, 0);
  chmodSync(place.settings, 0o444);
  const before = statSync(place.settings);
  const text = readFileSync(place.settings, 'utf8');
  try {
    const result = start(place);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, 'runtime started\n');
    assert.equal(result.stderr, '');
    const after = statSync(place.settings);
    assert.equal(readFileSync(place.settings, 'utf8'), text);
    // Not replaced: the same file, still read-only.
    assert.equal(after.ino, before.ino);
    assert.equal(after.mtimeMs, before.mtimeMs);
    assert.equal(after.mode & 0o222, 0);
  } finally {
    chmodSync(place.settings, 0o644);
  }
});

test('a settings file that cannot be written is reported in words and the runtime starts anyway (#268)', t => {
  if (!readOnlyRefusesReplace()) { t.skip('this machine replaces a read-only file'); return; }
  const place = installation();
  writeFileSync(place.settings, JSON.stringify({ theme: 'dark' }));
  chmodSync(place.settings, 0o444);
  try {
    const result = start(place);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, 'runtime started\n');
    const lines = result.stderr.trim().split(/\r?\n/);
    assert.equal(lines.length, 1, result.stderr);
    assert.match(lines[0], /^Jouzu did not update the settings file .*settings\.json: E[A-Z]+\. The runtime starts with the file as it is\.$/);
    assert.doesNotMatch(result.stderr, /\bat \w|node:fs/);
    assert.deepEqual(JSON.parse(readFileSync(place.settings, 'utf8')), { theme: 'dark' });
    // The record of the values written is not moved ahead of the file, or a later start would
    // take the old values for the person's own.
    assert.equal(existsSync(place.marker), false);
  } finally {
    chmodSync(place.settings, 0o644);
  }
  const retried = start(place);
  assert.equal(retried.status, 0, retried.stderr);
  assert.equal(JSON.parse(readFileSync(place.settings, 'utf8')).shellPath, join(place.root, 'git', 'bin', 'bash.exe'));
});

test('a settings file that is not JSON is left alone and the runtime starts', () => {
  const place = installation();
  writeFileSync(place.settings, '{ "theme": ');
  const result = start(place);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, 'runtime started\n');
  assert.match(result.stderr, /^Jouzu did not update the settings file .*settings\.json: .+\. The runtime starts with the file as it is\.\n$/);
  assert.equal(readFileSync(place.settings, 'utf8'), '{ "theme": ');
  assert.equal(existsSync(place.marker), false);
});

test('a settings lock that cannot be taken does not stop the runtime', () => {
  const place = installation({ lockFails: true });
  const result = start(place);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, 'runtime started\n');
  assert.match(result.stderr, /^Jouzu did not update the settings file .*settings\.json: ELOCKED\. The runtime starts with the file as it is\.\n$/);
  assert.equal(existsSync(place.settings), false);
});
