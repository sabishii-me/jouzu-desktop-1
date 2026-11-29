---
name: run-release-qa
description: Run the Jouzu Desktop release case library against one version from a fresh clone of this repository - get the package, run every case in throwaway worlds, compare with the baseline, file failures as issues, clean up.
---

# Run release QA for one version

The outcome is one run folder per machine role holding `report.md`, `results.txt`,
`results.jsonl`, the evidence of each case, and the issues filed for every FAIL and ERROR.
The runner judges each case by its own checks; you do not judge, edit or excuse results.

## 0. Before you start

- Read `AGENTS.md` (rules) and `docs/QA.md` (what a run must satisfy).
- Use a test machine or a CI runner, logged in as a **normal user**. The runner refuses root
  and administrators (exit 2). On Linux, installing packages may need `sudo`; the run itself
  must not.
- Use an account with no Jouzu Desktop of its own (a clean CI account or test user). The
  harness never reads or changes the account's Jouzu Desktop folder, and `run.json` records
  whether one exists. Install and update cases (worlds `installed-app`, `installed-package`)
  run only on a clean account; on one with its own Jouzu Desktop they record ERROR and touch
  nothing.
- Needs: Node.js 22 or later, git, network access to github.com, the Jouzu runtime download
  (the app installs its runtime on first run) and npm. On Linux, for the installed-app cases
  (INST-002/003/004): `xvfb`, `dbus` and `webkit2gtk-driver`.
- Inputs you must know: the **version under test** (`<version>`, e.g. `2.0.0-rc.1`, the
  product release tag without the `v`), the **baseline version** (the last release; it must
  have a folder in `release-checks/baselines/`), the **machine role** (one of
  `windows-clean`, `windows-upgrade`, `linux-clean`, `macos-clean`: a list of requirements,
  never a particular computer; see the table in `README.md` and `ROLE_REQUIREMENTS` in
  `harness/run/common.mjs`; the runner exits 2 when this machine does not meet the role), and
  the interface languages (default `en`).
- Credentials (the QA bot's token, the QA accounts' keys) are set on this machine as
  environment variables (`README.md`, "Credentials"). None is in this repository; never write
  one into a file here.
- In CI the same run is one workflow per role: `linux-run.yml`, `windows-run.yml` (role
  `windows-clean` or `windows-upgrade`) and `macos-run.yml`.
- Never write a machine name, user name, personal path, key or token into this repository,
  an issue or a commit. The repository is public.

## 1. Get the harness

```
git clone https://github.com/shisa-ai/jouzu-desktop-qa
cd jouzu-desktop-qa
npm install
npx playwright install --with-deps chromium   # skip if a matching Chromium is already installed
npm run catalog:check                          # must print "Catalog OK"
npm run selftest                               # the runner's own test, no app; must end without error
```

A test round runs one commit of this repository. Note `git rev-parse HEAD`; it is recorded
in `run.json` too. Do not change cases or the runner during the round.

## 2. Get the package under test

The packages are the assets of the product release `v<version>` at
https://github.com/shisa-ai/jouzu-desktop/releases, with `SHA256SUMS.txt`.

Linux (`linux-clean`):

```
V=<version>
mkdir -p ../pkg && cd ../pkg
gh release download "v$V" -R shisa-ai/jouzu-desktop -p "*_amd64.deb" -p SHA256SUMS.txt
# without gh: curl -LO https://github.com/shisa-ai/jouzu-desktop/releases/download/v$V/JouzuDesktop_${V}_amd64.deb (and SHA256SUMS.txt)
grep "_amd64.deb$" SHA256SUMS.txt | sha256sum -c -       # must say OK
dpkg -x JouzuDesktop_${V}_amd64.deb unpacked
sudo apt-get install -y ./JouzuDesktop_${V}_amd64.deb   # only for the INST cases (ABN_APP)
cd -
```

The desktop extensions of the same version, from the product's source:

```
git clone --depth 1 --filter=blob:none --sparse -b "v$V" https://github.com/shisa-ai/jouzu-desktop ../product
git -C ../product sparse-checkout set packaging/desktop/extensions
```

Then tell the harness where the app is:

```
export ABN_INSTALL="$(cd ../pkg/unpacked/usr/lib/'Jouzu Desktop' && pwd)"   # holds host/ and dist/
export ABN_APP=/usr/bin/jouzu-desktop                                       # only if installed above
export ABN_EXTENSIONS="$(cd ../product/packaging/desktop/extensions && pwd)"
```

Windows: do not install the package on the account (an account with its own Jouzu Desktop
gets ERROR for every install and update case). Unpack it instead; 7-Zip reads the installer:

```
gh release download "v%V%" -R shisa-ai/jouzu-desktop -p "*_x64-setup.exe" -p SHA256SUMS.txt -D ..\pkg
7z x -y -o..\pkg\unpacked ..\pkg\JouzuDesktop_%V%_x64-setup.exe     :: gives host\jouzu-host.exe and dist\
set ABN_INSTALL=<full path of ..\pkg\unpacked>
```

For the UPD cases also set `ABN_UPDATE_FROM_RELEASE` (the last release's setup .exe),
`ABN_UPDATE_FROM_RC` (the previous release candidate's setup .exe) and
`ABN_UPDATE_TO=<version>`; each UPD case installs into a throwaway folder of its own and
removes it again.

macOS (`macos-clean`), as `.github/workflows/macos-run.yml` does it:

```
gh release download "v$V" -R shisa-ai/jouzu-desktop -p "*_aarch64.dmg" -p SHA256SUMS.txt -D ../pkg
(cd ../pkg && grep " JouzuDesktop_${V}_aarch64.dmg$" SHA256SUMS.txt | shasum -a 256 -c -)   # must say OK
hdiutil attach -nobrowse -readonly -mountpoint ../pkg/mount ../pkg/JouzuDesktop_${V}_aarch64.dmg
mkdir -p ../pkg/app && cp -R "../pkg/mount/Jouzu Desktop.app" ../pkg/app/ && hdiutil detach ../pkg/mount
export ABN_INSTALL="$(cd "../pkg/app/Jouzu Desktop.app/Contents/Resources" && pwd)"   # holds host/ and dist/
export ABN_APP="$(cd "../pkg/app/Jouzu Desktop.app/Contents/MacOS" && pwd)/jouzu-desktop"
```

Every variable is explained at the top of `harness/e2e-runtime/abnormal-exam.mjs`.

You do not prepare a runtime: for an installed package the runner first installs the package
under test once, as a first run does, into `<out>/seed`, and the cases use that.

Cases that need QA account credentials (IMG-001, IMG-002) read `JOUZU_QA_SHISA_KEY`,
`JOUZU_QA_SHISA_FREE_KEY` and `JOUZU_QA_CHATGPT_AUTH` from the environment. Without them
those steps record ERROR, never PASS. Never put a credential in a file.

## 3. Run

```
export QA_BOT_TOKEN=<the QA bot's token>      # issues are filed only with it; see step 5
node harness/run/run-suite.mjs --version "$V" --baseline <baseline version> \
  --out ../runs/$V/<role> --role <role>
```

On Linux without a display, run it under `xvfb-run -a`. Options:

- The round's plan is `release-checks/<version>/plan.json` (read by default; `--plan <file>`
  gives another, e.g. for a trial). Fields: `select` (`{ids, suites, scenarios, priorities}`; none = every case),
  `exclude` (IDs), `caseTimeoutMinutes` (default 10), `reruns` (default 3), `diskCapMB`
  (2000), `minFreeMB` (5000), `declaredSkips` (`[{case, reason, platforms}]`), `confirmation`
  (IDs in suite B), `acceptance` (items a script checks; never a person), `issueRepo`, `qaRepo`,
  `languages` (a narrower list than every supported language needs a reason in the plan's notes).
- `--langs en,ja`: run only these interface languages. Without it (and without `languages` in the
  plan) each case runs in every language its catalog entry lists.
- `--no-issues`: file nothing (a trial run).
- Started again with the same `--out`, the runner continues after the last recorded case.

A full run takes hours. Each case runs alone in a throwaway world, and that world is deleted
when the case ends. Leave the run alone until it exits.

Exit codes: `0` every case ran and filing succeeded; `2` an entry check failed (administrator,
catalog and code differ, missing input), and nothing ran; `3` the run stopped for disk space,
and the report marks the rest NOT RUN; `4` some issues could not be filed (see step 5).

## 4. Read the results

In `<out>`:

- `report.md`: every case with its result, the comparison with the baseline (`REGRESSION`,
  `also fails in baseline`, `fixed since baseline`, `same`, `no baseline record`, `N/A`),
  the issue it was filed under, and the cases not covered.
- `results.txt`: one line per case and language, `STATUS [lang] ID: problems`. This is the
  same form as a baseline file.
- `results.jsonl`: every attempt with its problems, notes, metrics and evidence folder.
- `cases/<lang>/<case>/`: `exam.log`, screenshots, the case's report and `kept/` (small
  logs and files from the world).
- `run.json`: version, baseline, role, platform, harness commit, seed, start and end.

Four results only: PASS, FAIL, ERROR (no verdict), SKIP (only a reason the plan declares).
A case that fails once and passes on a re-run is a FAIL. The baseline label is information
and never a reason not to file. Each new product issue gets QA's first guess at its severity
as a label (step 5); you do not change it, and you write no root cause.

To write the report again (after acceptance records or after filing):
`node harness/run/report.mjs --out <out>`. To record the result of an acceptance item a script checked:
`node harness/run/record.mjs --plan <plan.json> --show <id>`, then
`node harness/run/record.mjs --plan <plan.json> --out <out> --role <role> --id <id> --result PASS|FAIL --actual "<what you saw>" --evidence <file under out>`.

## 5. Issues

The runner files the issues itself at the end (`harness/run/file-issues.mjs`):

- every product FAIL goes to the product repository (`shisa-ai/jouzu-desktop`), and every
  ERROR goes to this repository with the label `qa-harness`;
- one issue per case and failure. An open issue that already describes it gets a comment. A
  closed one is never reopened: it is listed in `issues.json` for people to decide. Filing
  the same run again adds nothing (each comment carries `QA run: <version> <role> <run id>`).

Filing uses only `QA_BOT_TOKEN`, the QA bot's token with Issues read and write on those two
repositories. Never file with a person's sign-in. Without the token the run exits 4 and
`<out>/issue-actions.json` lists what to file. File later with the token:

```
QA_BOT_TOKEN=... node harness/run/file-issues.mjs --out <out>
```

A new product issue gets the labels `bug` and QA's first guess at its severity
(`severity: critical`, `high`, `medium` or `low`; `docs/QA.md` 8.3): the case's `severity` in
the catalog, else S1 for security, S2 for a smoke case or a high-priority case of a main
scenario, S3 otherwise. Development may change it during root-cause analysis, with the
product owner.

Do not open, edit or close issues by hand to change a verdict. QA does not analyse root
causes: after the round, development takes the issues into its own process
(`docs/QA.md` 8.4).

## 6. Publish and clean up

- Keep the run folder with the round's results: in CI, as a workflow artifact (see
  `.github/workflows/linux-run.yml`, `windows-run.yml` and `macos-run.yml`). It must not go into this repository. `<out>/seed` is
  large and can be left out; `<out>/registry-backup` (Windows update cases) is never published.
- The worlds are deleted by the runner. If a run was killed, delete `<out>/cases/*/*/tmp`
  (on Windows, the folders named in each case's `world.txt`). On Windows, if an update case
  was killed, run `node harness/e2e-runtime/update-world.mjs --restore-pending` to put back
  the installer's registry entries.
- Uninstall a package you installed for the INST cases (`sudo apt-get remove jouzu-desktop`)
  when the machine is reused for something else.

## Never

- Run as root or administrator, or against anyone's real Jouzu Desktop data.
- Stop, close or change an app or process the run did not start.
- Loosen, skip or delete a check to get a PASS, or call a FAIL "known", "minor" or "flaky".
- Edit `results.jsonl`, a baseline or a report by hand.
- Change the harness or cases during a test round.
- Commit run output, plans, credentials, machine names or personal paths.
- Write a security problem into an issue or a commit: tell the maintainers privately.
