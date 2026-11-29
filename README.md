# Jouzu Desktop QA

Independent QA for Jouzu Desktop. This repository holds:

- the **case catalog**: every test case once, in YAML, with a permanent ID
  (`release-checks/cases/`, read `CASES.md`);
- the **release test runner** that runs the cases against any version one by one,
  each in its own throwaway world, and records PASS / FAIL / ERROR / SKIP
  (`harness/run/`);
- the **playbooks**: the code of each case (`harness/e2e/`), and the world they
  run in (`harness/e2e-runtime/`);
- the **UI atlas**: every state of a version as a screenshot plus the words on
  screen, and its viewer (`tools/atlas-*.mjs`, `harness/e2e/ui-states.mjs`,
  `viewer/`).

Nothing here ships to users, and the product repository holds no images.

To do the work, start with [`AGENTS.md`](AGENTS.md) and the procedures in
[`skills/`](skills/README.md) (run release QA, add a case, promote a baseline); they
assume nothing beyond a fresh clone.

Read [`docs/QA.md`](docs/QA.md) first: the QA specification that holds for every
release (test layers, case standard, severity, release candidate process, exit criteria).

This repository is public. Screenshots come only from fixture data: a fake
model provider and a throwaway home, never a real account or data folder.
`tools/scan-public.mjs` must pass before every commit. Security problems are
never reported here; they go to the maintainers privately.

Only QA and the maintainers merge here. People and agents who write the
product's code do not change baselines or verdicts in this repository. The
product repository keeps its accessible names and test ids stable; the
scenarios that use them live here.

## Layout

| Path | What it is |
|---|---|
| `release-checks/cases/*.yaml` | The case catalog: one entry per case (ISO/IEC/IEEE 29119-3 fields). Its README says what each field means. |
| `release-checks/cases/CASES.md` | The table people read, generated from the YAML (`npm run catalog:table`). Never edited by hand. |
| `release-checks/baselines/<version>/<platform>-<language>.txt` | The recorded per-case results (by case ID) of an earlier version, used as the regression baseline. A run's `results.txt` has the same form, so it can be added here as the next baseline. |
| `harness/run/run-suite.mjs` | The runner: takes the plan's cases from the catalog, runs each in its own world, re-runs FAIL and ERROR at the end, writes `results.jsonl`. |
| `harness/run/catalog.mjs` | Checks the catalog against the code (`npm run catalog:check`) and writes `CASES.md`. |
| `harness/run/record.mjs` | Records the result of an acceptance item of the plan that a script checked (never a person). |
| `harness/run/file-issues.mjs` | Files every product FAIL of a run as a GitHub issue, deduplicated (one issue per finding; comments on an issue that already has it; never reopens a closed one). |
| `harness/run/report.mjs` | Writes `report.md` and `results.txt` from `results.jsonl`, with the baseline comparison. |
| `harness/run/common.mjs` | Shared helpers of the runner scripts. |
| `harness/run/test/` | The runner's self-test (`selftest.sh`): a stand-in exam, no app. |
| `harness/e2e-runtime/abnormal-exam.mjs` | Starts one world: a throwaway home, the app's host, a test browser, the fixture provider, and a control server the cases use to break and repair it (provider faults, runtime kills, slow starts, bad files, restarts, quitting). Never touches a real data folder; only stops processes it started. |
| `harness/e2e-runtime/fixture-server.mjs` | Deterministic local model provider with switchable faults, scripted replies (LONG, TOOL, TOOLWAIT, WRITE:file, STEPS:n, PHASES, BULK, FULL) and a Shisa.AI sign-in stand-in. |
| `harness/e2e-runtime/app-window.mjs` | The installed app on macOS/Linux started as a person starts it, on a throwaway home: its window driven over WebKitWebDriver (Linux), its tray Quit clicked over its session bus (INST cases). |
| `harness/e2e-runtime/update-world.mjs` | The Windows update world: the earlier version installed by its installer into a throwaway folder (`/S /NS /D=`), with throwaway data and profile folders, then updated in the app (UPD cases). The machine's own Jouzu Desktop is never moved or closed. |
| `harness/e2e-runtime/runtime-delay.mjs` | Loaded into runtimes the world starts, to make a runtime slow to start on request. |
| `harness/e2e/playbook-kit.mjs` | What every playbook shares: the words of the interface per language, locators, waiting, and the judgements (silent, scope, recovery). |
| `harness/e2e/release-playbook.mjs` | The release playbook's cases (main user paths, smoke). |
| `harness/e2e/update-playbook.mjs` | The in-app update cases (UPD-*), Windows; attaches to the app's window again after each update. |
| `harness/e2e/abnormal-playbook.mjs` | Abnormal-path and regression cases, judged against the error rules (never silent, own scope, once, no layout shift, no endless wait, plain words, nothing lost, recovers). |
| `harness/e2e/host-timing.mjs` | The host's own share of a reply, read from `host.log` (the host gate, #129). |
| `harness/e2e/playbook-report.mjs` | HTML + JSON report of one playbook run started without the runner, with the host gate. |
| `harness/e2e/ui-states.mjs` | The UI state tour for the atlas: records each screen in the states a person meets. Judges nothing. |
| `tools/atlas-build.mjs` | Adds one run's states to `atlas/` for a version. |
| `tools/atlas-diff.mjs` | Lists states that appeared, disappeared, look or say something different between two versions. |
| `viewer/index.html` | Open from disk to browse a version of the atlas or compare two. |
| `atlas/blobs/` | Screenshots stored once by SHA-256 (Git LFS). |
| `atlas/versions/<version>/index.json` | Each state of that version: id, language, device, theme, image, words. |
| `skills/*/SKILL.md` | Step-by-step procedures for any agent or person: run release QA, add a case, promote a baseline. |
| `tools/promote-baseline.mjs` | Writes `release-checks/baselines/<version>/` from a released package's run folder. |
| `.github/workflows/` | `checks.yml` (every PR: public scan, catalog check, self-test) and `linux-run.yml` (a release run on a hosted Linux runner, evidence as an artifact). |
| `tools/scan-public.mjs` | Checks files about to be committed for keys, tokens, personal folders and private names. |

