# Jouzu Desktop QA specification

This is the one QA specification for Jouzu Desktop. It says what QA is for,
where each kind of test lives, how a release candidate is tested, when a
release may ship, and the plan to 1.1.5. Earlier method notes, plans and
reports kept outside this repository are replaced by this file; where they
disagree, this file and the GitHub issues win.

Status: proposed. Sections marked **open** wait for the product owner.

## 1. What QA answers

QA works for the people who use Jouzu Desktop. For each release candidate it
answers one question without the product owner's help: **if this build ships,
will people hit problems, and which ones?** People are: new users, users
updating from the last release, and users trying a release candidate, on
Windows, macOS and Linux, in each interface language.

## 2. Single source of truth

| What | Where | Nothing else counts |
|---|---|---|
| Product defects found by testing | Issues in `shisa-ai/jouzu-desktop`, with a severity label | No defect lists in documents, artifacts or reports |
| Root cause, fix plan, severity | On that issue | |
| Harness defects and missing coverage | Issues in this repository (`jouzu-desktop-qa`) | Never in the product repository |
| Case definitions | `release-checks/cases/*.yaml` (read `CASES.md`) | |
| A round's plan and its results | `release-checks/<version>/` | |
| Baselines | `release-checks/baselines/<version>/` | |
| This method | `docs/QA.md` (this file) | |

## 3. Where each kind of test lives

| Kind | Repository and path | Written by | When it runs | Checks |
|---|---|---|---|---|
| Unit and component tests | product: `apps/desktop/src/**/*.test.ts(x)` (vitest) | the author of a fix or feature | CI on every PR | the code at PR time |
| Host and shell tests | product: `cargo test` (host, shell) | the author | CI on every PR | |
| Packaging tests | product: `packaging/desktop/*.test.mjs` | the author | CI on every PR | |
| Browser tests (Playwright, mocked host) | product: `apps/desktop/e2e/*.spec.ts` | the author | CI runs only 4 of 29 (control-center, onboarding, tools, installation); the rest only by hand | the UI against a mocked or source host |
| Release cases | this repository: `release-checks/cases`, code in `harness/e2e/*-playbook.mjs`, world in `harness/e2e-runtime/` | QA | each release candidate, every platform and language, by `harness/run/run-suite.mjs` | the shipped package as a person meets it |
| UI atlas | this repository: `harness/e2e/ui-states.mjs`, `tools/atlas-*.mjs`, `viewer/` | QA | each release candidate | every screen, compared with the last version |

Rules:

- A product test proves a change at PR time. A release case proves the
  shipped package. Both are kept on purpose; when they disagree (for example
  REG-177 fails on the 1.1.5-rc.3 package while `send-while-starting.spec`
  passes on the source build), that is filed as a product issue.
- Every fixed issue gets one regression release case (`suite: regression`),
  whether or not the fix added a product test.
- The comparison of the two sets is kept in this repository's issue "Test
  inventory: product tests vs release case library".

## 4. Method for a release candidate

Approved by the product owner on 2026-11-26 unless marked otherwise.

1. **Change list**: every PR merged since the last release, and what it
   touches.
2. **Plan**: `release-checks/<version>/plan.json`: suite A (every automated
   case), suite B (one confirmation per fix in this candidate), suites C and D
   (acceptance of new features; install, update, first run). The plan names
   one commit of this repository. After approval the plan, the cases and the
   rules are frozen; a change is a new plan version and the affected part runs
   again.
3. **Entry check**: packages published and hashes match; plan frozen;
   baselines in place; one smoke send works on each machine.
4. **Execution**: one case, one throwaway world (own home, host, browser,
   fixture provider, temp folder, deleted when the case ends). Every case runs
   to the end. Results are PASS, FAIL, ERROR (no verdict) or SKIP (only a
   reason the plan declares). FAIL and ERROR run again 3 times after the full
   run; re-runs never replace the first result. Nobody investigates, fixes or
   changes rules during the run.
5. **Filing**: at the end of each machine's run the runner files every
   product FAIL as an issue itself (`harness/run/file-issues.mjs`),
   deduplicated by case ID and failure wording, commenting on an existing
   issue, never reopening a closed one. ERROR results are harness gaps, filed
   here. No review step comes first (product owner, 2026-11-28).
6. **Report**: `report.mjs` per machine, results next to the baseline, exit
   criteria one by one.
7. **Triage** on each issue: root cause in code (`git log`/`blame` over the
   release range, the chain "PR #N changed X, so Z"), proposed severity.
   Severity and blocking are the product owner's.
8. **Fix**: on a clean branch from latest develop, PR, merge; the next
   candidate's plan has a confirmation for it. An issue closes only with
   evidence from a released candidate that contains the fix.

Hard rules:

- No manual steps. A case that needs a person to sign in, click or answer a
  system dialog is a harness defect (record ERROR, file it here). Real-account
  checks use dedicated QA accounts whose secrets live in a QA secret store;
  never the product owner's accounts, never release keys.
