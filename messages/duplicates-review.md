# Semantic duplicates in the message catalog — reviewed against the code

Catalog: [`catalog.json`](catalog.json), collected from develop c2602c6. Every group from the first pass was checked at the place each text is produced and the place it is shown. Nothing is merged yet.

## Verdict labels

- **Same on screen**: the user can see two or more of these texts for the same state. Merge.
- **Same message, second copy**: the user sees one localized sentence; the other entry is an English copy of it that our own code produces (the original text under Details, or a second code path). It disappears when that code returns only a code.
- **Not the same**: different states or actions; the first pass grouped them wrongly.
- **Unused**: no code shows it.

## Summary

| # | Group | Verdict |
|---|---|---|
| 1 | Session or warm runtime could not start | Same on screen (two subgroups); host texts are second copies |
| 2 | Runtime not available / did not answer | Same on screen: two code-to-text tables |
| 3 | Starting / opening (progress) | Same on screen: three texts for opening a session |
| 4 | Installation damaged | Same on screen, conflicting advice; one entry is not the same |
| 5 | Cannot reach Jouzu | Same on screen: two tables; plus a wrong mapping |
| 6 | Window not allowed | Same on screen: two tables |
| 7 | Request answered or expired | Same on screen: two tables; host words not shown |
| 8 | Session not open | Partly: two tables; one host text reaches the screen |
| 9 | Session ended by an error | Same on screen: three causes, one action |
| 10 | No model | Same on screen; one entry is not the same |
| 11 | Model not offered | Partly; settings entries are not the same |
| 12 | Flow is holding the message | Same on screen: three wordings, two names |
| 13 | Reply failed | Partly; one unused, one label |
| 14 | Sign-in refused | Same on screen across surfaces; one unused, one not the same |
| 15 | Sign-in did not complete | Same on screen; control.mjs texts are second copies |
| 16 | Sign-out not confirmed | Not the same, but wording overlaps |
| 17 | Settings failures (UI and control.mjs) | Same message, second copy, both on screen with different advice |
| 18 | Environment settings (host and shell) | Not on screen: shell copy is unused code |
| 19 | Active Jouzu version (host and shell) | Same text in two programs; app and terminal |
| 20 | Image checks | Second copies; shell paste/drop path differs |
| 21 | Image could not be read | Second copies |
| 22 | Video URL checks | Second copies |
| 23 | Image generation: account | Second copies; extension words differ between providers |
| 24 | Image generation: busy / failed | Second copies |
| 25 | Image generation: providers unknown | Partly |
| 26 | File missing | Same on screen across panels |
| 27 | Not a file | Second copies |
| 28 | Outside the workspace | Second copies; one entry is not the same |
| 29 | Relative path / could not read / reveal | Second copies |
| 30 | Folder unavailable | Same on screen across panels |
| 31 | Links and copying | Links: second copies. Copy: same on screen |
| 32 | Installation failed | Same on screen; host English reaches the screen |
| 33 | Installation path too long | Same on screen: two features, two texts |
| 34 | Git Bash missing | Same on screen, conflicting advice |
| 35 | Windows Terminal missing | Partly |
| 36 | Updates not available | One on screen; two unused |

## Problems found beyond duplicates

1. **Two code-to-text tables.** `chat-text.ts` (`CODES`, localized, used by `explain`) and `runtime-errors.ts` (`CODE_MESSAGES`, English only, used by `describeError`) map the same host codes to different sentences. `describeError` output is shown as the main text for a prompt answer (`chat-workspace.tsx:1475`), a message that was not sent (`session-store.ts:493`), and a runtime install request (`App.tsx:199`, `:541`), so those places show English in every language and use other words than the rest of the app.
2. **Host and install text on screen.** `installationFailureText` falls back to the host's `params.message` (`i18n.ts:153`), and `app-view.ts:332` rejects with it; `explainError` shows `failed + raw` for `invalid-request` (`runtime-errors.ts:83`), so texts such as "Unknown session path" reach the main sentence.
3. **Wrong code.** A dropped connection to the host is thrown as `runtime-unavailable` (`api/host-client.ts:117`, `:222`, `:229`), so the user reads "The runtime is not available right now" when Jouzu itself was unreachable.
4. **Codes without a sentence.** `prompt-not-found` and `model-resolving` have no entry, so they fall back to the generic text of the action.
5. **Text parsed for meaning.** `chat-workspace.tsx:766` and `:1005` test the English of `describeError` with regular expressions to decide on recovery; `session-notices.ts:58` reads the runtime's notice text.
6. **Unused entries.** `reply.reply-failed`, `provider.check-auth-failed`, `setup.setup-runtime-missing`, `update.no-updates`, `update.jouzu-update-pending`; the shell's `environment_read` / `environment_save` commands are registered but the UI uses the host.

