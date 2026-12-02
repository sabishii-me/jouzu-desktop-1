# User text: standard, catalog and language packs

Status: proposed (2026-12-01), for review. Decision:
[0030](../decisions/0030-user-text-is-catalogued-data.md). Applies to all three
layers ([runtime](runtime-layer.md), [host](host-layer.md), [UI](ui-layer.md)) and to
the shell.

This document says how a text the user sees is written, catalogued and translated.
Where an error is shown stays in [host-layer.md](host-layer.md) §6 and
[ui-layer.md](ui-layer.md) §8.

## 1. Terms

- **Text**: anything the user can read in the app: labels, sentences, tooltips,
  menu items, accessible names.
- **Message**: a text about a state or an event. Kinds: `error` (something the user
  asked for did not happen), `notice` (a state worth knowing), `progress` (something
  is under way), `question` (the user chooses before something happens).
- **Label**: a text that names a control, field, section or value.
- **Catalog**: the list of all texts with their ids; for messages, also when they
  appear.
- **Language pack**: the words for one language, keyed by id. Data only.
- **Code**: the machine-readable reason a layer gives (`auth`, `model-unavailable`).
  Never shown as the main sentence.

## 2. Writing standard for messages

1. **One problem, one message.** The same state reads the same everywhere. A second
   entry needs a difference the user would notice.
2. **Say the user's situation, not what the program did.** "Shisa.AI did not accept
   the sign-in", not "OAuth token exchange failed".
3. **Only words the user knows.** No internal names (runtime, host, shell, Node,
   extension loader, snapshot, catalog revision, warm runtime, OAuth). Messages use
   the glossary in §6; a new word is added there first.
4. **No internal numbers.** Timeouts, retry counts and limits appear only when the
   user can act on them ("Images must total 20 MB or less").
5. **One line.** If a state needs more, the screen changes instead.
6. **The action is a control, not advice.** A fix comes as a button that can succeed
   (Retry, Sign in, Open settings), not as instructions.
7. **State, not log.** A message says where things stand now and is replaced when that
   changes.
8. **Original text under Details.** What the runtime, provider or OS said is shown only
   under Details, copyable and untranslated.
9. **Translations keep the meaning.** Same parameters and tone; no advice added or
   dropped.
10. **Tone.** Plain and calm. No apology, no blame, no exclamation marks.

## 3. Catalog

### 3.1 Ids

- Every text has one id of the form `<area>.<name>`, for example
  `start.session-failed` or `settings.models.refresh`.
- An id is never reused for a different meaning.

### 3.2 Entry

The catalog is one file, `messages/catalog.json`: an object keyed by id. A label entry
has its English text (`en`). A message entry adds:

| Field | Meaning |
|---|---|
| `kind` | `error`, `notice`, `progress` or `question` |
| `codes` | The codes that lead to it, written `<scope>:<code>`, since one code can mean different things in different scopes (`request:model-unavailable` and `reply:model-unavailable`); `<scope>:*` marks the general message of a scope |
| `action` | The label id of its button, if any |

While code still holds its own text, each entry also has `was`: where that text is
today. It is removed once code reads the catalog (§8).

The English text in the catalog is the reference for every pack. Adding or changing a
message is a reviewed change to this file; merging it is the approval.

### 3.3 Codes to messages

Which message a code leads to is read from `codes` in one place in the UI, not
decided in components. A code no entry names leads to the general message for its
scope (for example `reply.stopped`) with the original text under Details.

## 4. Language packs

A pack is a folder with two files:

```
ja/
  pack.json    { "id": "ja", "name": "日本語" }
  texts.json   { "start.session-failed": "…", "settings.models.refresh": "…" }
```

- `id` is a BCP 47 language tag. Parameters are written `{name}`.
- A pack contains strings only: no markup beyond parameters, no code.
- The packs shipped with the app (en, ja, zh-Hans, zh-Hant) are folders in this
  format. No language is code.
- A text missing from a pack is shown in English. The app never shows an id or an
  empty string.
- Installing packs the user adds is a later step (§8); the format is already the one
  they will use.

## 5. Layers

| Layer | Gives | Never gives |
|---|---|---|
| Runtime | Its own codes and text, relayed unchanged ([0015](../decisions/0015-runtime-facts-relayed-not-reinterpreted.md)) | — |
| Host and `control.mjs` | `code`, `params` and the original text ([host-layer.md](host-layer.md) §6.3) | A sentence for the user |
| UI | The message for a state, chosen through the catalog, in the chosen pack | Literal text in components |

The UI decides which message a state needs, and may avoid an error altogether by not
offering what cannot work ([ui-layer.md](ui-layer.md) §1). That choice is still made
from catalog entries.

## 6. Glossary

Words messages may use, one meaning each.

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

## 7. Checks

CI fails when:

- UI code contains a literal user-facing string (JSX text, `aria-label`, `title`,
  `placeholder`, an error message that reaches the screen);
- code uses an id the catalog lacks, or the catalog has an id no code uses;
- a shipped pack has an id the catalog lacks, or different parameters from the
  catalog.

## 8. Order of work

Each step is its own pull request and keeps the app working.

1. This document, [0030](../decisions/0030-user-text-is-catalogued-data.md), and the
   catalog with every current text as it is today (`kind` is a first pass).
2. Catalog review: duplicates merged, messages rewritten to §2, `kind`, `codes` and
   `action` corrected, texts no user sees retired.
3. Packs: the four shipped languages moved into packs; the TypeScript tables removed;
   the checks in §7.
4. UI: every literal and every error-to-text function replaced by catalog lookups.
5. Host and `control.mjs`: codes and parameters instead of sentences.
6. Later: the shell's tray and dialogs from packs; installing packs the user adds.

## 9. Open choice

Plurals: the ICU form `{count, plural, one {…} other {…}}` with `Intl.PluralRules`
(one id per text), or one id per form (`…-one`, `…-other`) as today.
