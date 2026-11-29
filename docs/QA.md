# Jouzu Desktop QA specification

This specification holds for every release of Jouzu Desktop. It says what QA
checks, at which layer, how a test case must be written, how a defect is
graded and filed, how QA and development hand work to each other, and when
a release candidate may ship. It names no version.
Work for a particular release lives on that release's milestone issues, never
here.

## 1. Purpose

QA works for the people who use Jouzu Desktop. For every milestone release
candidate it
answers one question, without the product owner's involvement: **if this
build ships, will people hit problems, and which ones?**

The people are:

- new users installing for the first time;
- users updating from the last release;
- users updating from an earlier release candidate.

Every supported platform (Windows, macOS, Linux) and every supported interface
language is in scope.

## 2. Principles

1. **Test what ships.** The release decision rests on the published package,
   installed and started as a person would.
2. **Unattended.** No test needs a person to sign in, click, answer a system
   dialog or be present. A test that does is a harness defect.
3. **Isolated.** Each case runs in its own throwaway world and leaves nothing
   behind. A real installation, a real data folder and a real account are
   never touched.
4. **Facts, not opinions.** A test records what happened. It never decides a
   failure is "known", "minor" or "not a regression".
5. **Run everything, then judge.** A run is never stopped, changed or
   investigated while it runs.
6. **Issues are the record.** Every defect is a GitHub issue. No defect list
   lives in a document, report or chat.
7. **QA and development are separate.** They have different cycles and
   neither waits for the other (section 9). QA tests milestone release
   candidates and files what it finds; it does not develop and does not
   analyse root causes. Development analyses and fixes; it does not change
   cases, baselines or verdicts.
8. **Fix the harness, not the scope.** When the harness cannot run something,
   the harness is fixed; the case is never dropped and a machine is never
   refused.
9. **Runs anywhere.** Any agent or person can run QA from a fresh clone of the
   QA repository, on any machine that meets a machine role, or in CI. Nothing
   depends on a particular computer, person or session (section 6.1).

## 3. Test layers

| Layer | Answers | Lives in | Written by | Runs | Blocks |
|---|---|---|---|---|---|
| L1 Unit | Does this function or component behave as written? | product repo, next to the code (`*.test.ts(x)`, `cargo test`) | the author of the change | CI, every PR | the PR |
| L2 Integration | Do host, runtime control and packaging pieces work together? | product repo (`host/tests`, `packaging/desktop/*.test.mjs`) | the author | CI, every PR | the PR |
| L3 Product end-to-end | Does the UI behave correctly against a mocked or source-built host? | product repo (`apps/desktop/e2e/*.spec.ts`) | the author | CI, every PR | the PR |
| L4 Release cases | Will a person using the shipped package hit a problem? | QA repo (`release-checks/cases`, `harness/`) | QA | every milestone release candidate | the release |
| L5 Install, update, first run | Does the package install, update in place and start for a new user on each platform? | QA repo (cases of scenarios U1–U3) | QA | every milestone release candidate, on clean machines | the release |
| L6 UI atlas | What does every screen look like and say, and what changed since the last version? | QA repo (`harness/e2e/ui-states.mjs`, `atlas/`, `viewer/`) | QA | every milestone release candidate | the release (every change marked intended or regression) |

Rules between layers:

- Every test in L1–L3 runs in CI. A product test that CI does not run is
  either added to CI or deleted; a test that runs only by hand does not count
  as coverage.
- L1–L3 prove a change at PR time; L4–L6 prove the shipped package. Both are
  kept on purpose. When a product test passes and the release case for the
  same behaviour fails, that is a product defect.
- Every fixed defect gets one L4 regression case, whether or not the fix also
  added an L1–L3 test.
- Every change in a release candidate is traced to at least one L4–L6 case
  that would catch a defect it introduces. A change with none gets a case
  before the candidate's plan is frozen.

## 4. User scenarios

Every L4–L6 case belongs to one scenario. Main scenarios (★) must be covered
and pass on every platform and language for a release to ship.