## Groups

### 1. Session or warm runtime could not start — Same on screen (two subgroups)

| Id | Text | Where it is shown |
|---|---|---|
| `start.warming-failed` | The Jouzu runtime could not start. | Start loading screen, warm runtime failed (`App.tsx:734`) |
| `start.warm-failed` | The runtime for this folder could not start. | Sidebar folder row, same warm runtime failed (`chat-workspace.tsx:1712`) |
| `session.failure-runtime-unavailable` | The runtime could not start. | Session ended, code `runtime-unavailable` |
| `session.failure-attach` | The runtime could not open this session. | Session ended, code `session-attach-failed` |
| `session.failure-switch-cancelled` | The runtime refused to open this session. | Session ended, code `session-switch-cancelled` |
| `session.new-session-failed` | A new session could not be started. | Start page, new session request failed |
| `file.open-failed` | This session could not be opened. | Opening an existing session failed |
| `session.runtime-could-not-start`, `session.could-not-start-runtime`, `start.could-not-start-runtime`, `session.could-not-restart-runtime`, `session.runtime-cancelled-session-switch`, `session.runtime-could-not-start-2` | host and `warm-runtime.ts` texts | Details only |

- The first two are one state (the warm runtime of a folder failed) shown in two places with two words.
- The three session failures all end in the same Restart action; the user cannot tell them apart.
- New session and open session are different actions: not the same.

### 2. Runtime not available / did not answer — Same on screen

`request.code-runtime-unavailable` / `request.model-runtime-not-available-right` and `request.code-runtime-timeout` / `request.model-runtime-did-not-respond` are the two tables of problem 1 for the same codes ("runtime" vs "model runtime"). Host texts (`session.runtime-not-ready`, `session.runtime-did-not-answer*`, `start.warm-runtime-did-not-answer`) are Details. `host.runtime-not-ready-yet` has code `models-unavailable` (the model list is not ready): **not the same**.

### 3. Starting / opening — Same on screen

| Id | Text | Where |
|---|---|---|
| `start.starting-session` | Starting session… | Booting screen; a turn in phase `starting` |
| `start.opening-session` | Opening session… | Conversation area before a session id; composer status |
| `start.warm-session` | Opening the session | Start loading screen, step |
| `start.starting` | Starting… | Composer status while starting |

The four name the same step. `common.connecting` (connecting to the host), `setup.launching` (opening the app) and `start.warming` (runtime start with a seconds counter) are different states: **not the same**, though `start.warming` breaks the standard (internal word, counter).

### 4. Installation damaged — Same on screen, conflicting advice

`system.repair` "Repair the installation", `shell.jouzu-application-files-are-missing` "Please repair", `session.jouzu-s-bundled-runtime-missing` / `session.jouzu-s-bundled-node-js` / `settings-service.jouzu-s-bundled-node-js` "Reinstall Jouzu", `shell.installation-has-no-ui-files` "Reinstall Jouzu Desktop": one state, three different instructions. `request.code-runtime-not-ready` "is being installed" is a different state (install in progress): **not the same**; `install.jouzu-s-runtime-not-installed` is its host copy. `setup.setup-runtime-missing` is **unused**.

### 5. Cannot reach Jouzu — Same on screen

`request.code-network` and `request.cannot-reach-jouzu-check-app`, `request.code-unauthorized` and `request.window-lost-connection-jouzu-reload`: identical texts in the two tables. `request.event-stream-failed`, `request.event-stream-ended`, `request.host-request-failed` are Details, but see problem 3: the event-stream ones are shown as "runtime not available".

