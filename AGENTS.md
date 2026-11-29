# Working in this repository

This repository is QA for Jouzu Desktop and is worked on by agents as well as
people. Read this before changing anything.

Everything needed to do the work is in this repository. The procedures are in
[`skills/`](skills/README.md), one folder per task, each with a `SKILL.md`:

- `skills/run-release-qa/SKILL.md`: run the cases against a version, read the
  results, file what failed.
- `skills/add-case/SKILL.md`: add or change a case (catalog entry and code together).
- `skills/promote-baseline/SKILL.md`: make a released version's results the baseline.

The QA specification is [`docs/QA.md`](docs/QA.md). Where a skill and these rules
or the specification disagree, the rules and the specification win.

## Rules

- Run the app only through `harness/e2e-runtime/abnormal-exam.mjs`: it uses a
  throwaway home and data folder. Never point anything at a real data folder,
  and never stop a process you did not start.
- The harness records and judges what a person sees; it never changes the app.
  A problem in the app is reported, not fixed here.
- Never loosen a check in the same change that makes it pass.
- Never press update, install, sign-out, remove or delete in the app.
- Everything in this repository is in English.
- This repository is public. Record only fixture data, run
  `node tools/scan-public.mjs` before each commit, and never commit anything it
  flags. On a machine without `QA_PRIVATE_WORDS` it checks keys, tokens,
  personal folders and e-mail addresses and says that private names were not
  checked; the `checks` workflow, which has the list as a repository secret,
  checks them on every pull request and every push to main, and must pass.
- No account, password, key or token is ever in this repository. Whoever runs
  QA sets them locally as environment variables (`QA_BOT_TOKEN`,
  `JOUZU_QA_SHISA_KEY`, `JOUZU_QA_SHISA_FREE_KEY`, `JOUZU_QA_CHATGPT_AUTH`);
  CI reads them from the `qa` environment's secrets.
- Nothing depends on a particular computer, person or session. A machine role
  (`harness/run/common.mjs`, `ROLE_REQUIREMENTS`) is a list of requirements,
  and any machine that meets them, or its CI workflow, can run it.
- A security problem found while testing is never written here, in an issue or
  in a commit: tell the maintainers privately.
- Work on a branch and open a pull request. Only QA and the maintainers merge;
  an author of product code never marks their own change as intended.

## Cases

- Every case is one entry in `release-checks/cases/*.yaml` and one `add(...)`
  in a playbook under `harness/e2e/`, named the same. Change both together;
  `npm run catalog:check` must pass and `npm run catalog:table` rewrites `CASES.md`.
- An ID is permanent. A case no longer run keeps its ID with
  `automation.status: deferred` and a note saying whose decision it was.
- A case records facts (PASS/FAIL, what was seen, evidence). It never says
  "known", "minor" or "not a regression", and never skips itself without a
  reason the plan declares.
- A number a case fails on must say who set it (`limits[].by`); a line nobody
  decided is recorded, not judged.
- A test round runs one frozen commit of this repository. Fixes wait until the
  round is over.
- One-off scripts and run output do not go in this repository.

## The atlas

- A state id is stable: `<flow>--<state>`, lower case, words joined by `-`.
  Changing an id loses its history; rename only with a reason in the commit.
- One state = one screenshot + its words. Add states to `harness/e2e/ui-states.mjs`
  in the flow they belong to.
- Record with `tools/atlas-build.mjs`; never edit `atlas/` by hand.

## Open work

Open work is tracked in this repository's issues, one issue per item; this file holds only rules.