| ID | Scenario |
|---|---|
| U1 ★ | New install and first run |
| U2 ★ | Update from the last release |
| U3 | Update between release candidates |
| U4 ★ | Everyday chat: send, reply, stop, queue, drafts, attachments, several sessions |
| U5 ★ | Sign-in, sign-out and models |
| U6 | Provider or network trouble |
| U7 | Runtime trouble |
| U8 | Settings and environment |
| U9 | Saved sessions |
| U10 | Image tool |
| U11 | Folders and workspaces |
| U12 | Security |

A new scenario is added here, by a change to this specification.

## 5. Test case standard

A case is one entry in `release-checks/cases/*.yaml` and one implementation
in a playbook under `harness/e2e/`, with the same ID. `catalog:check` must
pass: the runner refuses to start when catalog and code disagree.

### 5.1 Required fields

| Field | Rule |
|---|---|
| `id` | `AREA-NNN` (`INST`, `UPD`, `START`, `CHAT`, `SESS`, `PROV`, `RT`, `SET`, `INPUT`, `SIGN`, `IMG`, `SEC`, `UI`, `REG`). Permanent: never changed, never reused. Regression cases are `REG-<issue number>`. |
| `title` | What the person does and sees, in one line, in plain words. |
| `suite` | `smoke` (most used paths, run first), `main`, `regression`, `abnormal`. |
| `scenario` | One of U1–U12. |
| `priority` | Order to write and run. Not the severity of a failure. |
| `type` | `functional`, `performance`, `install`, `update`, `security`, `i18n`. |
| `purpose` | What must hold for the person, and why the case exists. |
| `preconditions` | The world the harness builds (`user`, `new-user`, `shisa-stand-in`, `installed-app`, `installed-package`) and any further state. Everything a case needs is built by the harness. |
| `data` | The fixture data used. Never real user data. |
| `steps` | A list of `{do, expect}`. `expect` is what a person sees or can check, not an internal value, unless the case is about that value. |
| `limits` | Every numeric threshold with `by`: who set it. A threshold nobody set is measured and recorded, not judged. |
| `languages`, `platforms` | Default: all supported. A narrower list needs a reason in the entry. |
| `automation` | `automated` with `impl`; `planned`; `gap` with `reason`; `deferred` with who decided and why. |
| `links` | The issues the case was written for or has found. |

### 5.2 Evidence

Every result keeps: the result, every failed check in plain words, the
screenshots at each failed check and at the end, the host and runtime logs,
the timings the case measures, and the processes it left running. Evidence
holds only fixture data. Small files only; the world itself is deleted.

### 5.3 Isolation and cleanup

- One case, one world: its own home, data folder, host, browser, fixture
  provider and temp folder.
- The world is deleted when the case ends, after a PASS, FAIL, ERROR, time-out
  or crash alike. The runner checks disk space before each case.
- A case stops only processes it started. It never presses update, install,
  sign-out, remove or delete outside its own world.
- Install and update cases run on a clean machine or a fresh CI VM, never on a
  machine with a person's installation.
- A case's result never depends on the order cases run in.

### 5.4 What a case must not do

- Skip itself, except for a reason the plan declares.
- Say "known", "flaky", "minor" or "not a regression".
- Loosen a check in the same change that makes it pass.
- Depend on a person, a real account, a native system dialog or the network
  beyond what the world provides.

## 6. Test data, accounts and environments

- Model replies come from the harness's fixture provider (deterministic
  replies, switchable faults).
- Sign-in, plans and update feeds come from local stand-in servers started by
  the harness. The app must let a test point it at them through an
  environment variable or setting; a missing switch is a product issue.
- Checks that must use a real provider use dedicated QA accounts only. Never
  the product owner's accounts, never release keys, never interactive
  sign-in. The harness writes the credentials into the throwaway home.
- The QA repository is public and never contains an account, password, key,
  token or any personal information. Whoever runs QA configures credentials
  locally: environment variables or an untracked local config file. The
  repository documents them only by placeholder names (for example
  `JOUZU_QA_SHISA_KEY`); CI reads them from repository or environment
  secrets. A case whose credential is not configured records ERROR.
- Every run is as a normal user. The runner refuses an administrator or root.
- This repository is public: fixture data only, `tools/scan-public.mjs` before
  every commit, machine roles instead of machine names, and security problems
  reported privately, never in an issue.

### 6.1 Machine roles and portability