### 6. Window not allowed — Same on screen

`chat-text.ts` maps `forbidden` and `prompt-forbidden` to one sentence; `runtime-errors.ts` has two. `host.client-lacks-prompts-capability` is Details.

### 7. Request answered or expired — Same on screen (two tables)

UI texts identical in both tables. Host words ("Prompt", "Approval", "Question") are Details only. `prompt-not-found` has no sentence (problem 4).

### 8. Session not open — Partly

`request.code-session-not-found` "This session is no longer open." vs `request.session-no-longer-open-select` adds "Select it in the sidebar to reopen it.": two tables. `request.code-session-stopped` with host `session.session-not-runnable`: second copy. `session.unknown-session-path` is sent as `invalid-request` and reaches the main text (problem 2). `session.session-unavailable` is a composer status label: **not the same**.

### 9. Session ended by an error — Same on screen

`session.failure-default`, `session.failure-runtime-crashed`, `session.failure-runtime-error`: three causes, one Restart action, shown in the same place.

### 10. No model — Same on screen

`composer.send-no-model` (checked before sending, `chat-workspace.tsx:746`) and `request.code-no-model` (host refused the send) are one state at two moments. `session.session-s-runtime-has-not` has code `model-resolving` (model not known yet, retryable): **not the same**, and it has no sentence (problem 4).

### 11. Model not offered — Partly

`request.code-model-unavailable` (refused before sending) and `reply.reply-model-unavailable` (provider refused during a reply) mean the same to the user and have the same action (choose another model); one blames "the runtime", the other "the provider". `settings-service.unknown-model` / `invalid-model` are settings form checks: **not the same**.

### 12. Flow is holding the message — Same on screen

`flow.flow-holding` (banner, `chat-live.tsx:85`), `request.code-message-held` (tooltip on the queued message, `session-alerts-view.tsx:64`) and the fallback in `session-notices.ts:59` are one sentence written three ways, with "Flow" and "Flow control". `flow.held-by-flow` is the badge label on the message: keep as a label. `session.flow-control-holding-message` is the host copy.

### 13. Reply failed — Partly

`reply.reply-other` (fallback) and `reply.reply-provider-error` are both "the reply failed" with no action difference. `reply.reply-failed` is **unused**. `common.error` (settings and folders fallback) and `request.something-went-wrong` are the two tables again. `common.failed` is the update row's status label: **not the same**.

### 14. Sign-in refused — Same on screen across surfaces

`account.shisa-refused` (Shisa.AI card), `reply.reply-auth` (reply record), `image-generation.image-why-sign-in-refused` (image provider row): one condition, three wordings. Extension texts (`saved-sign-key-not-accepted`, `sign-again-generate-images`) are second copies. `account.credential-refused` "Key refused" is a status label: keep. `provider.check-auth-failed` is **unused**. `settings-result.fail-refresh-catalogs` is any refresh failure, not a refused sign-in: **not the same**, but its text names that cause (the P4 branch rewrites it).

### 15. Sign-in did not complete — Same on screen

`settings-result.fail-shisa-login` and `settings-result.fail-provider-oauth` differ only by provider. The control.mjs texts are shown under Details with other advice (see 17).

### 16. Sign-out not confirmed — Not the same

`account.sign-out-unconfirmed` is shown after a sign-out that cleared this device but could not confirm the server side; `settings-result.fail-shisa-logout` is the operation failing, yet its text describes the unconfirmed case. Reword, do not merge.

### 17. Settings failures — second copy, both on screen

Each settings failure shows the UI sentence (`settings-result.fail-*`) as the main text and the control.mjs sentence (`settings-service.could-not-*`, `control.mjs:307–321`) under Details (`App.tsx:123`), with different advice ("Refresh its state", "Check the provider selection"). `catalog-decision-failed` and `catalog-refresh-failed` are thrown inside control.mjs and replaced by those sentences.

### 18. Environment settings — not on screen

Identical texts in `host/src/environment.rs` and `src-tauri/src/environment.rs`. The UI saves through the host (`App.tsx:229`); the shell commands are registered (`main.rs:491`) but not called. Remove the shell copy; no message work.

### 19. Active Jouzu version — two programs

