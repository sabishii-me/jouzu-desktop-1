---
name: promote-baseline
description: After a Jouzu Desktop version is released, make its final release run the baseline that later versions are compared with (release-checks/baselines/<version>/<platform>-<language>.txt), through a pull request.
---

# Promote a released version's results to the baseline

Later runs compare each case with the same case in the baseline version
(`run-suite.mjs --baseline <version>`). A baseline is the recorded result of the **released
package** of a **released version**. It is never re-run and never edited by hand.

## When

The version has shipped (its release is published at
https://github.com/shisa-ai/jouzu-desktop/releases and is not a release candidate the product
owner rejected). You have the run folder of the final run of each machine role, made with the
skill `run-release-qa`, from the package that shipped.

## Steps

The usual way is the workflow `promote-baseline` (Actions > promote-baseline > Run workflow):
give the released version and the IDs of the final run of each role. It does steps 1 to 4
below and opens the pull request. By hand, from run folders you have:

1. Check each run folder: `run.json` names the released version, the role, and the package
   (`app` lists `ABN_INSTALL`, `ABN_SHELL` or `ABN_APP`, not `ABN_HOST`). `report.md` shows no
   NOT RUN. A source build is never promoted.
2. On a branch of this repository, for each role's run folder:

   ```
   node tools/promote-baseline.mjs --run <run folder>
   ```

   It writes `release-checks/baselines/<version>/<platform>-<language>.txt`, one per
   language. The files have the same form as `results.txt`, with first results only and a
   header naming the version, platform, role, kind of build and harness commit. It refuses to
   overwrite an existing file. Pass `--force` only when the existing file is from an earlier
   run of the same package and the pull request says why.
3. Check that the new baseline reads: `node harness/run/report.mjs --out <run folder> --baseline <version>`
   gives `same` for every case.
4. Run `node tools/scan-public.mjs` on the new files and commit them with
   `Baseline <version>: <platforms>`. Open a pull request. Only QA and the maintainers merge
   it.

## Never

- Edit a result line, remove a FAIL or ERROR, or merge results from different runs into one
  file.
- Promote a release candidate that did not ship, a source build or a partial run.
- Put a machine name, personal path or token in a header.
