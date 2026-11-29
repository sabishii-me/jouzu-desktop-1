#!/bin/sh
# Self-test of the runner with a stand-in exam: no app, no browser. check.mjs compares the
# run with the verdicts the runner must give (every case recorded, Hangs/Crashes as ERROR,
# re-runs, declared and undeclared skips, flaky, NOT RUN, not covered, the severity guess,
# the machine roles) and ends with "N/N expected verdicts correct"; any wrong one fails.
set -e
here=$(cd "$(dirname "$0")" && pwd)
out=$(mktemp -d)
RUN_SELFTEST=1 RUN_EXAM="$here/fake-exam.mjs" RUN_CATALOG="$here/cases" ABN_LANGS=en,ja node "$here/../run-suite.mjs" --version selftest --baseline previous --baselines "$here/baselines" --plan "$here/plan.json" --out "$out" --role selftest
mkdir -p "$out/accept" && echo shot > "$out/accept/c1.txt"
RUN_SELFTEST=1 node "$here/../record.mjs" --out "$out" --plan "$here/plan.json" --role selftest --id C1 --result PASS --actual "It opened" --evidence accept/c1.txt
node "$here/../report.mjs" --out "$out"
echo "Report: $out/report.md"
node "$here/check.mjs" --out "$out"