`host/src/control/app.rs` (app) and `src-tauri/src/bin/console.rs` (terminal console) carry the same internal texts. Low user exposure; keep one set when both return codes. Same for "Cannot run a desktop helper" and "Windows directory unavailable".

### 20–22. Image and video checks — second copies

Client checks throw `InputError(code, English)`; the code picks the localized sentence and the English goes under Details, identical to it (`input-error.ts`). Host checks in `session.rs` are a guard for other clients. The shell's paste and drop path (`src-tauri/src/attachments.rs`) has its own wording and limits ("between 1 byte and 10 MB", "{bytes} bytes; the limit is 10 MB"): this one differs from the composer's rule and is **same on screen**.

### 23–24. Image generation: account, busy, failed — second copies

The tools panel shows the localized `image-why-*` by code; the extension texts are the original reason (Details, tool result). Within the extension, the two providers word the same code differently (`plan-does-not-include-image` vs `account-s-plan-does-not`; `account-has-reached-image-limit` uses code `no-credit`).

### 25. Image generation: providers unknown — Partly

`image-generation.providers-unavailable` (tools panel) and the host's `start.runtime-started-without-reporting-providers` (warm failure, Details) are one state; both explain an internal cause. `image-model-list-empty` and `no-image-models-are-offered` are two providers' words for one state.

### 26. File missing — Same on screen across panels

`file.file-not-found` (image card, reveal), `file.file-not-available` (file preview, host), "That file no longer exists" (artifacts and attachments, shell), `artifact.artifact-file-missing`, `artifact.artifact-was-not-found`, `attachment.artifact-no-longer-exists`: one state, wording depends on the panel.

### 27–29. Not a file, outside the workspace, relative path, could not read, reveal — second copies

`file-actions.ts` English beside the localized `chat-text.ts` entries; shell texts for the same checks in the artifacts and attachments commands. `host.folder-outside-allowed-workspaces` is a web-access check: **not the same**. `file.file-cannot-read` (host preview) and `artifact/attachment.file-could-not-read` (shell) are the same state in different panels.

### 30. Folder unavailable — Same on screen across panels

`sidebar.workspace-folder-unavailable` (file preview), `sidebar.workspace-unavailable` (image card), `file.folder-not-available` (files panel, host), shell "This folder is unavailable. Choose another folder." and `session.session-folder-missing` (conversation, with the path) all mean the folder is gone; "folder" and "workspace" alternate. `file.list-folder-failed` with the host's "could not be read" is the folder present but unreadable: a separate state.

### 31. Links and copying

Shell link texts (`main.rs:91`, `:101`) are second copies of `conversation.open-link-failed` and `conversation.link-not-external`. Copying: `conversation.copy-failed` (code block) and `sidebar.copy-id-failed` (session id) are the same failure with different words; `browser-did-not-allow-copying` is its original reason.

### 32. Installation failed — Same on screen

`setup.prepare-failed` is the fallback; otherwise the host's English reason is shown as the main text (problem 2), so `install.runtime-packages-could-not-installed*` and `install.installation-stopped-unexpectedly` reach the screen untranslated. `setup.install-npm-failed` is the localized version of one of them.

### 33. Installation path too long — Same on screen

`setup.install-path-too-long` (runtime install, localized from the code) and the Git Bash script's `system.installation-folder-s-path-too` (Git Bash preparation, shown as the script wrote it) are one condition with two texts and two numbers. The host's `install.installation-folder-s-path-too` is the second copy of the first.

### 34. Git Bash missing — Same on screen, conflicting advice

"Install it in Jouzu Desktop under Settings, System" (script), "Install it in Settings → System" (shell), "Install it to run Jouzu" (shell), "Repair the Jouzu installation" (shell, script). `system.git-bash-required` is the settings section's own state line: keep.

### 35. Windows Terminal missing — Partly

`system.console-repair-failed` (UI) with the host's `install.windows-terminal-installation-failed` as its copy. The two script texts are a different moment (opening a console) with the same advice.

### 36. Updates not available — one on screen

`update.unavailable` is shown; the shell's "not configured for this build" is its original reason. `update.no-updates` and `update.jouzu-update-pending` are **unused**.