- The harness isolates everything and cleans each case's temp folder. A
  machine is never refused; the harness is fixed instead.
- Normal user only (the runner refuses an administrator or root). No skips:
  every case on every platform.
- Never touch a real Jouzu installation or data folder, never stop a process
  the run did not start, never press update, install, sign-out, remove or
  delete outside a throwaway world.
- Flaky (fails, then passes) still counts as FAIL. No quarantine.
- Run documents never list "known failures". "Also fails in the baseline" is
  a fact, never a reason to drop a finding.
- Baseline = the recorded per-case results of the last release (1.1.4).
  The old release is never run again to classify a result.

## 5. Severity

| Level | Meaning (product owner, 2026-11-26) | Label in use today |
|---|---|---|
| S1 | data loss, crash or unusable, security, wasting the user's money (tokens) | `severity: critical` |
| S2 | core function broken with no workaround (send, sessions, sign-in, image tool silently off) | `severity: high` |
| S3 | broken with a workaround, or the UI shows a wrong state | `severity: medium` |
| S4 | cosmetic or wording | `severity: low` |

The right-hand column is a proposed mapping (**open**, see 8.3).

## 6. Exit criteria

Approved 2026-11-26:

1. Every planned case and acceptance item executed (no NOT RUN).
2. 0 regressions against 1.1.4.
3. 0 open S1/S2.
4. Every FAIL and ERROR has an issue.
5. Open S3/S4 only with the product owner's sign-off per item, listed in the
   release notes.

Proposed 2026-11-27 (**open**, see 8.1), user-centred: every main scenario
(U1 new install, U2 update from the last release, U4 everyday chat, U5 sign-in
and models) covered and passing on every platform and language; no S1/S2 a
user would hit; S3/S4 signed off; 0 results still unclassified. Regression
against 1.1.4 becomes information; harness defects do not block, unless they
leave a main scenario uncovered, which then blocks.

## 7. Plan from here to 1.1.5

State on 2026-11-29: the 1.1.5-rc.3 full run finished on all four machine
roles (windows-en, windows-ja, macos, linux-cloud). Product issues #268–#278
are filed with proposed severity labels; harness issues #1–#5 are here.

| # | Step | Owner | Done when |
|---|---|---|---|
| 1 | Merge the case library and runner into this repository | QA, maintainer merges | PR merged |
| 2 | Merge this specification | product owner | PR merged |
| 3 | Severity on #268–#278 (and #137, #145) | product owner | each has its final label |
| 4 | Root cause and fix plan on each S1/S2 issue | developers | written on the issue |
| 5 | Fix harness issues #1–#5 and the coverage-gap issues needed by rc.4 | QA | merged here before the freeze |
| 6 | Product CI runs the browser tests or retires them (8.4) | developers | decided; CI changed |
| 7 | Fixes on clean branches, PRs, merge | developers | merged to develop |
| 8 | Build and publish 1.1.5-rc.4 | maintainer | packages published |
| 9 | Freeze the rc.4 plan: suite A, B (one per fix), C, D | QA, product owner approves | plan commit named |
| 10 | Full run on every machine role, issues filed by the runner | QA (unattended) | "All N cases ran" on each role |
| 11 | Exit check | QA reports, product owner decides | criteria met, or the next candidate starts at step 7 |

Update cases (UPD-*) run only on a clean machine or CI VM until #278 is
fixed, because uninstall assumes the default data folder.

## 8. Open decisions and conflicts

1. **Exit criteria**: keep the 2026-11-26 criteria, or replace them with the
   user-centred ones in section 6?
2. **Smoke failure**: the catalog README says a smoke failure stops the
   release run; the method says a single failure never stops a run.
   Proposal: a smoke failure never stops the run; it is reported first.
3. **Severity labels**: issues use `severity: critical/high/medium/low`; the
   approved scale is S1–S4. Proposal: keep the labels, map them as in
   section 5, and write the S level in the label description.
4. **Product browser tests**: 25 of 29 Playwright specs, including most added
   for fixes since 1.1.4, do not run in CI. Run all of them in CI, or retire
   the ones that are not kept?
5. **Issue filing**: the "QA in CI" proposal said not to open issues
   automatically; the product owner's later rule (2026-11-28) is to file
   automatically with no review. Proposal: the later rule stands, and the
   CI proposal is updated.
6. **QA environment and accounts**: a `qa` GitHub environment holding only QA
   account secrets, and a permanent reviewed workflow that runs the case
   library on each candidate and nightly. Who creates the three QA accounts
   (Shisa paid, Shisa free, ChatGPT)?
7. **Test switches in the product**: sign-in and update cases need the
   Shisa.AI address and the update feed address to be settable by an
   environment variable. If the app has none, adding them is a product change.
8. **Languages**: the catalog's default is four languages (en, ja, zh-Hans,
   zh-Hant); plans run en and ja. Which languages must a release cover?
9. **Where long runs go**: own test machines, CI runners, or both; CI is
   proposed for update cases (clean VM every time).
