import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, delimiter, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";

const root = dirname(fileURLToPath(import.meta.url));
const app = join(root, "node_modules", "jouzu");
const cli = join(app, "dist", "cli.js");
const args = process.argv.slice(2);
const { parseJouzuArgs } = await import(pathToFileURL(join(app, "dist", "args.js")));
const { resolveJouzuPaths } = await import(pathToFileURL(join(app, "dist", "paths.js")));
const parsed = parseJouzuArgs(args);
// Desktop passes JOUZU_HOME. Run on its own, the bootstrap uses the same home: `data` beside
// the installation this file is in (<installation>/app/bootstrap.mjs). See #112.
process.env.JOUZU_HOME ||= join(root, "..", "data");
const paths = resolveJouzuPaths({ homeOverride: parsed.options.home });
const node = dirname(process.execPath);
const npm = join(node, "node_modules", "npm", "bin", "npm-cli.js");
const shell = process.env.JOUZU_LAUNCHER_BASH;
process.env.PATH = [node, join(root, "..", "tools"), ...(shell ? [dirname(shell), join(dirname(shell), "..", "cmd"), join(dirname(shell), "..", "usr", "bin")] : []), process.env.PATH || ""].join(delimiter);
process.env.JOUZU_NO_UPDATE = "1";
process.env.PI_SKIP_VERSION_CHECK = "1";
process.env.NODE_USE_SYSTEM_CA = "1";
process.env.NODE_USE_ENV_PROXY = "1";
process.env.npm_execpath = npm;
process.env.npm_node_execpath = process.execPath;
process.env.npm_config_cache = join(paths.cacheDir, "npm");
process.env.npm_config_prefix = join(paths.configDir, "npm");
mkdirSync(paths.agentDir, { recursive: true });
const settingsPath = join(paths.agentDir, "settings.json");
const markerPath = join(paths.agentDir, "launcher-runtime.json");
const require = createRequire(join(app, "package.json"));
const lock = require("proper-lockfile");
// Point the runtime's settings at the shell and npm this installation carries (#268). The file is
// the person's: it is written only when one of these values changes, and a file that cannot be
// locked, read or written is left as it is. The runtime then starts with the file as it is, and
// this says why on stderr, in words, never as a stack trace.
const warn = (what, error) => process.stderr.write(`Jouzu did not update ${what}: ${error?.code ?? error?.message ?? error}. The runtime starts with the file as it is.\n`);
const read = path => existsSync(path) ? JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, "")) : {};
const write = (path, data) => {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, `${JSON.stringify(data, null, 2)}\n`);
    renameSync(temporary, path);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
};
let release = null;
try {
  release = await lock.lock(settingsPath, { realpath: false, retries: { retries: 20, minTimeout: 50, maxTimeout: 200 } });
} catch (error) {
  warn(`the settings file ${settingsPath}`, error);
}
if (release) {
  try {
    let settings = null;
    try { settings = read(settingsPath); } catch (error) { warn(`the settings file ${settingsPath}`, error); }
    let previous = {};
    try { previous = read(markerPath); } catch { /* A damaged record of the last values is replaced below. */ }
    const npmCommand = [process.execPath, npm];
    const marker = { shellPath: shell, npmCommand };
    // The record says which values this file wrote, so a value the person set is never replaced.
    // It changes only once the settings hold the values it names.
    let current = false;
    if (settings) {
      const before = JSON.stringify(settings);
      if (shell && (!settings.shellPath || settings.shellPath === previous.shellPath)) settings.shellPath = shell;
      if (!settings.npmCommand || JSON.stringify(settings.npmCommand) === JSON.stringify(previous.npmCommand)) settings.npmCommand = npmCommand;
      current = JSON.stringify(settings) === before;
      if (!current) {
        try { write(settingsPath, settings); current = true; } catch (error) { warn(`the settings file ${settingsPath}`, error); }
      }
    }
    if (current && JSON.stringify(previous) !== JSON.stringify(marker)) {
      try { write(markerPath, marker); } catch (error) { warn(`the file ${markerPath}`, error); }
    }
  } finally {
    await release().catch(() => {});
  }
}
process.argv = [process.execPath, cli, ...args];
await import(pathToFileURL(cli));