- A machine role (for example a clean Windows account, a Windows account with
  the last release installed to update from, a clean macOS account, a clean
  Linux account) is a list of requirements: operating system, a normal user
  account with no Jouzu Desktop of its own, tools, network access and the
  secrets it needs. A role never names or means a particular computer.
- Everything a run needs comes from the QA repository, the published
  packages, or a named secret in the QA secret store. Nothing comes from a
  particular computer's files, paths, installed apps, sign-ins, or an agent
  session's memory.
- Every role has a CI job that can run it. A role a CI runner cannot provide
  states why, and any machine that meets its requirements can run it from the
  same instructions.
- A step that works only on one machine, only for one person, or only from
  one session is a harness defect, filed in the QA repository.

## 7. Results

| Result | Meaning |
|---|---|
| PASS | Every check held. |
| FAIL | A check did not hold. A finding. |
| ERROR | No verdict: time-out, crash, the world did not start, or an undeclared skip. A finding. |
| SKIP | Only for a reason the plan declares for that platform. |
| NOT RUN | Planned but not started. Blocks the release. |

- Every FAIL and ERROR runs again 3 times after the full run. Re-runs are
  recorded beside the first result and never replace it.
- A case that fails and then passes is a FAIL.
- Each result is compared with the recorded result of the same case in the
  last release (the baseline): `REGRESSION`, `also fails in baseline`, `fixed
  since baseline`, `same`, `no baseline record`, `N/A`. This label is
  information. It never decides whether a finding is filed or fixed. The old
  release is never run again to produce it.

## 8. Defects

### 8.1 Classes and where they go

| Class | What | Filed in |
|---|---|---|
| Product defect | A person using the package would hit it. | product repo issues |
| Harness defect | The cause is the harness, a machine, isolation, or a manual step. | QA repo issues, label `qa-harness` |
| Coverage gap | A behaviour or change with no case. | QA repo issues |
| Unclassified | Cannot yet tell product from harness. | QA repo issue, resolved before the exit check |

Security problems go privately to the maintainers, never to an issue.

### 8.2 Filing

- The runner files every product FAIL itself at the end of each machine's
  run, with an initial severity label (section 8.3). Nothing is held for
  review: no person approves an issue before it is filed.
- One issue per defect. An open issue naming the same case and describing the
  same failure gets a comment with the new evidence. A closed issue is never
  reopened by the filer; it is listed for people to decide. Filing the same
  run twice adds nothing.
- An issue says: who hits it, in which scenario, what they see, the
  consequence, the platforms and languages, the case ID, the build, and the
  evidence.

### 8.3 Severity

QA guesses an initial severity from what the person sees and puts the label
on the issue when filing it, serious ones included. Development may change it
during root-cause analysis, together with the product owner. Severity is by
impact on the person, never by whether the last release had it too.

| Level | Label | Meaning | Examples |
|---|---|---|---|
| S1 | `severity: critical` | Data loss, crash or unusable app, security, or the person's money wasted | sessions lost after an update; the app does not start; tokens spent on requests that never show a reply; an agent tool can read the host's credentials |
| S2 | `severity: high` | A core function broken with no workaround | a new user's first run never reaches a usable chat; sending gets no reply; sign-in fails; a queued message is dropped silently; the image tool is off while the UI shows it on |
| S3 | `severity: medium` | Broken with a workaround, or the UI shows a wrong state | a raw error text instead of a plain message; a control offered that does nothing; a status that contradicts the screen |
| S4 | `severity: low` | Cosmetic or wording | a misaligned element; an untranslated word |

### 8.4 After filing

- Root-cause analysis belongs to development, in development's own process,
  together with the product owner where needed. QA writes no root cause.
- A fix is made through a PR to develop. QA adds a regression case for it
  (section 3) and confirms it in the next milestone release candidate that
  contains it (suite B).
- An issue closes only with evidence from a published milestone release
  candidate that contains the fix.

## 9. Cycles

A milestone is a release. QA tests the release candidates of each release
milestone.

QA and development run separate cycles. A QA round tests one milestone
release candidate. Between rounds, development works on its own.

### 9.1 Development cycle

- Development may work on anything and open any PR at any time.
- Only PRs in the current milestone are merged into develop. Other PRs stay
  open, unmerged, until they are in a milestone.
