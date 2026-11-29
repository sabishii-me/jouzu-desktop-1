---
name: add-case
description: Add a Jouzu Desktop test case to the case library, or change one - its catalog entry in release-checks/cases/*.yaml and its code in a harness/e2e playbook, together, checked by the catalog and tried in a world.
---

# Add or change a test case

A case is two things with the same name: an entry in `release-checks/cases/<area>.yaml` (what
is tested) and a case in a playbook under `harness/e2e/` (the code). They are changed in the
same pull request. Read `release-checks/cases/README.md` (the fields) and `docs/QA.md`
section 5 (the case standard) first.

## Steps

1. **Find out whether it exists.** Search `release-checks/cases/CASES.md` and the YAML for the
   behaviour and for the product issue number. Extend an existing case when the new check is
   on its path; add a case only for a new path.
2. **Pick the ID.** `AREA-<n>`: the next free number of the area (`CHAT`, `SESS`, `START`,
   `INST`, `UPD`, `PROV`, `RT`, `SET`, `INPUT`, `UI`, `SIGN`, `IMG`, `SEC`, `FOLD`, `MCP`), or
   `REG-<issue>` for a regression case of one fixed product issue. An ID is never reused or
   renamed.
3. **Write the entry** in the area's YAML: `id`, `title` (what the person does and sees),
   `suite`, `scenario` (U1 to U12), `priority`, `type`, `purpose`, `preconditions.world`,
   `steps` (each `{do, expect}`: what a person sees, not internals), `languages`, `platforms`,
   `links` (issue numbers only, `"#123"`), and `limits` for any number it fails on, each with
   `by` naming who set the number. A number nobody decided is recorded (`c.metric`), not
   judged. Set `automation.status: automated` and
   `impl: { file: <playbook>.mjs, case: "<ID> <title>" }`.
4. **Write the code** in the playbook that fits:
   - `harness/e2e/release-playbook.mjs`: main user paths, with `release("<ID> <title>", "<scenario>", "<purpose>", async c => { ... }, ["en", "ja"], <world or null>)`;
   - `harness/e2e/abnormal-playbook.mjs`: failures of the provider, network, runtime or files,
     judged with the shared rules (`judgeRecovers`, `judgeNoEndlessWait` and others from
     `harness/e2e/playbook-kit.mjs`);
   - `harness/e2e/update-playbook.mjs`: in-app updates (Windows).

   Use what the kit and the world give you: the fixture provider's scripted replies and faults
   (`harness/e2e-runtime/fixture-server.mjs`), and the world's control endpoints (`/runtime/*`,
   `/host/*`, `/file`, `/list`, `/app/*`, `/update/*`, listed in
   `harness/e2e-runtime/abnormal-exam.mjs`). Find elements by the accessible names a person
   reads, in each language. Record `c.fail("<what the person saw>")` for each broken
   expectation, `c.note` for facts, `c.metric` for timings. When the precondition could not be
   made, record no verdict (`c.noVerdict(...)` in the release and update playbooks,
   `c.record.skipped = true` with a `c.note` in the abnormal playbook), never a PASS. The
   runner records it as ERROR unless the plan declares a skip for that platform.
5. **Check and generate:**

   ```
   npm run catalog:check      # entry and code agree (name, languages, world)
   npm run catalog:table      # rewrites release-checks/cases/CASES.md; never edit it by hand
   ```

6. **Try it in a world** against a package (see the skill `run-release-qa` for the app
   variables), the case alone:

   ```
   ABN_PLAYBOOK=release-playbook.mjs ABN_ONLY="<ID>" ABN_LANGS=en ABN_OUT=../try-<ID> \
     node harness/e2e-runtime/abnormal-exam.mjs
   ```

   Or through the runner with a plan of `{"select": {"ids": ["<ID>"]}}` and `--no-issues`. It
   must PASS on a build without the bug. For a regression case it must also FAIL on a build
   that has the bug, when one exists.
7. **Commit** after `node tools/scan-public.mjs` passes, with the case ID in the message, and
   open a pull request.

## Never

- Loosen a check in the same change that makes it pass, or make a check pass by skipping it.
- Write "known", "minor" or "not a regression" in a case.
- Touch a real data folder, or stop a process the case did not start.
- Change a case during a test round. The change waits until the round is over.