## Run the cases against a version

On a test machine only, as a normal user (the runner refuses an administrator),
never against a real data folder.

```
npm install
npm run catalog:check
# The app under test (see the top of harness/e2e-runtime/abnormal-exam.mjs), then:
node harness/run/run-suite.mjs --version <version under test> --baseline <earlier version> --out <out> --role <role> [--langs en,ja]
```

Nothing in the harness names a version: the version under test, the baseline and the
app (the variables at the top of `abnormal-exam.mjs`) are inputs. `--role` is the kind
of machine; a machine's own name is never recorded or posted. A role is a list of
requirements (`harness/run/common.mjs`, `ROLE_REQUIREMENTS`), never a particular computer:
any machine that meets them can run it, from a fresh clone, and every role has a CI
workflow (docs/QA.md 6.1). The runner checks the platform and inputs before anything runs
and stops with exit code 2 when the machine does not meet the role.

| Role | Platform | Account | Inputs | Runs | CI |
|---|---|---|---|---|---|
| `windows-clean` | Windows | normal user, no Jouzu Desktop of its own | the package under test | every Windows case (UPD cases need the earlier installers, else ERROR) | `windows-run.yml`, role `windows-clean` |
| `windows-upgrade` | Windows | normal user, no Jouzu Desktop of its own | the package under test, `ABN_UPDATE_FROM_RELEASE`, `ABN_UPDATE_FROM_RC`, `ABN_UPDATE_TO` | only the update cases (world `installed-app`) | `windows-run.yml`, role `windows-upgrade` |
| `linux-clean` | Linux | normal user (not root), no Jouzu Desktop of its own; `xvfb`, `dbus`, `webkit2gtk-driver` | the package under test | every Linux case | `linux-run.yml` |
| `macos-clean` | macOS (Apple silicon) | normal user (not root), no Jouzu Desktop of its own | the package under test | every macOS case | `macos-run.yml` |

A test round's plan is
`release-checks/<version>/plan.json` in this repository (docs/QA.md 9.2, step 3): its choices
(selected cases, time limits, re-runs, declared skips, acceptance items)
and the QA commit it runs. The runner reads it when `--plan` is not given; without one
every automated case runs with the defaults. The plan is data of one version; the harness
code names no version. Run output (results, evidence) is never committed: it is published
as a CI artifact.

For an installed package (`ABN_SHELL`, `ABN_INSTALL`, `ABN_APP`) the runner first
installs the package under test once, as a person's first run does, into `<out>/seed`,
and links that seed's runtime into every case that is not about the first run. No case
uses the machine's own Jouzu Desktop installation; the exam refuses a seed that is the
account's own Jouzu Desktop folder. `run.json` records whether the account has one.

What each world needs besides the app under test:

| Cases | Platforms | Needs |
|---|---|---|
| INST-002/003/004 (world installed-package) | Linux, macOS | `ABN_APP` = the installed app's executable. Linux also needs `xvfb`, `dbus` and `webkit2gtk-driver` (WebKitWebDriver). |
| UPD-* (world installed-app) | Windows | `ABN_UPDATE_FROM_RELEASE` and `ABN_UPDATE_FROM_RC` = the earlier installers, `ABN_UPDATE_TO` = the version under test (the runner sets it to `--version` when it is not given). The installer's per-user registry entries are saved outside the world but inside the run's own folder (`QA_REGISTRY_BACKUP`, set by the runner to `<out>/registry-backup`; never published with the evidence) and put back when the case ends; after a time-out or crash the runner puts them back before it deletes the world (`node harness/e2e-runtime/update-world.mjs --restore-pending` does the same by hand). |
| IMG-001/002 | all | The QA accounts' credentials `JOUZU_QA_SHISA_KEY`, `JOUZU_QA_SHISA_FREE_KEY`, `JOUZU_QA_CHATGPT_AUTH`. Without them these steps record ERROR. |

