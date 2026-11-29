# Skills

Step-by-step procedures for any agent or person working from a fresh clone of this
repository. Each skill is a folder with a `SKILL.md`: a short front matter (`name`,
`description`) and the procedure. They assume no earlier context, no particular agent and
no particular machine; every path they name is in this repository.

| Skill | Use it to |
|---|---|
| [`run-release-qa`](run-release-qa/SKILL.md) | Run the case library against a version of Jouzu Desktop, read the results, and file what failed. |
| [`add-case`](add-case/SKILL.md) | Add a test case or change one: its catalog entry and its code, together. |
| [`promote-baseline`](promote-baseline/SKILL.md) | Make a released version's results the baseline the next versions are compared with. |

Read [`../AGENTS.md`](../AGENTS.md) (the rules) and [`../docs/QA.md`](../docs/QA.md) (the QA
specification) first. Where a skill and those files disagree, the rules and the
specification win; fix the skill in the same pull request.