- Whatever is merged into develop is the content of the next release
  candidate.
- After each QA round, development takes the filed issues into its own
  process: root cause, severity review with the product owner, fix.
- Development never waits on QA, and QA never waits on development. The
  release candidate under test is never changed during its round.

### 9.2 QA round for a milestone release candidate

1. **Change list**: every PR merged since the last tested release candidate,
   and what each touches (UI, host, runtime, packaging, platform).
2. **Impact**: per change, the scenarios it touches and the cases that cover
   them; missing cases are written first (section 3).
3. **Plan**: `release-checks/<version>/plan.json`: suite A (every automated
   case on every platform and language), suite B (one confirmation per fix in
   this candidate), suite C (new features), suite D (install, update, first
   run). It names one commit of the QA repository. Once the plan is approved,
   plan, cases and runner are frozen; any change is a new plan version, and
   the affected part runs again.
4. **Entry criteria** (all must hold before the run starts):
   - the candidate is published and every package's hash matches;
   - the plan and the QA commit are frozen;
   - the baseline of the last release is in place for every platform that had
     one;
   - every case in the plan is `automated`, or is listed as not covered;
   - a smoke send gets a reply on every machine role.
5. **Execution**: the runner on every machine role and in CI, unattended,
   every case to the end, re-runs last.
6. **Suspension**: the run stops only when the package under test is replaced
   or the smoke check fails on that machine role; it then starts again from
   the beginning. A failing case never stops a run.
7. **Filing**: automatic, as in section 8.2.
8. **Report**: one report per machine role, then one summary: product defects
   first, then main-scenario coverage per platform and language, then harness
   defects, then the exit criteria one by one.
9. **Hand-off**: the round ends with the issues filed and the report
   written. Development takes them from here (section 9.1).
10. **Decision**: the product owner ships, or the milestone goes on and its
    next release candidate starts a new round at step 1.

### 9.3 Hotfix

**When.** A released version has a serious defect that people are hitting,
and the fix cannot wait for the next milestone.

**Why.** To fix that one defect and get the fix to people quickly. A hotfix is
never released without QA.

**What QA verifies.**

1. The defect is fixed: the hotfix's confirmation case and its regression
   case pass.
2. The fix broke nothing else: the full suite runs on every platform and
   language, and each result is compared with the baseline of the released
   version the hotfix patches.

**Verdict.**

- The hotfix fails as soon as any case is worse than that baseline, or the
  defect is not fixed. QA stops the hotfix there and it goes back to
  development.
- The hotfix passes only when the full suite has run, no case is worse than
  the baseline, and the defect is fixed.

**Scope.** Defects the released version already had are out of scope. QA does
not chase them or file issues for them in a hotfix round; they belong to the
normal milestone.

## 10. Exit criteria

A release candidate ships only when all of these hold:

1. Every planned case and acceptance item was executed: no NOT RUN.
2. Every main scenario (★) is covered and passes on every platform and
   language.
3. No open S1 or S2 product defect, by the severity on the issue at the time
   of the decision.
4. Every FAIL and ERROR has an issue.
5. Every open S3 and S4 defect is signed off by the product owner and listed
   in the release notes.
6. No unclassified finding remains.
7. Every change the atlas lists is marked intended (with its issue or PR) or
   has a regression issue.

## 11. Roles

| Role | Does | Does not |
|---|---|---|
| Product owner | Sets milestones, release scope and thresholds; approves plans; reviews severity with development; decides to ship | Run or watch tests; hold issues for review |
| Developers | Write L1–L3 tests with each change; analyse root causes; review severity with the product owner; fix; merge only milestone PRs into develop | Change cases, baselines or verdicts in the QA repo; wait on QA |
| QA | Owns L4–L6, the harness, the plans and the reports; tests milestone release candidates; files issues automatically with an initial severity; adds regression cases and confirms fixes | Develop product code; analyse root causes; decide shipping |
| Maintainers | Merge in both repositories; publish candidates | Merge their own change as intended in the atlas |

## 12. Changing this specification

This file changes only by a pull request to the QA repository that the product
owner approves. A rule that applies to one release only does not belong here;
it goes on that release's milestone issues.