Disk: each case's world lives under `<out>/cases/<lang>/<case>/tmp` (on Windows a short
folder `C:\q\w<6 characters>` instead, because tools installed inside the world need
paths past Windows' 260-character limit; `QA_WORLD_ROOT` sets another root; `world.txt`
in the case folder names it) and is
deleted when the case ends, also after a FAIL, ERROR or crash. Only small
evidence files (logs, JSON, text, at most 1 MB each and 20 MB per case) are kept
in `<case>/kept/`. Before every case the runner checks the disk: if the run's
folder holds more than `diskCapMB` (plan, default 2000) or the disk has less
than `minFreeMB` free (plan, default 5000), the run stops at once with exit
code 3, prints why, and the report marks the cases not started as NOT RUN.

Issues: at the end of every run the runner files each product FAIL as an issue in
the product repository (`harness/run/file-issues.mjs`, `plan.issueRepo`), with no
review step first. One issue per finding: an issue that names the case ID and
describes the same failure (open ones first), or else the issue the catalog
links, gets a comment (a closed one is never reopened by the filer: it is listed in `issues.json` for people to decide); otherwise a new issue
is opened, naming any issue of the same case that describes another failure. Filing the same run twice adds
nothing. ERROR results are harness gaps: each is filed the same way in this
repository with the label `qa-harness` (`plan.qaRepo`), never in the product's.
Each issue and comment links the CI run and its artifact (the run folder) and shows the
failing checks and the last lines of each failing case's host log. In those lines the run's
own folders are written `<run>`, `<home>` and `<temp>`, and a line that still holds a key, a
token, a personal folder, an e-mail address or a private word is withheld
(`tools/public-patterns.mjs`, the same rules as the public scan).
A new product issue gets the labels `bug` and QA's first guess at its severity
(`severity: critical`/`high`/`medium`/`low` for S1–S4; the case's `severity` in the
catalog, else the rule in `harness/run/common.mjs`, `guessSeverity`). Development may
change it during root-cause analysis, with the product owner; a comment never changes
an issue's labels. QA writes no root cause.
Issues are filed only as the QA bot, with its token in `QA_BOT_TOKEN` (Issues
read and write on the product and QA repositories only); never with a person's
sign-in. Without the token, or when GitHub refuses it, the run ends with exit
code 4 and `issue-actions.json` holds what to file.

Credentials: this repository holds none. Whoever runs it sets them on their own
machine as environment variables, never in a file in this repository:

```
export QA_BOT_TOKEN=<the QA bot's token>                  # filing issues
export JOUZU_QA_SHISA_KEY=<paid QA account's key>          # IMG-001
export JOUZU_QA_SHISA_FREE_KEY=<free QA account's key>     # IMG-002
export JOUZU_QA_CHATGPT_AUTH='<ChatGPT QA account entry, JSON>'   # IMG-001
```

In CI they are secrets of the `qa` environment, with the same names.
`--no-issues` turns it off. To file a run recorded elsewhere:
`node harness/run/file-issues.mjs --out <folder with results.jsonl and run.json>`.

`harness/run/README.md` has the runner's rules, acceptance records and the report.
To add or change a case: edit its YAML entry and its code together, then
`npm run catalog:check` and `npm run catalog:table`.

## Record a version for the atlas

Run on the test machine only, never on a personal computer or against a real
data folder.

```
npm install
# Installed app, as a person starts it (Windows):
set ABN_SHELL=C:\Program Files\Jouzu Desktop\Jouzu Desktop.exe
set ABN_PLAYBOOK=ui-states.mjs
set ABN_LANGS=en,ja
set ABN_OUT=runs\<version>
node harness\e2e-runtime\abnormal-exam.mjs
node tools\atlas-build.mjs --version <version> --run runs\<version> --device desktop-1280 --theme dark --source "installed app"
```

`abnormal-exam.mjs` also runs the installed package's host and UI in a test
browser (`ABN_INSTALL`, with `ABN_MANAGED` = a seed built by `ABN_SEED_BUILD`) or a source build (`ABN_HOST`,
`ABN_DIST`, `ABN_RUNTIME_APP`); see the top of the file.

## Compare two versions

```
node tools/atlas-diff.mjs <older version> <newer version> --json runs/diff.json
```

Every change it lists must be marked **intended** (name the issue or PR) or a
**regression**. An unmarked change or a regression blocks the release. The
marking is done by QA, not by whoever wrote the change.

## Viewer

Open `viewer/index.html` from disk. Pick a version, optionally a version to
compare with, and the language, device and theme. "Only changed" shows the
states that differ, older image first.
