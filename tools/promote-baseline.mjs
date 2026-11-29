// Makes a run's results the baseline of its version: writes
// release-checks/baselines/<version>/<platform>-<language>.txt from <run>/results.txt and
// <run>/run.json, one file per language, each headed by what was run (version, platform,
// role, kind of build, harness commit). Re-run lines are left out: a baseline holds first results.
//
//   node tools/promote-baseline.mjs --run <run folder> [--to release-checks/baselines] [--force]
//
// Only a run of the released package (not a source build) of a released version is promoted.
// It refuses to overwrite an existing file without --force.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, item, index, all) => item.startsWith("--") ? [...pairs, [item.slice(2), all[index + 1]?.startsWith("--") ? true : all[index + 1] ?? true]] : pairs, []));
if (!args.run || args.run === true) { console.error("--run <run folder> is required"); process.exit(2); }
const run = resolve(args.run);
const meta = JSON.parse(readFileSync(join(run, "run.json"), "utf8"));
const lines = readFileSync(join(run, "results.txt"), "utf8").split(/\r?\n/);
const app = meta.app ?? {};
const build = app.ABN_INSTALL || app.ABN_SHELL || app.ABN_APP ? "release package" : app.ABN_HOST ? "source build" : "unknown build";
if (build !== "release package") { console.error(`This run used a ${build}; only a run of the released package becomes a baseline.`); process.exit(2); }
if (!meta.version || !meta.platform) { console.error("run.json has no version or platform"); process.exit(2); }
const root = resolve(typeof args.to === "string" ? args.to : join(import.meta.dirname, "..", "release-checks", "baselines"));
const folder = join(root, meta.version);
mkdirSync(folder, { recursive: true });
const languages = meta.languages ?? [];
let written = 0;
for (const language of languages) {
  const rows = lines.filter(line => line.includes(` [${language}] `) && !/\(re-run \d+\)/.test(line));
  if (!rows.length) continue;
  const file = join(folder, `${meta.platform}-${language}.txt`);
  if (existsSync(file) && !args.force) { console.error(`${file} exists; pass --force to replace it`); process.exit(2); }
  const header = `# ${meta.version} on ${meta.platform} (${meta.role ?? "?"}), ${build}, ${language}, ${meta.startedAt ?? ""}, harness ${meta.harness ?? "unknown"}`;
  writeFileSync(file, `${[header, ...rows].join("\n")}\n`);
  console.log(`${file}: ${rows.length} results`);
  written += 1;
}
if (!written) { console.error("no results to promote"); process.exit(1); }
