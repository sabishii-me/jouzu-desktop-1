// This repository is public. Before anything is committed, this scans the
// files about to be committed (or the paths given) for what must never be
// published: keys and tokens, personal folders, and the names of private
// machines or people. Exits 1 and lists every hit.
//
//   node tools/scan-public.mjs              scans the staged files
//   node tools/scan-public.mjs <paths...>   scans those files or folders
//
// Private words to look for (machine names, user names) are given in the
// QA_PRIVATE_WORDS environment variable, comma separated, so the list itself
// is never published. Images are not read; their words are, from the atlas
// index, which is why every state records its words.
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { PUBLIC_PATTERNS, privateWordPatterns } from "./public-patterns.mjs";

const patterns = [...PUBLIC_PATTERNS, ...privateWordPatterns()];
const words = privateWordPatterns();

function files(paths) {
  return paths.flatMap(path => statSync(path).isDirectory()
    ? readdirSync(path).filter(name => name !== "node_modules" && name !== ".git").flatMap(name => files([join(path, name)]))
    : [path]);
}
const given = process.argv.slice(2);
const list = given.length
  ? files(given)
  : execFileSync("git", ["diff", "--cached", "--name-only", "--diff-filter=ACMR"], { encoding: "utf8" }).split("\n").filter(Boolean);

let hits = 0;
for (const file of list) {
  if (/\.(png|jpe?g|gif|webp)$/iu.test(file)) continue;
  let text;
  try { text = readFileSync(file, "utf8"); } catch { continue; }
  text.split("\n").forEach((line, index) => {
    for (const [what, pattern] of patterns) {
      if (/(scan-public|public-patterns)\.mjs$/u.test(file) && what !== "private word") continue;
      if (pattern.test(line)) {
        hits += 1;
        console.log(`${file}:${index + 1}: ${what}`);
      }
    }
  });
}
console.log(hits ? `${hits} finding(s): nothing may be committed until they are gone.` : `${list.length} file(s) clean.`);
// Without the private list only keys, tokens, personal folders and e-mail addresses were checked.
// The CI scan (checks.yml, with the repository secret) is the gate for private names.
if (!words.length) console.log("Private names were NOT checked: QA_PRIVATE_WORDS is not set here. The checks workflow checks them on every pull request and push to main.");
process.exit(hits ? 1 : 0);
