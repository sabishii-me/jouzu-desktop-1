# User text: standard, catalog and language packs

Status: proposed (2026-12-01), for review. Decision:
[0030](../decisions/0030-user-text-is-catalogued-data.md). Applies to all three
layers ([runtime](runtime-layer.md), [host](host-layer.md), [UI](ui-layer.md)) and to
the shell.

This document says how a text the user sees is defined, written, reviewed, translated
and shown. Where an error is shown (its scope and slot) stays in
[host-layer.md](host-layer.md) §6 and [ui-layer.md](ui-layer.md) §8; this document
covers what it says and where the words come from.

## 1. Terms

- **Text**: anything the user can read in the app, shell or installer: labels,
  sentences, tooltips, menu items, accessible names.
- **Message**: a text that tells the user about a state or an event. Four kinds:
  - `error`: something the user asked for did not happen.
  - `notice`: a state the user should know about (for example "Models updated 3 min
    ago", "Update available").
  - `progress`: something is under way (for example "Opening the session").
  - `question`: the user is asked to choose before something happens.
- **Label**: a text that names a control, a field, a section or a value.
- **Catalog**: the list of all texts, with ids and specs. Owned by the desktop, kept in
  the repository, reviewed like code.
- **Language pack**: the words for one language, keyed by catalog id. Data only.
- **Code**: the machine-readable reason a layer gives for a state or failure
  (`auth`, `model-unavailable`, `runtime-start-timeout`). Codes are not texts and are
  never shown as the main sentence.

## 2. Writing standard for messages

Every message is checked against these rules before it enters the catalog.

1. **One problem, one message.** The same state reads the same everywhere. If a second
   surface needs it, it reuses the entry; a new entry needs a stated difference the
   user would notice.
2. **Say what the user's situation is, not what the program did.** "Shisa.AI did not
   accept the sign-in", not "OAuth token exchange failed". The subject is the thing
   the user knows: the app, a session, a model, a provider, a folder, a key.
3. **Only words the user knows.** No internal names: runtime, host, shell, Node,
   extension loader, snapshot, catalog revision, warm runtime, SSE, OAuth, process
   ids. The allowed vocabulary is the glossary in §6; a new user word is added there
   first.
4. **No internal numbers.** Timeouts, retry counts, sizes and limits appear only when
   the user can act on them (for example "Images must total 20 MB or less").
5. **One line.** One short sentence, no paragraph. If a state needs more, the screen
   changes instead ([ui-layer.md](ui-layer.md) §8).
6. **The action is a control, not advice.** If the user can fix it, the message comes
   with a button that can succeed (Retry, Sign in, Open settings). No instructions to
   run commands, edit files or restart the app when a button can do it.
7. **State, not log.** A message describes where things stand now and is replaced when
   that changes. It is never appended to a list.
8. **Original text under Details.** The text the runtime, provider or OS gave is shown
   only under Details, copyable and untranslated, with the message id.
9. **Same structure in every language.** Translations keep the meaning, parameters and
   tone; they do not add advice or drop it.
10. **Tone.** Plain and calm. No apology, no blame, no exclamation marks, no "Oops".

## 3. Catalog

### 3.1 Ids

- A message id is `<AREA>-<NNN>`, for example `START-003`. A label id is
  `<area>.<name>`, for example `settings.models.refresh`.
- Ids are stable: an id is never reused for a different meaning. A retired id stays in
  the catalog marked `retired`.
- Areas:

| Area | Covers |
|---|---|
| `APP` | App window, shell, tray, updates, web access |
| `START` | App start and opening a session until it can take a message |
| `SES` | A session: sending, queue, commands, the session ending |
| `REPLY` | A reply from a provider: stopped, retried, refused |
| `TOOL` | Tool calls, MCP and extensions |
| `IMG` | Images: attaching, generating, viewing |
| `CFG` | Settings operations: providers, keys, tools, environment, language |
| `ACCT` | Accounts and sign-in, including Shisa.AI |
| `MODEL` | Models: list, choice, availability, catalogs |
| `FILE` | Folders, files, links and exports |

### 3.2 Entry

Each message entry has:

| Field | Meaning |
|---|---|
| `id` | `<AREA>-<NNN>` |
| `kind` | `error`, `notice`, `progress` or `question` |
| `when` | The state that shows it, in user terms, and the codes that lead to it |
| `where` | The slot or surface ([host-layer.md](host-layer.md) §6.1) |
| `params` | Named parameters, each with its type (`text`, `count`, `time`, `size`) |
| `action` | The control shown with it, if any, and the label id of that control |
| `clears` | What replaces or removes it |
| `en` | The English text, which is the reference for every pack |
| `status` | `proposed`, `approved` or `retired` |

Label entries have `id`, `where` and `en` only.

### 3.3 Codes to messages

Which message a code leads to is part of the catalog (the `when` field), not of code
spread across components. The UI reads that mapping from the catalog in one place.
A code the catalog does not name leads to the general message for its scope (for
example `REPLY-001` "The reply stopped") with the original text under Details, and the
host logs the unmapped code so it can be catalogued.

### 3.4 Files

- `messages/catalog.json`: the catalog, machine-readable; the source of truth.
- `docs/messages/catalog.md`: generated from `catalog.json` for review; never edited by
  hand.

## 4. Language packs

### 4.1 Format

A pack is a folder:

```
ja/
  pack.json       { "id": "ja", "name": "日本語", "version": "1.0.0",
                    "catalog": "1.2", "fallback": "en" }
  texts.json      { "START-003": "…", "settings.models.refresh": "…" }
```

- `id` is a BCP 47 language tag. `catalog` is the catalog version the pack was written
  for.
- Parameters are written `{name}`. Plurals use the ICU form
  `{count, plural, one {…} other {…}}`, resolved with `Intl.PluralRules`, so one id
  covers every plural form (no `…One` / `…Count` key pairs).
- A pack contains strings only: no HTML, no markup beyond the parameter syntax, no
  scripts.

### 4.2 Where packs come from

- The packs shipped with the app (en, ja, zh-Hans, zh-Hant) are folders in the app's
  resources, in the same format as any other pack. No language is code.
- Packs the user adds live in the data home
  ([0018](../decisions/0018-one-data-home-never-copied.md)) under `languages/`. A
  user pack with the same `id` as a shipped pack replaces it.
- The host lists the installed packs and serves their files; the UI and the shell load
  the chosen pack from the host. The choice of language stays a UI preference.

### 4.3 Missing and stale text

- A text missing from the chosen pack is taken from its `fallback` pack, then from
  `en`. The app never shows an id or an empty string.
- A pack written for an older catalog version still loads; entries added since fall
  back. The language menu marks a pack that is missing entries.
- A pack that does not parse is not offered, and the host logs why.

## 5. Layers

| Layer | Gives | Never gives |
|---|---|---|
| Runtime | Its own codes and text, relayed unchanged ([0015](../decisions/0015-runtime-facts-relayed-not-reinterpreted.md)) | — |
| Host and `control.mjs` | `code`, `params`, and the original text ([host-layer.md](host-layer.md) §6.3) | A sentence for the user |
| UI | The message for a state, chosen through the catalog, in the chosen pack | Literal text in components |
| Shell | Tray, menus and native dialogs by label or message id, from the same pack | Literal text |

The UI decides which message a state needs and may show a state before any error
arrives (for example not offering an action that cannot work,
[ui-layer.md](ui-layer.md) §1). That choice is still made from catalog entries.

## 6. Glossary

Words messages may use, with one meaning each. Words not listed here are not used in
messages until added.

| Word | Means | Not |
|---|---|---|
| Jouzu | The app | runtime, host, shell |
| Session | One conversation in one folder | runtime, process |
| Folder | The working folder of a session | workspace path, cwd |
| Reply | One answer from the model | run, turn |
| Model | A model the user can choose | offering, catalog row |
| Provider | A service that serves models (Shisa.AI, a custom endpoint) | backend, source |
| Key | An API key the user entered | credential, token |
| Sign in | Connecting an account through the browser | OAuth, authorize device |
| Tool | Something the agent can run (a command, a search, MCP) | extension |
| Settings | The settings screen | config, control |

## 7. Review and checks

- A new or changed message is a catalog change in its own commit, with `status:
  proposed`. Code that shows it is merged only after the entry is `approved`.
- CI fails when:
  - UI or shell code contains a literal user-facing string (JSX text, `aria-label`,
    `title`, `placeholder`, thrown errors that reach the screen, tray and menu items);
  - code uses an id that is not in the catalog, or the catalog has an id no code uses;
  - a shipped pack is missing an `approved` id, has an id the catalog lacks, or uses
    different parameters from the catalog;
  - the host or `control.mjs` returns a user sentence instead of a code.
- Every pack is checked by the same tests; a shipped pack gets no exception.

## 8. Order of work

Each step is its own pull request and keeps the app working.

1. This document and [0030](../decisions/0030-user-text-is-catalogued-data.md).
2. The catalog: every current message from the inventory, with merged duplicates,
   rewritten texts and retired ids, `status: proposed`, for review entry by entry.
3. Pack format and loader: the four shipped languages moved unchanged into packs; the
   TypeScript tables removed; CI checks for packs.
4. UI: every literal and every error-to-text function replaced by catalog lookups; the
   approved texts take effect.
5. Host, `control.mjs` and shell: codes and parameters instead of sentences; tray and
   dialogs from packs.
6. User packs: listing, installing and replacing packs in the data home.

## 9. Choices for review

| Choice | Proposed | Alternative |
|---|---|---|
| Message id form | `AREA-NNN` | Descriptive keys (`start.runtime_failed`) |
| Plural syntax | ICU subset with `Intl.PluralRules` | Separate keys per form |
| Catalog format | JSON in the repository, Markdown generated | Markdown as the source |
| Labels | Catalogued, not reviewed | Reviewed like messages |
| Message id shown to the user | Under Details only | Not shown |
