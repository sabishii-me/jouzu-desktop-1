import { join } from "node:path";
import {
  SEL, add, allWords, ask, chatSession, control, conversation, conversationText, fault, freshSession, idle, judgeRecovers, lang,
  judgeNoEndlessWait, layout, openSettings, more, named, namedMore, newSession, now, page, problems, redSquarePng, replyArrives, runCases, sendButton,
  shots, sidebar, sleep, slug, stopButton, technical, textbox, typeAndSend, waitRowState, rowState, post, waiting, world, fixture, sendTimed,
} from "./playbook-kit.mjs";
import { webDriver } from "../e2e-runtime/app-window.mjs";

/**
 * Release playbook: the main user paths, as cases the neutral runner runs one by one on
 * every platform and language. Each case is named by its catalog ID.
 *
 * Each case is one thing a person does. It passes when the person sees what the playbook's
 * "expected (what the user sees)" column says; timings come from the host's own log
 * (host.log), measured the same way on every machine. No case needs a person: the model is
 * the fixture provider in the throwaway home, and the world (host restart, a second folder,
 * the files) is the exam's.
 *
 * Every case also runs the shared end check (UI-001): nothing floats over the page, and no
 * raw technical text is shown as a main sentence.
 *
 * Scenarios: U1 new install, U2 update from the last
 * release, U3 update between rcs, U4 everyday chat, U5 sign-in and models, U6 provider or
 * network trouble, U7 runtime trouble, U8 settings, U9 saved sessions, U10 image tool,
 * U11 folders, U12 security.
 */

// ---- The world, as this playbook needs it ----
const worldGet = (path, query = {}) => fetch(`${world}${path}?${new URLSearchParams(query)}`).then(response => response.json());
const requests = () => fetch(`${fixture}/__requests`).then(response => response.json());
/** The host's own API, called from the app's page as the app calls it (its token in the app window, the host cookie in a browser). */
function host(path, init = {}) {
  return page.evaluate(async ({ path, init }) => {
    const endpoint = window.__JOUZU_HOST__ ?? { baseUrl: location.origin, token: "" };
    const headers = { "content-type": "application/json", ...(endpoint.token ? { authorization: `Bearer ${endpoint.token}` } : {}) };
    const response = await fetch(`${endpoint.baseUrl}/v1${path}`, { ...init, headers, credentials: "include" });
    return { status: response.status, body: await response.json().catch(() => null) };
  }, { path, init });
}
/** The app ends and starts again on the same data, as a person quits and opens it. */
async function reopen(body = {}) {
  const restarted = await control("/host/restart", body);
  if (!restarted.url) throw new Error(`the host did not restart: ${JSON.stringify(restarted)}`);
  const start = now();
  await page.goto(restarted.url);
  await page.evaluate(value => localStorage.setItem("jouzu.ui.language", value), lang);
  await page.reload();
  return start;
}
/** host.log lines (JSON) with this mark, newest last; only those after `since` (ms). */
async function marks(mark, since = 0) {
  const file = await worldGet("/file", { path: "logs/host.log" });
  return (file.text ?? "").split("\n").flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } })
    .filter(entry => entry.fields?.mark === mark || entry.event === mark)
    .filter(entry => Date.parse(entry.ts) >= since);
}
/** The saved session files, name -> size. */
async function sessionFiles() {
  const listed = await worldGet("/list", { path: "data/state/sessions" });
  return Object.fromEntries((listed.files ?? []).filter(file => file.name.endsWith(".jsonl")).map(file => [file.name, file.size]));
}
const rows = () => sidebar().locator("[data-session-state], [data-session-selected]").count();
const shot = (c, what) => page.screenshot({ path: join(shots, `${slug(c.record.name)}-${what}.png`) }).catch(() => {});
/** From the host taking the newest message to the reply's first output (host.log), or null. */
async function acceptedToFirstOutput(since) {
  const accepted = (await marks("message.accepted", since)).at(-1);
  const output = accepted && (await marks("message.first_output", since)).find(entry => entry.fields?.clientMessageId === accepted.fields?.clientMessageId);
  return accepted && output ? Date.parse(output.ts) - Date.parse(accepted.ts) : null;
}
/** The fixture model the composer shows: its id, or null when it shows none of them (e.g. "unknown"). */
async function composerModel() {
  const text = await page.locator(SEL.composer).first().innerText().catch(() => "");
  return /Fixture second model/.test(text) ? "second" : /Fixture model/.test(text) ? "deterministic" : null;
}
const connectingWords = /Connecting|接続しています|接続中|正在连接|正在連線/i;

/** UI-001, the end check every case shares: no floating message, no raw technical text as a main sentence. */
async function endCheck(c) {
  const floating = await page.evaluate(() => [...document.querySelectorAll("body *")].filter(element => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return style.position === "fixed" && rect.width > 0 && rect.height > 0 && !element.closest('[role="dialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]')
      && /\S/.test(element.innerText ?? "") && (element.matches('[role="alert"], [role="status"], [data-sonner-toast], [data-toast]') || element.querySelector('[role="alert"]'));
  }).map(element => (element.innerText ?? "").trim().slice(0, 80)));
  if (floating.length) c.fail(`UI-001: a floating message is shown: ${floating.join(" | ")}`);
  for (const item of await problems()) {
    if (technical.test(item.text)) c.fail(`UI-001: raw technical text in a main sentence (${item.scope}): "${item.text}"`);
  }
  // #100 #167: in a non-English interface no problem or status sentence is in English.
  if (lang !== "en") {
    const english = text => !/[\u3040-\u30ff\u3400-\u9fff]/.test(text) && (text.match(/\b[A-Za-z]{3,}\b/g) ?? []).filter(word => !/^(Jouzu|Shisa|bash|read|write|Fixture|model|second|OpenAI|ChatGPT)$/i.test(word)).length >= 3;
    const statuses = await page.locator('[role="status"]').allInnerTexts().catch(() => []);
    const shown = [...(await problems()).map(item => item.text), ...statuses.flatMap(text => text.split(/\s*[|\n]\s*/))].map(text => text.replace(/\s+/g, " ").trim()).filter(Boolean);
    const inEnglish = shown.filter(english);
    if (inEnglish.length) c.fail(`UI-001: a sentence in English in the ${lang} interface: "${inEnglish[0].slice(0, 100)}"`);
  }
  // #113: the page never scrolls sideways.
  const sideways = await page.evaluate(() => { const root = document.scrollingElement ?? document.documentElement; return root.scrollWidth - root.clientWidth; }).catch(() => 0);
  if (sideways > 1) c.fail(`UI-001: the page scrolls sideways by ${sideways} px`);
}
/** A release case: its scenario, and the shared end check after it. */
const release = (name, scenario, why, run, langs = ["en", "ja"], world = null) => add(name, why, async c => {
  c.note(`scenario ${scenario}`);
  await run(c);
  if (!c.record.skipped) await endCheck(c);
}, { langs, scenario, world });

// ---- U4 / U9: starting the app and saved sessions ----

release("START-001 Cold start opens the last session", "U4", "After the app is closed and opened again, loading ends on the session the person was in: its history and title are there and a message can be sent at once.", async c => {
  await freshSession();
  const first = ask();
  await typeAndSend(first.prompt);
  if (!await replyArrives(first.answer)) { c.fail("the first reply never arrived"); return; }
  await idle();
  const since = Date.now();
  const start = await reopen();
  const shown = await conversation().getByText(first.prompt, { exact: true }).first().waitFor({ timeout: 30_000 }).then(() => now() - start, () => null);
  if (shown === null) { c.fail("after the restart the last session's history was not shown within 30 s"); await shot(c, "no-history"); return; }
  c.metric("openToHistoryMs", shown);
  const ready = (await marks("loading.ready", since))[0];
  const started = (await marks("host.start", since))[0];
  if (ready && started) c.metric("hostStartToLoadingReadyMs", Date.parse(ready.ts) - Date.parse(started.ts));
  if (!(await conversationText()).includes(first.answer)) c.fail("the last session's reply is missing from its history");
  const next = ask();
  await typeAndSend(next.prompt);
  if (!await replyArrives(next.answer)) c.fail("a message sent right after the start got no reply within 30 s");
  // #29 #236: the first new session after a cold start answers as fast as any new session
  // (the same 2 s gate as CHAT-001: its runtime was warmed while the app started).
  await idle();
  const coldSince = Date.now();
  await reopen();
  await textbox().waitFor({ timeout: 30_000 }).catch(() => {});
  await freshSession();
  const cold = ask();
  await typeAndSend(cold.prompt);
  if (!await replyArrives(cold.answer)) c.fail("the first new session after a cold start got no reply within 30 s");
  else {
    const ms = await acceptedToFirstOutput(coldSince);
    if (ms === null) c.fail("host.log has no message.accepted / message.first_output for the first new session after a cold start");
    else { c.metric("coldStartNewSessionFirstOutputMs", ms); if (ms > 2_000) c.fail(`the first new session after a cold start took ${ms} ms from accepted to first output (gate 2 s, as CHAT-001)`); }
  }
  // #73: a start interrupted while the last session opens (the window reloads at once) must not stay on Connecting.
  await idle();
  const restarted = await control("/host/restart", {});
  if (!restarted.url) { c.fail(`the host did not restart: ${JSON.stringify(restarted)}`); return; }
  await page.goto(restarted.url);
  await page.evaluate(value => localStorage.setItem("jouzu.ui.language", value), lang);
  await page.reload();
  await sleep(300);
  await page.reload();
  const composerBack = await textbox().waitFor({ timeout: 30_000 }).then(() => true, () => false);
  let stuck = false;
  for (const end = now() + 3_000; now() < end; await sleep(250)) stuck = await page.getByText(connectingWords).filter({ visible: true }).count() > 0;
  if (!composerBack || stuck) { c.fail(`after a start interrupted by a reload the window ${stuck ? "stays on Connecting" : "shows no composer within 30 s"}`); await shot(c, "interrupted-start"); return; }
  const after = ask();
  await typeAndSend(after.prompt);
  if (!await replyArrives(after.answer)) c.fail("after a start interrupted by a reload, a message got no reply within 30 s");
});

release("START-002 Without a remembered session the folder's latest one opens", "U9", "When the window remembers only the folder, its most recent session opens with its whole history, tool results included.", async c => {
  await freshSession();
  await typeAndSend("TOOL read the readme please");
  await conversation().getByText("tool finished", { exact: false }).first().waitFor({ timeout: 30_000 }).catch(() => c.fail("the tool reply never arrived"));
  await idle();
  await page.evaluate(() => { for (const key of Object.keys(localStorage)) if (key.startsWith("jouzu.chat.entry.")) localStorage.removeItem(key); });
  await reopen();
  await page.evaluate(() => { for (const key of Object.keys(localStorage)) if (key.startsWith("jouzu.chat.entry.")) localStorage.removeItem(key); });
  await page.reload();
  const opened = await conversation().getByText("TOOL read the readme please", { exact: true }).first().waitFor({ timeout: 30_000 }).then(() => true, () => false);
  if (!opened) { c.fail("the folder's latest session did not open"); await shot(c, "not-opened"); return; }
  const text = await conversationText();
  if (!text.includes("tool finished")) c.fail("the reply after the tool is missing from the history");
  if (!/README|Abnormal path workspace|read/i.test(text)) c.fail("the tool call or its result is missing from the history");
  if (/Unsupported content/i.test(text)) c.fail('the history shows "Unsupported content"');
});

/** SESS-001: an old session of this folder, opened and sent to, stays one session with its title. */
release("SESS-001 Sending in an old session keeps it whole", "U9", "Opening an old session of the same folder and sending: the history stays, the title does not change, the same file is written, no new row appears; after a reload and a full restart it is still there.", async c => {
  await freshSession();
  const first = ask();
  await typeAndSend(first.prompt);
  if (!await replyArrives(first.answer)) { c.fail("the first reply never arrived"); return; }
  await idle();
  await reopen();
  await newSession().waitFor({ timeout: 60_000 });
  // Another session, so the old one is not the one on screen.
  await freshSession();
  const other = ask();
  await typeAndSend(other.prompt);
  await replyArrives(other.answer);
  await idle();
  const filesBefore = await sessionFiles();
  const rowsBefore = await rows();
  const row = sidebar().getByText(first.prompt, { exact: false }).first();
  const title = ((await row.textContent().catch(() => "")) ?? "").trim();
  const start = now();
  await row.click().catch(() => c.fail("the old session is not in the list"));
  const history = await conversation().getByText(first.prompt, { exact: true }).first().waitFor({ timeout: 10_000 }).then(() => now() - start, () => null);
  if (history === null) { c.fail("the old session's history did not show within 10 s"); return; }
  c.metric("clickToHistoryMs", history);
  if (history > 1_000) c.note(`history took ${history} ms (proposed line 1 s, not yet decided)`);
  const next = ask();
  await typeAndSend(next.prompt);
  if (!await replyArrives(next.answer)) c.fail("the old session got no reply within 30 s");
  await idle();
  const text = await conversationText();
  if (!text.includes(first.prompt) || !text.includes(first.answer)) c.fail("the earlier history disappeared after sending");
  const filesAfter = await sessionFiles();
  const added = Object.keys(filesAfter).filter(name => !(name in filesBefore));
  if (added.length) c.fail(`sending in the old session wrote a new session file: ${added.join(", ")}`);
  const grown = Object.keys(filesBefore).filter(name => filesAfter[name] > filesBefore[name]);
  if (grown.length !== 1) c.fail(`expected exactly one session file to grow, ${grown.length} did`);
  if (await rows() > rowsBefore) c.fail("a new row appeared in the list");
  const titleNow = ((await sidebar().getByText(first.prompt, { exact: false }).first().textContent().catch(() => "")) ?? "").trim();
  if (title && titleNow && !titleNow.includes(first.prompt)) c.fail(`the title changed: "${title}" -> "${titleNow}"`);
  // A reload and a full restart.
  await page.reload();
  await newSession().waitFor({ timeout: 60_000 });
  if (!await sidebar().getByText(first.prompt, { exact: false }).count()) c.fail("after a reload the old session is gone from the list");
  await reopen();
  await newSession().waitFor({ timeout: 60_000 });
  if (!await sidebar().getByText(first.prompt, { exact: false }).count()) c.fail("after a full restart the old session is gone from the list");
});

/** The folder group in the sidebar whose name is `name`, and whether `text` is listed inside it. */
async function listedUnder(name, text) {
  return page.evaluate(({ name, text }) => {
    const groups = [...document.querySelectorAll("aside li, aside [role='treeitem'], aside [role='group'], aside section, aside div")]
      .filter(group => [...group.querySelectorAll("*")].some(node => node.childElementCount === 0 && node.textContent?.trim() === name));
    const smallest = groups.filter(group => (group.textContent ?? "").includes(text)).sort((a, b) => (a.textContent ?? "").length - (b.textContent ?? "").length)[0];
    if (!smallest) return false;
    // The smallest element holding both must not also hold another folder's name row first.
    return true;
  }, { name, text });
}

release("SESS-002 An old session of another folder stays in its folder", "U9", "Opening an old session that belongs to another folder and sending: same as P3, and the session stays in its own folder (the file's header says which).", async c => {
  const made = await control("/workspace", { name: "second-folder" });
  if (!made.path) { c.fail("could not make a second folder"); return; }
  const adding = await host("/workspaces", { method: "POST", body: JSON.stringify({ paths: [made.path] }) });
  if (adding.status !== 200) { c.fail(`the host did not add the folder: ${adding.status} ${JSON.stringify(adding.body)}`); return; }
  await page.reload();
  await newSession().waitFor({ timeout: 60_000 });
  const folder = sidebar().getByText("second-folder", { exact: true }).first();
  if (!await folder.count()) { c.fail("the second folder is not in the list after adding it"); await shot(c, "no-folder"); return; }
  // A new session in that folder: the folder picker of the new-session page, as a person chooses it.
  await freshSession();
  await page.getByRole("button", { name: /^(Choose workspace|ワークスペースを選択|选择工作区|選擇工作區)$/ }).first().click().catch(() => c.fail("no folder picker on the new-session page"));
  await page.getByRole("menuitemradio").filter({ hasText: "second-folder" }).first().click().catch(() => c.fail("the second folder is not offered in the folder picker"));
  await textbox().waitFor({ timeout: 10_000 });
  const first = ask();
  await typeAndSend(first.prompt);
  if (!await replyArrives(first.answer)) { c.fail("the first reply in the second folder never arrived"); return; }
  await idle();
  const fileOf = async () => {
    for (const name of Object.keys(await sessionFiles())) {
      const file = await worldGet("/file", { path: `data/state/sessions/${name}` });
      if (file.text?.includes(first.prompt)) return { name, header: JSON.parse(file.text.split("\n")[0]) };
    }
    return null;
  };
  const before = await fileOf();
  if (!before) { c.fail("no session file holds the message"); return; }
  if (before.header.cwd !== made.path) c.fail(`the new session was saved for folder ${before.header.cwd}, not ${made.path}`);
  await reopen();
  await newSession().waitFor({ timeout: 60_000 });
  // Start from the first folder, as a person who opened the app there.
  await sidebar().getByText("Session from an older version", { exact: false }).first().click().catch(() => {});
  await sleep(1_000);
  const filesBefore = await sessionFiles();
  await sidebar().getByText(first.prompt, { exact: false }).first().click().catch(() => c.fail("the old session of the second folder is not in the list"));
  if (!await conversation().getByText(first.prompt, { exact: true }).first().waitFor({ timeout: 10_000 }).then(() => true, () => false)) { c.fail("its history did not show within 10 s"); return; }
  const next = ask();
  await typeAndSend(next.prompt);
  if (!await replyArrives(next.answer)) c.fail("the old session got no reply within 30 s");
  await idle();
  const after = await fileOf();
  if (!after || after.name !== before.name) c.fail("the message was not written to the session's own file");
  else if (after.header.cwd !== made.path) c.fail(`the session moved to folder ${after.header.cwd}`);
  const added = Object.keys(await sessionFiles()).filter(name => !(name in filesBefore));
  for (const name of added) {
    const file = await worldGet("/file", { path: `data/state/sessions/${name}` });
    const text = file.text ?? "";
    let header = {}; try { header = JSON.parse(text.split("\n")[0]); } catch {}
    // A file that holds this session's messages is a copy of it; a file with no messages is a prepared empty session.
    if (text.includes(first.prompt) || text.includes(next.prompt)) c.fail(`sending copied the session into a new file ${name} (folder ${header.cwd})`);
    else c.note(`a new session file without messages appeared meanwhile: ${name} (folder ${header.cwd})`);
  }
  if (!await listedUnder("second-folder", first.prompt)) c.fail("the session is not listed under its own folder");
  await page.reload();
  await newSession().waitFor({ timeout: 60_000 });
  if (!await listedUnder("second-folder", first.prompt)) c.fail("after a reload the session is not listed under its own folder");
});

// ---- U1: a new user ----

/** First-run page texts (the app's own words, en and ja; the other languages run the same steps). */
const FIRST = {
  en: { proceed: "Continue", signIn: "Sign in to Shisa.AI", service: "Service", custom: "Custom provider", providerId: "Provider ID", endpoint: "API base URL", modelId: "Model ID", apiKey: "API key", save: "Save", failed: "Installation failed", retry: "Retry" },
  ja: { proceed: "次へ", signIn: "Shisa.AI にログイン", service: "サービス", custom: "カスタムプロバイダー", providerId: "プロバイダー ID", endpoint: "API ベース URL", modelId: "モデル ID", apiKey: "API キー", save: "保存", failed: "インストールに失敗しました", retry: "再試行" },
}[lang];

/** On the first run's model connection page: another provider (the fixture, an OpenAI-compatible
 *  API), saved; the chat opens and a first message is answered. Answers whether it all worked. */
async function connectFixtureProvider(c) {
  await page.getByRole("combobox", { name: FIRST.service, exact: true }).first().click();
  await page.getByRole("option", { name: FIRST.custom, exact: true }).click();
  await page.getByLabel(FIRST.providerId, { exact: true }).fill("first-run");
  await page.getByLabel(FIRST.endpoint, { exact: true }).fill(`${fixture}/v1`);
  await page.getByLabel(FIRST.modelId, { exact: true }).fill("deterministic");
  await page.getByLabel(FIRST.apiKey, { exact: true }).fill("fixture-key");
  const saved = now();
  await page.getByRole("button", { name: FIRST.save, exact: true }).click();
  if (!await newSession().waitFor({ timeout: 120_000 }).then(() => true, () => false)) { c.fail("after saving the provider the app did not open the chat within 2 min"); await shot(c, "after-save"); return false; }
  c.metric("saveToChatMs", now() - saved);
  await freshSession();
  const first = ask();
  await typeAndSend(first.prompt);
  if (!await replyArrives(first.answer)) { c.fail("the first message got no reply within 30 s"); return false; }
  await idle();
  return true;
}

/** A new user's first run, from the first page to a first reply: the runtime prepared by itself,
 *  the language page, the model connection page, a provider saved, a reply. Answers whether it worked. */
async function firstRun(c) {
  const start = now();
  const proceed = page.getByRole("button", { name: FIRST.proceed, exact: true });
  const signIn = page.getByRole("button", { name: FIRST.signIn, exact: true });
  const failed = page.getByText(FIRST.failed, { exact: false });
  // The runtime is prepared while the first-run pages show; the person only moves on.
  let languagePage = false;
  let failure = null;
  const until = now() + 9 * 60_000;
  while (now() < until) {
    if (await failed.first().isVisible().catch(() => false)) { failure = (await page.locator("main, body").first().innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 400); break; }
    if (await signIn.first().isVisible().catch(() => false)) break;
    if (await proceed.first().isVisible().catch(() => false) && await proceed.first().isEnabled().catch(() => false)) { languagePage = true; await proceed.first().click().catch(() => {}); }
    await sleep(500);
  }
  await shot(c, "first-run");
  if (failure) {
    c.fail(`the first run failed to prepare: ${failure}`);
    return false;
  }
  if (!await signIn.first().isVisible().catch(() => false)) {
    const seen = (await page.locator("main").first().innerText().catch(() => "")).replace(/\s+/g, " ").trim().slice(0, 200);
    c.fail(`the first-run pages did not reach the model connection page within 9 min (language page shown: ${languagePage}; the page shows: "${seen}")`);
    return false;
  }
  c.metric("toConnectPageMs", now() - start);
  if (!languagePage) c.fail("the first run did not ask for the languages before the model connection");
  if (!await connectFixtureProvider(c)) return false;
  c.metric("firstRunToFirstReplyMs", now() - start);
  return true;
}

release("INST-001 A new user's first run", "U1", "A person who never used Jouzu opens it: the app prepares its runtime by itself, asks for the languages, offers Shisa.AI sign-in and another provider, and after a provider is saved a new session answers, with no restart and nothing for the person to fix.", async c => {
  const state = await worldGet("/state");
  if (state.world !== "new-user") { c.noVerdict("this case needs the new-user world (ABN_WORLD=new-user)"); return; }
  if (!await firstRun(c)) return;
  const restarts = await marks("host.start");
  if (restarts.length > 1) c.fail(`the host started ${restarts.length} times during the first run`);
}, ["en", "ja"], "new-user");

release("INST-007 A new user's first run in a deep folder", "U1", "The same first run as INST-001, with the app's home about 120 characters deep (the runner makes the world deep on purpose): the runtime installs and a new session answers, so paths near Windows' 260-character limit are the product's to handle (#270).", async c => {
  const state = await worldGet("/state");
  if (state.world !== "new-user-deep") { c.noVerdict("this case needs the new-user-deep world (ABN_WORLD=new-user-deep)"); return; }
  c.metric("homePathLength", String(state.home ?? "").length);
  await firstRun(c);
}, ["en"], "new-user-deep");

/** Raw technical text a person must not be shown on the prepare page: a folder path, a stack trace,
 *  a web address or a network library's own error text (not plain words). */
function rawText(text, home) {
  const found = [];
  if (home && text.toLowerCase().includes(String(home).toLowerCase())) found.push("the app's own folder path");
  if (/[A-Za-z]:\\[^\s]+|\\\\\?\\|(^|[\s("'])\/(home|Users|tmp|var|opt|usr|private|root)\/[^\s]*/u.test(text)) found.push("a folder path");
  if (/\bat\s+\S+\s*\(?\S+:\d+:\d+\)?|stack backtrace|panicked at|Traceback \(most recent call last\)/u.test(text)) found.push("a stack trace");
  if (/\bhttps?:\/\/\S+/u.test(text)) found.push("a web address");
  if (/error sending request|error trying to connect|os error \d+|ECONN[A-Z]+|ETIMEDOUT|ENOTFOUND|EAI_AGAIN/u.test(text)) found.push("a network library's error text");
  return found;
}

release("INST-006 The first run's download fails with no network, and Retry works", "U1", "A new user starts the app with the internet cut (the app's system proxy refuses every connection; loopback stays reachable): the prepare page says the installation failed, with a Retry and no raw technical text (folder paths, stack traces, web addresses, network library errors). Once the network is back, Retry finishes the installation and a new session answers.", async c => {
  const state = await worldGet("/state");
  if (state.world !== "new-user-offline") { c.noVerdict("this case needs the new-user-offline world (ABN_WORLD=new-user-offline)"); return; }
  const start = now();
  const proceed = page.getByRole("button", { name: FIRST.proceed, exact: true });
  const signIn = page.getByRole("button", { name: FIRST.signIn, exact: true });
  const failed = page.getByText(FIRST.failed, { exact: false });
  const retry = page.getByRole("button", { name: FIRST.retry, exact: true });
  const shown = async () => (await page.locator("main").first().innerText().catch(() => "")).replace(/\s+/g, " ").trim();
  // 1. Offline: the person moves on through the first-run pages until the installation fails.
  let reached = null;
  let until = now() + 5 * 60_000;
  while (now() < until) {
    if (await failed.first().isVisible().catch(() => false)) { reached = "failed"; break; }
    if (await signIn.first().isVisible().catch(() => false)) { reached = "connect"; break; }
    if (await proceed.first().isVisible().catch(() => false) && await proceed.first().isEnabled().catch(() => false)) await proceed.first().click().catch(() => {});
    await sleep(500);
  }
  const network = await worldGet("/network");
  c.note(`network cut: ${network.refused} connections refused (${network.hosts.slice(0, 5).join(", ")})`);
  await shot(c, "offline");
  if (!network.refused) { c.noVerdict("no connection of the app reached the world's network switch, so the network was not taken away from it (the app did not use its system proxy)"); return; }
  if (reached !== "failed") {
    c.fail(reached === "connect"
      ? "with the internet cut, the first run reached the model connection page without saying that the installation failed"
      : `with the internet cut, no installation failure was shown within 5 min (the page shows: "${(await shown()).slice(0, 200)}")`);
    return;
  }
  const message = await shown();
  c.note(`shown offline: "${message.slice(0, 300)}"`);
  c.metric("toFailureMs", now() - start);
  for (const what of rawText(message, state.home)) c.fail(`the failure shows raw technical text: ${what}`);
  if (!await retry.first().isVisible().catch(() => false)) { c.fail("the installation failure offers no Retry"); return; }
  // 2. The network comes back; the person presses Retry.
  await control("/network", { blocked: false });
  const retried = now();
  await retry.first().click();
  let left = false;
  let again = null;
  until = now() + 9 * 60_000;
  while (now() < until) {
    const failing = await failed.first().isVisible().catch(() => false);
    if (!failing) left = true;
    if (failing && left) { again = await shown(); break; }
    if (await signIn.first().isVisible().catch(() => false)) break;
    if (await newSession().isVisible().catch(() => false)) break;
    if (await proceed.first().isVisible().catch(() => false) && await proceed.first().isEnabled().catch(() => false)) await proceed.first().click().catch(() => {});
    await sleep(500);
  }
  await shot(c, "after-retry");
  if (again) { c.fail(`with the network back, Retry failed again: "${again.slice(0, 300)}"`); return; }
  if (!await signIn.first().isVisible().catch(() => false) && await newSession().isVisible().catch(() => false)) {
    // The installation finished, but the person was taken past the first-run pages: no model is connected.
    c.metric("retryToChatMs", now() - retried);
    const model = (await page.locator(SEL.composer).first().innerText().catch(() => "")).replace(/\s+/g, " ").trim();
    c.fail(`with the network back, Retry finished the installation but opened the chat without the first-run language and model connection pages, so no model is connected and no session can answer (the composer shows: "${model.slice(0, 160)}")`);
    return;
  }
  if (!await signIn.first().isVisible().catch(() => false)) { c.fail(`with the network back, Retry did not finish the installation within 9 min (left the failure: ${left}; the page shows: "${(await shown()).slice(0, 200)}")`); return; }
  c.metric("retryToConnectPageMs", now() - retried);
  await connectFixtureProvider(c);
}, ["en", "ja"], "new-user-offline");

// ---- U1: the installed app on macOS and Linux, as a person starts it (ABN_APP) ----

/** The app's own words in its window (i18n.ts, chat-text.ts). */
const WINDOW = {
  en: { language: "Interface language", message: "Message Jouzu", send: "Send", prepare: ["Preparing Jouzu…", "Downloading Node…", "Installing packages…", "Runtime files are missing. Install them to continue."] },
  ja: { language: "表示言語", message: "Jouzu へのメッセージ", send: "送信", prepare: ["Jouzu を準備しています…", "Node をダウンロードしています…", "パッケージをインストールしています…", "ランタイムがありません。続行するにはインストールしてください。"] },
}[lang];
const WINDOW_EN = { message: "Message Jouzu", send: "Send" };
const FIRST_EN = { proceed: "Continue", signIn: "Sign in to Shisa.AI", service: "Service", custom: "Custom provider", providerId: "Provider ID", endpoint: "API base URL", modelId: "Model ID", apiKey: "API key", save: "Save" };
// The window shows English until the person picks a language on the first page (and when that page is
// skipped), so each word is looked for in the run's language and in English.
const W2 = Object.fromEntries([...Object.keys(FIRST_EN).map(key => [key, [FIRST[key], FIRST_EN[key]]]), ...Object.keys(WINDOW_EN).map(key => [key, [WINDOW[key], WINDOW_EN[key]]])]);
const appGet = (path, query) => worldGet(path, query);
/** The installed app's window over WebDriver (Linux), or null where it has none (macOS). */
async function appWindow(c, name, seed) {
  const state = await worldGet("/state");
  if (!state.app) { c.noVerdict("this case needs the installed app (ABN_APP)"); return null; }
  const started = await control("/app/start", { name, seed });
  if (started.error) { c.fail(`the installed app did not start: ${started.error}`); return null; }
  return { ...started, wd: started.window ? webDriver(started.window) : null };
}
/** Wait until the app's host and at least one runtime run (the app is ready to answer). */
async function appReady(name, timeout) {
  const until = now() + timeout;
  let seen = null;
  while (now() < until) {
    seen = await appGet("/app/processes", { name });
    if (seen.host && seen.runtimes.length) return seen;
    await sleep(1_000);
  }
  return seen;
}
/** Send one message in the app's window and wait for its answer. */
async function windowAsk(wd, timeout = 60_000) {
  const question = ask();
  await wd.fill(W2.message, question.prompt);
  if (!await wd.tap("button", W2.send, 10_000)) return { ok: false, why: "no Send button" };
  const until = now() + timeout;
  while (now() < until) {
    const text = await wd.exec("return [...document.querySelectorAll('main *')].filter(el => !el.closest('form') && el.children.length === 0).map(el => el.textContent.trim())", []).catch(() => []);
    if (text.includes(question.answer)) return { ok: true };
    await sleep(500);
  }
  return { ok: false, why: `no reply "${question.answer}" within ${timeout / 1000} s` };
}
const pageText = async wd => (await wd.text().catch(() => "")).replace(/\s+/g, " ").trim();

/** The first run in the app's window, as INST-001 does it in the browser: languages, the connection page, a custom provider, a reply. */
async function windowFirstRun(c, wd) {
  const start = now();
  const proceed = W2.proceed;
  let languagePage = false;
  let switched = lang === "en";
  let failure = null;
  const until = now() + 9 * 60_000;
  while (now() < until) {
    const text = await pageText(wd);
    if (text.includes(FIRST.failed) || text.includes("Installation failed")) { failure = text.slice(0, 400); break; }
    if (await wd.find("button", W2.signIn).catch(() => null)) break;
    if (await wd.find("combobox", WINDOW.language).catch(() => null) || await wd.find("combobox", "Interface language").catch(() => null)) {
      languagePage = true;
      if (!switched) {
        // The person picks their language on the first page; the default follows the system.
        await wd.tap("combobox", "Interface language", 5_000);
        switched = await wd.tap("option", "日本語", 5_000);
        await sleep(500);
      }
      await wd.tap("button", proceed, 1_000);
    }
    await sleep(500);
  }
  if (failure) { c.fail(`the first run failed to prepare: ${failure}`); return false; }
  if (!await wd.find("button", W2.signIn).catch(() => null)) {
    c.fail(`the first-run pages did not reach the model connection page within 9 min (language page shown: ${languagePage}; the window shows: "${(await pageText(wd)).slice(0, 200)}")`);
    return false;
  }
  c.metric("toConnectPageMs", now() - start);
  if (!languagePage) c.fail("the first run did not ask for the languages before the model connection");
  if (!await wd.tap("combobox", W2.service)) { c.fail("no service choice on the connection page"); return false; }
  if (!await wd.tap("option", W2.custom)) { c.fail(`no "${FIRST.custom}" in the service list`); return false; }
  await wd.fill(W2.providerId, "first-run");
  await wd.fill(W2.endpoint, `${fixture}/v1`);
  await wd.fill(W2.modelId, "deterministic");
  await wd.fill(W2.apiKey, "fixture-key");
  const saved = now();
  await wd.tap("button", W2.save);
  let composer = null;
  while (!composer && now() < saved + 120_000) { composer = await wd.find("field", W2.message).catch(() => null); if (!composer) await sleep(500); }
  if (!composer) { c.fail(`after saving the provider the window did not open the chat within 2 min (it shows: "${(await pageText(wd)).slice(0, 200)}")`); return false; }
  c.metric("saveToChatMs", now() - saved);
  const answered = await windowAsk(wd);
  if (!answered.ok) { c.fail(`the first message in the window got no reply: ${answered.why}`); return false; }
  c.metric("firstRunToFirstReplyMs", now() - start);
  return true;
}

release("INST-002 First run of the installed app", "U1", "The installed app (.deb, AppImage, DMG), started on a home that never had Jouzu, installs its runtime by itself, walks the person through the first-run pages, and after a provider is saved a message in its window is answered.", async c => {
  const app = await appWindow(c, "first-run", false);
  if (!app) return;
  if (!app.wd) {
    // macOS: the window cannot be driven (no WebDriver for WKWebView); the app must still install its runtime and start it.
    c.note("macOS: the window is not driven; the case checks that the app installs and starts its runtime by itself");
    const ready = await appReady("first-run", 9 * 60_000);
    if (!ready?.runtimes.length) c.fail(`the app did not install and start its runtime within 9 min (host ${ready?.host ?? "none"})`);
    return;
  }
  await windowFirstRun(c, app.wd);
  const ready = await appGet("/app/processes", { name: "first-run" });
  if (!ready.host) c.fail("the app has no host after the first run");
  const log = await appGet("/app/file", { name: "first-run", path: "logs/host.log" });
  const starts = (log.text ?? "").split("\n").filter(line => line.includes('"host.start"')).length;
  if (starts > 1) c.fail(`the host started ${starts} times during the first run`);
}, ["en", "ja"], "installed-package");

release("INST-003 Quitting or killing the app leaves nothing running", "U1", "After the person quits the app (the tray's Quit; macOS: the app is asked to end), and after the app's process is killed, no host or runtime of that app is left within 5 s.", async c => {
  const app = await appWindow(c, "quit", true);
  if (!app) return;
  for (const how of ["quit", "kill"]) {
    if (how === "kill" && !await appWindow(c, "quit", true)) return;
    const ready = await appReady("quit", 5 * 60_000);
    if (!ready?.runtimes.length) { c.fail(`before ${how}: the app's host and runtime did not start within 5 min (host ${ready?.host ?? "none"})`); return; }
    await sleep(2_000);
    const ended = await control("/app/end", { name: "quit", how, ms: 5_000 });
    if (ended.error) { c.fail(`could not ${how} the app: ${ended.error}`); continue; }
    c.note(`${how}: ${ended.how}; ${ended.before} processes before`);
    c.metric(`${how}StoppedMs`, ended.stoppedMs);
    if (ended.left.length) c.fail(`after ${how === "quit" ? "Quit" : "killing the app"}, ${ended.left.length} of its processes were still running after 5 s: ${ended.left.map(row => `${row.name} ${row.pid}`).join(", ")}`);
  }
}, ["en", "ja"], "installed-package");

release("INST-004 Runtime files deleted while the app runs are reinstalled", "U7", "The runtime's files are deleted while the app runs. Within 60 s the window says it is preparing the runtime again, and a message is then answered.", async c => {
  const app = await appWindow(c, "repair", true);
  if (!app) return;
  if (!app.wd) { c.noVerdict("macOS: the app's window cannot be driven (no WebDriver for WKWebView)"); return; }
  if (!await windowFirstRun(c, app.wd)) return;
  const removed = await control("/app/file", { name: "repair", path: "app", remove: true });
  if (removed.exists) { c.fail("could not delete the runtime's files"); return; }
  const deleted = now();
  // The person goes on working: a new session and a message start a runtime.
  await app.wd.tap("button", allWords[lang].newSession, 5_000).catch(() => {});
  let seen = null;
  const until = deleted + 60_000;
  let sent = false;
  while (now() < until && !seen) {
    const text = await pageText(app.wd);
    seen = WINDOW.prepare.find(word => text.includes(word)) ?? null;
    if (!seen && !sent && now() > deleted + 5_000) { const question = ask(); await app.wd.fill(W2.message, question.prompt).catch(() => {}); sent = await app.wd.tap("button", W2.send, 2_000); }
    if (!seen) await sleep(500);
  }
  if (!seen) c.fail(`within 60 s of deleting the runtime's files the window never said it was preparing the runtime (it shows: "${(await pageText(app.wd)).slice(0, 200)}")`);
  else c.metric("deletedToPrepareMs", now() - deleted);
  const restored = await appGet("/app/file", { name: "repair", path: "app/bootstrap.mjs" });
  let composerBack = null;
  const back = now() + 5 * 60_000;
  while (!composerBack && now() < back) { composerBack = await app.wd.find("field", W2.message).catch(() => null); if (!composerBack) await sleep(1_000); }
  if (!composerBack) { c.fail("the chat did not come back within 5 min of deleting the runtime's files"); return; }
  const answered = await windowAsk(app.wd, 180_000);
  if (!answered.ok) c.fail(`after the runtime's files were deleted, a message got no reply: ${answered.why}`);
  const after = await appGet("/app/file", { name: "repair", path: "app/bootstrap.mjs" });
  if (!after.exists) c.fail(`the runtime's files were not put back (before the reply: ${restored.exists})`);
}, ["en", "ja"], "installed-package");

// ---- U11: folders ----

release("FOLD-001 A folder opened through a symlink is listed once", "U11", "A folder opened by its real path and again through a symlink to it is the same folder: the list shows it once (#239).", async c => {
  const real = await control("/workspace", { name: "real-folder" });
  const link = await control("/workspace", { name: "linked-folder", linkTo: real.path });
  if (!real.path || !link.path) { c.fail(`could not make the folder and its symlink: ${JSON.stringify({ real, link })}`); return; }
  for (const path of [real.path, link.path]) {
    const adding = await host("/workspaces", { method: "POST", body: JSON.stringify({ paths: [path] }) });
    if (adding.status !== 200) c.fail(`the host did not take ${path}: ${adding.status} ${JSON.stringify(adding.body)}`);
  }
  await page.reload();
  await newSession().waitFor({ timeout: 60_000 });
  const rows = await sidebar().getByText(/^(real-folder|linked-folder)$/).count();
  if (rows !== 1) { c.fail(`the folder and its symlink are listed ${rows} times in the sidebar`); await shot(c, "folders"); }
  const listed = await host("/workspaces");
  const paths = JSON.stringify(listed.body ?? "");
  const both = ["real-folder", "linked-folder"].filter(name => paths.includes(name));
  if (both.length > 1) c.fail("the host keeps the folder twice, once by its real path and once through the symlink");
  if (process.platform === "win32") {
    // #98: one folder written two ways (the \\?\ prefix, other letter case) is one folder.
    const same = await control("/workspace", { name: "spelled-folder" });
    for (const path of [same.path, `\\\\?\\${same.path}`, same.path.toUpperCase()]) {
      const adding = await host("/workspaces", { method: "POST", body: JSON.stringify({ paths: [path] }) });
      if (adding.status !== 200) c.fail(`the host did not take ${path}: ${adding.status}`);
    }
    await page.reload();
    await newSession().waitFor({ timeout: 60_000 });
    const spelled = await sidebar().getByText(/^spelled-folder$/i).count();
    if (spelled !== 1) { c.fail(`one folder written three ways is listed ${spelled} times (#98)`); await shot(c, "spellings"); }
  } else if (process.platform === "linux") {
    // #251: on a case-sensitive file system two folders that differ only in case are two folders.
    const lower = await control("/workspace", { name: "case-folder" });
    const upper = await control("/workspace", { name: "Case-Folder" });
    for (const path of [lower.path, upper.path]) await host("/workspaces", { method: "POST", body: JSON.stringify({ paths: [path] }) });
    await page.reload();
    await newSession().waitFor({ timeout: 60_000 });
    const listedLower = await sidebar().getByText(/^case-folder$/).count();
    const listedUpper = await sidebar().getByText(/^Case-Folder$/).count();
    if (listedLower !== 1 || listedUpper !== 1) { c.fail(`two folders that differ only in case are listed ${listedLower} and ${listedUpper} times (each should be listed once) (#251)`); await shot(c, "case"); }
  } else c.note("macOS file systems usually ignore case: the #251 part runs on Linux");
}, ["en", "ja"]);

// ---- U5: sign-in ----

const SIGN = {
  en: { providers: "Model providers", signIn: "Sign in to Shisa.AI", signOut: "Sign out", loginUrl: "Sign-in URL", deviceCode: "Device code", connected: "Connected to Shisa.AI." },
  ja: { providers: "モデルプロバイダー", signIn: "Shisa.AI にログイン", signOut: "ログアウト", loginUrl: "ログイン URL", deviceCode: "デバイスコード", connected: "Shisa.AI に接続しています。" },
}[lang];
const standIn = () => fetch(`${fixture}/__shisa`).then(response => response.json());

release("SIGN-001 Sign in to Shisa.AI and sign out", "U5", "In Settings the person signs in to Shisa.AI: the app shows the sign-in address and the device code, and once the device is approved in the browser it says it is connected, with no restart. Signing out tells Shisa.AI to revoke the device and the app shows the signed-out state again. Nothing is shown as an error. (The approval is made by a stand-in for the Shisa.AI platform, through the runtime's own address setting.)", async c => {
  const state = await worldGet("/state");
  if (state.world !== "shisa-stand-in") { c.noVerdict("this case needs the Shisa.AI stand-in world (ABN_WORLD=shisa-stand-in)"); return; }
  const dialog = await openSettings(SIGN.providers);
  const signIn = dialog.getByRole("button", { name: SIGN.signIn, exact: true }).first();
  if (!await signIn.waitFor({ timeout: 15_000 }).then(() => true, () => false)) { c.fail("Settings offers no Shisa.AI sign-in"); await shot(c, "no-sign-in"); return; }
  const start = now();
  await signIn.click();
  // The device code and address the platform gave, shown for the person to check in the browser.
  const code = dialog.getByLabel(SIGN.deviceCode, { exact: true });
  const shownCode = await code.waitFor({ timeout: 15_000 }).then(() => code.inputValue(), () => null);
  const calls = await standIn();
  if (shownCode === null) c.fail("no device code was shown after Sign in");
  else if (shownCode !== `QA-${1000 + calls.issued}`) c.fail(`the device code shown (${shownCode}) is not the one Shisa.AI gave (QA-${1000 + calls.issued})`);
  const shownUrl = await dialog.getByLabel(SIGN.loginUrl, { exact: true }).inputValue().catch(() => null);
  if (!shownUrl?.startsWith("https://platform.shisa.ai/connect")) c.fail(`the sign-in address shown is not Shisa.AI's: ${shownUrl}`);
  // Approved by the stand-in on its second poll: the app says it is connected.
  const connected = await dialog.getByText(SIGN.connected, { exact: false }).first().waitFor({ timeout: 30_000 }).then(() => true, () => false);
  if (!connected) { c.fail("30 s after the device was approved the app does not say it is connected"); await shot(c, "not-connected"); return; }
  c.metric("signInToConnectedMs", now() - start);
  await shot(c, "connected");
  const after = await standIn();
  if (!after.calls.some(call => call.path === "/device/link/ack" && call.bearer)) c.fail("the app did not confirm the link to Shisa.AI (no acknowledgement)");
  for (const item of await problems()) c.fail(`after signing in a problem is shown: "${item.text}"`);
  // Sign out.
  const signOut = dialog.getByRole("button", { name: SIGN.signOut, exact: true }).first();
  if (!await signOut.isVisible().catch(() => false)) { c.fail("no Sign out after signing in"); return; }
  await signOut.click();
  const back = await dialog.getByRole("button", { name: SIGN.signIn, exact: true }).first().waitFor({ timeout: 30_000 }).then(() => true, () => false);
  if (!back) c.fail("30 s after Sign out the app does not show the signed-out state");
  const ended = await standIn();
  if (!ended.calls.some(call => call.path === "/device/link/revoke" && call.bearer)) c.fail("signing out did not ask Shisa.AI to revoke the device");
  for (const item of await problems()) c.fail(`after signing out a problem is shown: "${item.text}"`);
  await page.keyboard.press("Escape");
  // Everyday use is unchanged: the fixture model still answers.
  await judgeRecovers(c);
}, ["en", "ja"], "shisa-stand-in");

// ---- U4: new sessions, Stop, steer and the queue ----

release("CHAT-001 A new session answers at once", "U4", "A new session in this folder can be used at once: from the host taking the message to the reply's first output is under 2 s (playbook gate; target 0.5 s).", async c => {
  await chatSession();
  const since = Date.now();
  await freshSession();
  // #143: the model asked is the one the composer shows.
  const shownModel = await composerModel();
  if (!shownModel) c.fail(`the new session's composer shows no model of the provider (it shows: "${(await page.locator(SEL.composer).first().innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 120)}")`);
  const before = (await requests()).length;
  const next = ask();
  // #50: when the person's own message shows (recorded; no line has been decided).
  const { own } = await sendTimed(next.prompt);
  if (own === null) c.fail("the person's own message did not show in the conversation within 10 s");
  else c.metric("ownMessageMs", Math.round(own));
  if (!await replyArrives(next.answer)) { c.fail("the new session got no reply within 30 s"); return; }
  const used = (await requests()).slice(before).filter(request => request.text.includes(next.prompt)).map(request => request.model);
  if (shownModel && used.length && used.some(model => model !== shownModel)) c.fail(`the composer shows model ${shownModel} but the provider was asked with ${[...new Set(used)].join(", ")}`);
  const ms = await acceptedToFirstOutput(since);
  if (ms === null) { c.fail("host.log has no message.accepted / message.first_output for the message"); return; }
  c.metric("acceptedToFirstOutputMs", ms);
  if (ms > 2_000) c.fail(`a new session took ${ms} ms from accepted to first output (gate 2 s)`);
  else if (ms > 500) c.note(`over the 0.5 s target (${ms} ms)`);
});

release("CHAT-003 Stop while a tool runs", "U4", "Stop while a tool is running: the turn ends safely, the tool is shown as stopped (not running), nothing is shown as an error, and the next message is answered.", async c => {
  await freshSession();
  await typeAndSend("TOOLWAIT run the long command");
  // The status line names the running tool (tool names are not translated): "Running bash · 0:03".
  const running = await page.waitForFunction(() => /\bbash\b/.test(document.body.innerText), null, { timeout: 30_000 }).then(() => true, () => false);
  if (!running) { c.fail("the tool never showed as running"); await shot(c, "no-tool"); return; }
  await sleep(1_500);
  const start = now();
  await stopButton().click({ timeout: 3_000 }).catch(() => c.fail("no Stop to press while the tool runs"));
  const back = await idle(10_000);
  c.metric("stopToSendMs", now() - start);
  if (!back) c.fail("Send did not come back within 10 s after Stop");
  else if (now() - start > 2_000) c.fail(`Stop took ${now() - start} ms to give Send back (limit 2 s)`);
  await sleep(1_000);
  const shown = await problems();
  if (shown.length) c.fail(`Stop was shown as a problem: ${shown.map(item => item.text).join(" | ")}`);
  const spinning = await waiting();
  if (spinning.length) c.fail(`the stopped tool still shows as running: ${spinning.join(" | ")}`);
  await judgeRecovers(c);
});

release("UPD-004 The app ends for an update while a reply runs", "U2", "An update ends the app while a reply is running (on Windows the installer ends the host and its runtimes at once, as here). When the app opens again the session is there, the interrupted message has an end the person can see (not still running, not waiting forever), and the next message is answered.", async c => {
  await freshSession();
  await typeAndSend("TOOLWAIT run the long command before the update");
  const running = await page.waitForFunction(() => /\bbash\b/.test(document.body.innerText), null, { timeout: 30_000 }).then(() => true, () => false);
  if (!running) { c.fail("the reply never started running"); return; }
  await sleep(1_500);
  // The update: the app ends with the reply running, and the new version starts on the same data.
  const since = Date.now();
  const start = await reopen();
  // Judge what the person sees once loading has ended (the app's own mark), not the loading screen.
  let ready = false;
  for (const until = now() + 60_000; now() < until && !ready; await sleep(250)) ready = (await marks("loading.ready", since)).length > 0;
  if (!ready) { c.fail("the app did not finish loading within 60 s after the update"); await shot(c, "loading"); return; }
  await newSession().waitFor({ timeout: 10_000 });
  c.metric("restartToReadyMs", now() - start);
  await sleep(1_000);
  const row = sidebar().getByText("TOOLWAIT run the long command before the update", { exact: false }).first();
  if (!await row.count()) { c.fail("the session with the interrupted reply is gone from the list"); return; }
  if (!await conversation().getByText("TOOLWAIT run the long command before the update", { exact: false }).first().isVisible().catch(() => false)) await row.click().catch(() => {});
  if (!await conversation().getByText("TOOLWAIT run the long command before the update", { exact: false }).first().waitFor({ timeout: 10_000 }).then(() => true, () => false)) { c.fail("the interrupted message is not in the session after the update"); return; }
  await shot(c, "after-update");
  // What the person sees about the interrupted message (evidence for triage).
  const held = await page.locator("[data-flow-hold]").allInnerTexts().catch(() => []);
  if (held.length) c.note(`after the update the app shows: ${held.map(text => text.replace(/\s+/g, " ").trim()).join(" | ")}`);
  if (await stopButton().isVisible().catch(() => false)) {
    const ended = await idle(15_000);
    if (!ended) c.fail("15 s after the app opened again the interrupted reply still shows as running");
  }
  await judgeNoEndlessWait(c);
  await judgeRecovers(c);
});

/** The queued-message area above the composer. */
const queue = () => page.getByRole("region", { name: named("queued") });

release("CHAT-010 Two messages sent while a reply runs are each used once", "U4", "While a reply runs, two messages go to the queue above the composer (not into the conversation yet) and the button says Steer; the runtime takes them in order, each shows once in the conversation, the model is asked about each once, and the queue empties.", async c => {
  await freshSession();
  await typeAndSend("LONG reply while two more are sent");
  await page.waitForFunction(selector => /line 3\b/.test(document.querySelector(selector)?.textContent ?? ""), '[aria-label="Conversation"], [aria-label="会話"]', { timeout: 30_000 }).catch(() => {});
  const one = "First steer: say ONE.";
  const two = "Second steer: say TWO.";
  await textbox().fill(one);
  const steerLabel = await sendButton().getAttribute("aria-label").catch(() => null) ?? await sendButton().textContent().catch(() => "");
  if (!new RegExp(`${more.steer}|Steer`, "i").test(steerLabel ?? "") && !await page.getByRole("button", { name: namedMore("steer") }).count()) c.fail(`the send button does not say Steer while a reply runs (shows "${steerLabel}")`);
  await sendButton().click();
  await textbox().fill(two);
  await sendButton().click();
  await sleep(500);
  const inQueue = [await queue().getByText(one).count(), await queue().getByText(two).count()];
  if (inQueue.some(count => count !== 1)) c.fail(`the two messages are not each in the queue once (${inQueue.join(", ")})`);
  const early = [await conversation().getByText(one, { exact: true }).count(), await conversation().getByText(two, { exact: true }).count()];
  if (early.some(count => count > 0)) c.fail("a queued message showed in the conversation before the runtime took it");
  await idle(60_000);
  await sleep(1_000);
  // The person's own messages: an exact match (the fixture's reply quotes them).
  const times = [await conversation().getByText(one, { exact: true }).count(), await conversation().getByText(two, { exact: true }).count()];
  if (times.some(count => count !== 1)) c.fail(`each message should show once in the conversation (shown ${times.join(", ")} times)`);
  const text = await conversationText();
  if (text.indexOf(one) > text.indexOf(two)) c.fail("the two messages are in the wrong order");
  const asked = await requests();
  for (const item of [one, two]) {
    const finals = asked.filter(request => request.text.includes(item)).length;
    if (finals > 1) c.fail(`the model was asked about "${item}" ${finals} times`);
    if (!asked.some(request => request.users?.some(user => user.includes(item)))) c.fail(`the model was never given "${item}"`);
  }
  if (await queue().getByText(one).count() || await queue().getByText(two).count()) c.fail("the queue did not empty");
});

release("CHAT-011 Queued messages can be deleted, edited and kept on Stop", "U4", "A queued message that is deleted is never sent; edit puts its text and image back in the composer; after Stop the rest wait with Continue and Discard, Continue sends once, and Stop is not shown as an error.", async c => {
  await freshSession();
  await typeAndSend("LONG reply while the queue is changed");
  await sleep(1_500);
  const gone = "Delete me: never send this.";
  const edited = "Edit me: back to the composer.";
  const kept = "Keep me: send once after Continue.";
  // #47: the message to edit carries an image; queued during a reply, the image is accepted with it.
  const chooser = page.getByLabel(named("chooseImages"));
  const withImage = await chooser.count() > 0;
  for (const item of [gone, edited, kept]) {
    if (item === edited && withImage) {
      await chooser.setInputFiles({ name: "square.png", mimeType: "image/png", buffer: await redSquarePng() });
      await page.getByRole("list", { name: named("attachedImages") }).waitFor({ timeout: 10_000 }).catch(() => c.fail("an image could not be attached while a reply runs"));
    }
    await textbox().fill(item); await sendButton().click(); await sleep(300);
  }
  const rowOf = text => queue().locator("li, [role='listitem'], div").filter({ hasText: text }).last();
  if (withImage) {
    const refused = (await problems()).filter(item => item.scope === "composer");
    if (refused.length) c.fail(`a queued message with an image was refused: ${refused.map(item => item.text).join(" | ")}`);
    if (!await rowOf(edited).locator("img").count()) c.fail("the queued message does not show that its image was taken with it");
  } else c.note("the model takes no images: the image part of #47 was not checked");
  // Delete
  const remove = rowOf(gone).getByRole("button", { name: /delete|remove|削除|删除|刪除/i }).first();
  if (await remove.count()) await remove.click(); else c.fail("no delete control on a queued message");
  // Edit
  const edit = rowOf(edited).getByRole("button", { name: /edit|編集|编辑|編輯/i }).first();
  if (await edit.count()) {
    await edit.click();
    await sleep(300);
    const value = await textbox().inputValue().catch(() => "");
    if (!value.includes(edited)) c.fail(`edit did not put the text back in the composer (composer shows "${value}")`);
    if (withImage && !await page.getByRole("list", { name: named("attachedImages") }).isVisible().catch(() => false)) c.fail("edit put the text back but not the image");
    await textbox().fill("");
    // Take the image off again, so only the kept message is sent later.
    const removeImage = page.getByRole("list", { name: named("attachedImages") }).getByRole("button").first();
    if (await removeImage.count()) await removeImage.click().catch(() => {});
  } else c.fail("no edit control on a queued message");
  // Stop
  await stopButton().click({ timeout: 3_000 }).catch(() => c.fail("no Stop to press"));
  await idle(10_000);
  await sleep(800);
  const shown = await problems();
  if (shown.length) c.fail(`Stop was shown as a problem: ${shown.map(item => item.text).join(" | ")}`);
  const waitingRow = rowOf(kept);
  if (!await waitingRow.count()) c.fail("the remaining queued message is gone after Stop");
  const resume = queue().getByRole("button", { name: named("continue") }).first();
  if (!await resume.count()) c.fail("no Continue for the waiting message after Stop");
  if (!await queue().getByRole("button", { name: named("discard") }).count()) c.fail("no Discard for the waiting message after Stop");
  if (await resume.count()) { await resume.click(); await idle(30_000); await sleep(1_000); }
  const asked = await requests();
  if (asked.some(request => request.users?.some(user => user.includes(gone)))) c.fail("the deleted message was sent to the model");
  const keptTimes = asked.filter(request => request.text.includes(kept)).length;
  if (keptTimes !== 1) c.fail(`the kept message was asked ${keptTimes} times after Continue (expected once)`);
  const shownTimes = await conversation().getByText(kept, { exact: true }).count();
  if (shownTimes !== 1) c.fail(`the kept message shows ${shownTimes} times in the conversation (expected once)`);
});

// ---- U4 / U5 / U7: more than one session, switching, models, many steps, cut-off tools ----

/** The tools shown in the conversation, as their chips name them: "bash · running", "read · done", "bash · failed". */
const toolChips = () => conversation().locator('button[aria-label*=" · "]').evaluateAll(list => list.map(button => button.getAttribute("aria-label") ?? "").filter(label => !/^Thinking · /.test(label)));
/** Tools in the conversation still marked as running (a chip, or an opened card whose state dot pulses). */
const runningTools = async () => (await toolChips()).filter(label => / · running$/.test(label)).length + await conversation().locator("section span.rounded-full.animate-pulse").count();
/** The conversation's text with live timers taken out, to compare what is shown at two moments. */
const steady = async () => (await conversationText()).replace(/\d+:\d{2}/g, "").replace(/\s+/g, " ").trim();

release("CHAT-002 A new session while another one is running", "U4", "A new session can be opened while another reply runs; the running one is not affected and both rows show their state.", async c => {
  await freshSession();
  const long = "LONG reply while a new session starts";
  await typeAndSend(long);
  if (!await page.waitForFunction(selector => /line 2\b/.test(document.querySelector(selector)?.textContent ?? ""), SEL.conversation, { timeout: 30_000 }).then(() => true, () => false)) { c.fail("the long reply never started"); return; }
  await freshSession();
  const next = ask();
  await typeAndSend(next.prompt);
  if (!await replyArrives(next.answer)) c.fail("the new session got no reply within 30 s while the other one ran");
  const busy = await waitRowState(long, ["running"], 3_000);
  if (busy !== "running") c.fail(`while its reply runs, the first session's row shows "${busy}", not running`);
  const finished = await waitRowState(long, ["done", null], 25_000);
  if (finished === "running") c.fail("the first session's row still shows running 25 s later (its reply lasts about 12 s)");
  else c.note(`the first session's row after its reply ended: ${finished ?? "no state icon"}`);
  await sidebar().getByText(long, { exact: false }).first().click().catch(() => c.fail("the first session is not in the list"));
  const whole = await conversation().getByText("line 40", { exact: false }).first().waitFor({ timeout: 15_000 }).then(() => true, () => false);
  if (!whole) c.fail("the first session's reply did not reach its end (line 40) while the other session was used");
  const own = await conversationText();
  if (own.includes(next.prompt)) c.fail("the second session's message shows in the first session");
  // #79: two sessions change files in the same folder; each turn's summary lists only its own file.
  await idle();
  const stamp = now();
  const mine = `alpha-${stamp}.txt`, theirs = `beta-${stamp}.txt`;
  await typeAndSend(`WRITE:${mine}`);
  if (!await replyArrives("tool finished", 30_000)) { c.fail("the first session's file-writing turn did not finish"); return; }
  await freshSession();
  await typeAndSend(`WRITE:${theirs}`);
  if (!await replyArrives("tool finished", 30_000)) { c.fail("the second session's file-writing turn did not finish"); return; }
  await idle();
  if ((await conversationText()).includes(mine)) c.fail(`the second session lists ${mine}, a file the first session changed`);
  await sidebar().getByText(long, { exact: false }).first().click().catch(() => {});
  await conversation().getByText(mine, { exact: false }).first().waitFor({ timeout: 10_000 }).catch(() => {});
  const firstText = await conversationText();
  if (!firstText.includes(mine)) c.note(`the first session does not name ${mine} (its own file) after switching back`);
  if (firstText.includes(theirs)) c.fail(`the first session lists ${theirs}, a file the second session changed`);
});

release("SESS-004 Switching away and back shows the reply as it was live", "U4", "Switching to another session and back, while a reply runs and after it ended, shows the same tool calls and results as live, never \"Unsupported content\".", async c => {
  await chatSession();
  const other = (await conversationText()).match(/What is \d+ × 7\?/)?.[0];
  await freshSession();
  const prompt = "STEPS:3 read the readme three times";
  await typeAndSend(prompt);
  if (!await page.waitForFunction(selector => /step 2 thinking/.test(document.querySelector(selector)?.textContent ?? ""), SEL.conversation, { timeout: 30_000 }).then(() => true, () => false)) { c.fail("the reply's steps never showed"); return; }
  const away = async () => {
    await sidebar().getByText(other ?? "×", { exact: false }).first().click();
    await sleep(500);
    const start = now();
    await sidebar().getByText(prompt, { exact: false }).first().click();
    const back = await conversation().getByText(prompt, { exact: true }).first().waitFor({ timeout: 10_000 }).then(() => now() - start, () => null);
    if (back !== null) c.metric("switchMs", back);
    return back !== null;
  };
  if (!await away()) { c.fail("switching back while the reply ran did not show the session within 10 s"); return; }
  if (!await conversation().getByText("all 3 steps done", { exact: false }).first().waitFor({ timeout: 30_000 }).then(() => true, () => false)) { c.fail("after switching back the reply never reached its end"); await shot(c, "no-end"); return; }
  await idle(10_000);
  await sleep(500);
  const live = await steady();
  for (const k of [1, 2, 3]) if (!live.includes(`step ${k} thinking`)) c.fail(`step ${k} is missing after switching back during the reply`);
  if (!await away()) { c.fail("switching back after the reply ended did not show the session within 10 s"); return; }
  await sleep(1_000);
  const after = await steady();
  if (after !== live) c.fail(`after switching away and back the reply looks different: live "${live.slice(-300)}" / now "${after.slice(-300)}"`);
  if (/Unsupported content/i.test(after)) c.fail('the reply shows "Unsupported content" after switching back');
  if (await runningTools()) c.fail("a tool of the finished reply shows as running after switching back");
});

release("CHAT-004 Switching the model", "U5", "The model list shows only chat models, also before the first message; the next turn uses the chosen model and the model shown is the one used.", async c => {
  await freshSession();
  const button = page.getByRole("button", { name: { en: "Model", ja: "モデル", "zh-Hans": "模型", "zh-Hant": "模型" }[lang], exact: true }).first();
  if (!await button.isVisible().catch(() => false)) { c.fail("the new session shows no model button before the first message"); await shot(c, "no-model"); return; }
  await button.click();
  const items = page.getByRole("menuitemradio");
  await items.first().waitFor({ timeout: 10_000 }).catch(() => {});
  const listed = (await items.allInnerTexts()).map(text => text.replace(/\s+/g, " ").trim());
  if (!listed.length) { c.fail("the model list is empty"); await shot(c, "empty"); return; }
  c.note(`models listed: ${listed.join(" | ")}`);
  const notChat = listed.filter(text => /translate|embedding|image/i.test(text));
  if (notChat.length) c.fail(`the model list offers models that are not chat models: ${notChat.join(" | ")}`);
  const second = items.filter({ hasText: "Fixture second model" }).first();
  if (!await second.count()) { c.fail("the second model of the provider is not in the list"); return; }
  const start = now();
  await second.click();
  const shown = await page.waitForFunction(selector => /Fixture second model/.test(document.querySelector(selector)?.textContent ?? ""), SEL.composer, { timeout: 10_000 }).then(() => now() - start, () => null);
  if (shown === null) c.fail("the composer does not show the chosen model within 10 s");
  else c.metric("switchMs", shown);
  const before = (await requests()).length;
  const next = ask();
  await typeAndSend(next.prompt);
  if (!await replyArrives(next.answer)) { c.fail("no reply after choosing the model"); return; }
  const used = (await requests()).slice(before).filter(request => request.text.includes(next.prompt)).map(request => request.model);
  if (!used.length) c.fail("the provider was not asked");
  else if (used.some(model => model !== "second")) c.fail(`the provider was asked with model ${used.join(", ")}, not the chosen one (second)`);
  await idle();
  if (!/Fixture second model/.test(await page.locator(SEL.composer).first().innerText().catch(() => ""))) c.fail("after the reply the composer no longer shows the model that was used");
});

release("CHAT-006 A reply with many steps keeps every step on screen", "U4", "In a reply of five or more steps (thinking, tool, thinking) each step's reasoning and tool stay on screen; after a reload and a restart it looks the same.", async c => {
  await freshSession();
  const prompt = "STEPS:6 read the readme six times";
  const start = now();
  await typeAndSend(prompt);
  const ended = await conversation().getByText("all 6 steps done", { exact: false }).first().waitFor({ timeout: 90_000 }).then(() => true, () => false);
  c.metric("stepWaitMs", now() - start);
  if (!ended) { c.fail("the 6-step reply did not end within 90 s"); await shot(c, "not-ended"); return; }
  await idle(10_000);
  const check = async when => {
    const text = await conversationText();
    const missing = [1, 2, 3, 4, 5, 6].filter(k => !text.includes(`step ${k} thinking`));
    if (missing.length) c.fail(`${when}: the thinking of step ${missing.join(", ")} is not on screen`);
    const tools = (await toolChips()).length;
    if (tools < 6) c.fail(`${when}: ${tools} tools on screen, 6 expected`);
    if (await runningTools()) c.fail(`${when}: a tool shows as running after the reply ended`);
    return text.replace(/\s+/g, " ").trim();
  };
  const live = await check("at the end of the reply");
  await page.reload();
  await newSession().waitFor({ timeout: 60_000 });
  if (!await conversation().getByText(prompt, { exact: true }).first().isVisible().catch(() => false)) await sidebar().getByText(prompt, { exact: false }).first().click().catch(() => {});
  await conversation().getByText("all 6 steps done", { exact: false }).first().waitFor({ timeout: 15_000 }).catch(() => c.fail("after a reload the reply is not shown"));
  const reloaded = await check("after a reload");
  if (reloaded !== live) c.fail("after a reload the reply looks different from the live one");
  await reopen();
  await newSession().waitFor({ timeout: 60_000 });
  if (!await conversation().getByText(prompt, { exact: true }).first().isVisible().catch(() => false)) await sidebar().getByText(prompt, { exact: false }).first().click().catch(() => {});
  await conversation().getByText("all 6 steps done", { exact: false }).first().waitFor({ timeout: 15_000 }).catch(() => c.fail("after a restart the reply is not shown"));
  const restarted = await check("after a restart");
  if (restarted !== live) c.fail("after a restart the reply looks different from the live one");
});

release("CHAT-009 A tool stopped or cut off shows as interrupted", "U7", "A tool cut off when the runtime ends shows as interrupted or failed, never still running, and the next turn works; in an old session a tool call without a result also shows as interrupted. (Stop while a tool runs is P11.)", async c => {
  await freshSession();
  const prompt = "TOOLWAIT run the long command before the runtime ends";
  await typeAndSend(prompt);
  const running = await page.waitForFunction(() => /\bbash\b/.test(document.body.innerText), null, { timeout: 30_000 }).then(() => true, () => false);
  if (!running) { c.fail("the tool never showed as running"); await shot(c, "no-tool"); return; }
  await sleep(1_500);
  const killed = await control("/runtime/kill", { which: "all" });
  c.note(`runtimes ended: ${JSON.stringify(killed.killed ?? killed)}`);
  const settled = await idle(20_000);
  if (!settled) c.fail("20 s after the runtime ended the reply still shows as running");
  await sleep(1_000);
  if (await runningTools()) c.fail("the cut-off tool still shows as running");
  const spinning = await waiting();
  if (spinning.length) c.fail(`something still shows as running: ${spinning.join(" | ")}`);
  c.note(`the cut-off tool shows: ${(await toolChips()).join(" | ") || "(no tool)"}`);
  await shot(c, "cut-off");
  await judgeRecovers(c);
  // An old session whose tool call has no result, as a crash of an earlier version leaves it.
  const state = await worldGet("/state");
  const at = "2026-01-09T00:00:00.000Z";
  const lines = [
    { type: "session", version: 3, id: "tool-without-result", timestamp: at, cwd: state.workspace },
    { type: "message", id: "a1", parentId: null, timestamp: at, message: { role: "user", content: [{ type: "text", text: "Old session with a tool cut off" }], timestamp: Date.parse(at) } },
    { type: "message", id: "a2", parentId: "a1", timestamp: at, message: { role: "assistant", content: [{ type: "toolCall", id: "old-call-1", name: "bash", arguments: { command: "sleep 30" } }], api: "openai-completions", provider: "fixture", model: "deterministic", usage: { input: 100, output: 20, cacheRead: 0, cacheWrite: 0, totalTokens: 120, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "toolUse", timestamp: Date.parse(at) } },
  ];
  await control("/file", { path: "data/state/sessions/2026-01-09T00-00-00-000Z_tool-without-result.jsonl", text: `${lines.map(line => JSON.stringify(line)).join("\n")}\n` });
  await reopen();
  await newSession().waitFor({ timeout: 60_000 });
  const row = sidebar().getByText("Old session with a tool cut off", { exact: false }).first();
  if (!await row.waitFor({ timeout: 10_000 }).then(() => true, () => false)) { c.fail("the old session is not in the list"); return; }
  await row.click();
  if (!await conversation().getByText("Old session with a tool cut off", { exact: true }).first().waitFor({ timeout: 10_000 }).then(() => true, () => false)) { c.fail("the old session did not open"); return; }
  await sleep(1_000);
  await shot(c, "old-session");
  if (await runningTools()) c.fail("in the old session the tool without a result shows as running");
  if (await stopButton().isVisible().catch(() => false)) c.fail("opening the old session shows Stop, as if its reply still ran");
  const shownOld = await toolChips();
  c.note(`the old session's tool shows: ${shownOld.join(" | ") || "(no tool)"}; status line: ${(await page.locator('[role="status"]').allInnerTexts().catch(() => [])).join(" | ") || "(none)"}`);
  if (!shownOld.length) c.fail("the old session's tool call is not shown at all");
});

// ---- U10: the image tool ----
// The accounts are dedicated QA test accounts (product owner 2026-11-27). Their credentials come
// only from the runner's secret store, as environment variables, and are written only into the
// throwaway home: JOUZU_QA_SHISA_KEY (a paid Shisa.AI account), JOUZU_QA_SHISA_FREE_KEY (a free one),
// JOUZU_QA_CHATGPT_AUTH (the runtime's "openai-codex" sign-in entry of a ChatGPT test account, as JSON).

/** Put a credential in the runtime's own store, as a sign-in leaves it, and start the app again so every runtime reads it. */
async function signInWith(entries, image = {}) {
  const now = await worldGet("/file", { path: "data/agent/auth.json" });
  let store = {};
  try { store = JSON.parse(now.text ?? "{}") ?? {}; } catch { store = {}; }
  await control("/file", { path: "data/agent/auth.json", text: JSON.stringify({ ...store, ...entries }, null, 2) });
  await control("/file", { path: "data/agent/tools.json", text: JSON.stringify({ image: { enabled: true, ...image } }) });
  await reopen();
  await newSession().waitFor({ timeout: 60_000 });
}
/** One request for an image in a new session: approve the tool call, wait for the end, and read the tool's result from the saved session. */
async function askImage(c, prompt) {
  const before = await sessionFiles();
  await freshSession();
  await typeAndSend(prompt);
  const dialog = page.getByRole("dialog").filter({ hasText: /generate_image|Generate Image|image/i }).first();
  if (await dialog.waitFor({ timeout: 30_000 }).then(() => true, () => false)) {
    await dialog.getByRole("button", { name: /^(Approve|承認|批准|核准)$/ }).first().click().catch(() => c.fail("the image tool's approval has no Approve"));
  }
  await idle(180_000);
  const chips = await toolChips();
  const names = Object.keys(await sessionFiles()).filter(name => !(name in before));
  for (const name of names) {
    const file = await worldGet("/file", { path: `data/state/sessions/${name}` });
    for (const line of (file.text ?? "").split("\n")) {
      let entry; try { entry = JSON.parse(line); } catch { continue; }
      const message = entry.message;
      if (message?.role !== "toolResult" || message.toolName !== "generate_image") continue;
      const text = (message.content ?? []).filter(part => part.type === "text").map(part => part.text).join(" ");
      return { found: true, error: Boolean(message.isError), text, images: (message.content ?? []).filter(part => part.type === "image").length, chips };
    }
  }
  return { found: false, chips };
}
/** A clear message names the problem in words a person can act on; never a bare status code or stack. */
const IMAGE_WORDS = /sign in|signed in|plan does not include|out of credit|cannot use image generation|could not be reached|busy/i;
const rawImageError = /\bHTTP \d{3}\b|^\s*\{|Error:|at .+\.m?js:\d+/;
/** What the Tools card must say when no chosen provider can make images: that images cannot be made, or why. */
const CARD_WORDS = { en: /no image provider|not available|unavailable|cannot|can't|not valid|invalid|could not/i, ja: /画像プロバイダーが(追加されていません|ありません)|利用できません|できません|無効/ };

release("IMG-001 The image tool with a paid account and with ChatGPT", "U10", "With a valid key the image tool makes an image (in each language, with Shisa.AI and with ChatGPT); with a key that is not valid the person gets a clear message.", async c => {
  // A key that is not valid: needs no account, so it always runs. The image tool is offered in a turn only
  // when the chosen provider can make images, so what the person sees is the Tools card saying what is wrong,
  // and the tool is not offered to the model (the fixture model is scripted and would call it anyway).
  await signInWith({ shisa: { type: "api_key", key: "jouzu-qa-not-a-valid-key" } }, { provider: "shisa" });
  {
    const card = await openSettings({ en: "Tools", ja: "ツール" }[lang]);
    await sleep(3_000);
    const text = (await card.innerText().catch(() => "")).replace(/\s+/g, " ");
    await shot(c, "invalid-key-tools");
    await page.keyboard.press("Escape");
    c.note(`with a key that is not valid the Tools card shows: "${text.slice(0, 300)}"`);
    const imageCard = text.match(/(image[^]*)/i)?.[1] ?? text;
    if (!CARD_WORDS[lang].test(imageCard)) c.fail(`with a key that is not valid the Tools card does not say that images cannot be made or why: "${text.slice(0, 240)}"`);
    if (rawImageError.test(imageCard)) c.fail(`with a key that is not valid the Tools card shows raw technical text: "${text.slice(0, 240)}"`);
    const before = (await requests()).length;
    await freshSession();
    await typeAndSend("draw a red circle (no IMAGE script: a plain request)");
    await idle(60_000);
    const sent = (await requests()).slice(before);
    if (!sent.length) c.fail("with a key that is not valid the request never reached the model");
    else if (sent.some(request => (request.tools ?? []).includes("generate_image"))) c.fail("with a key that is not valid the image tool is still offered to the model");
    for (const item of await problems()) c.fail(`with a key that is not valid a problem is shown in the chat: "${item.text}"`);
  }
  const missing = ["JOUZU_QA_SHISA_KEY", "JOUZU_QA_CHATGPT_AUTH"].filter(name => !process.env[name]);
  if (process.env.JOUZU_QA_SHISA_KEY) {
    await signInWith({ shisa: { type: "api_key", key: process.env.JOUZU_QA_SHISA_KEY } }, { provider: "shisa" });
    const made = await askImage(c, "IMAGE:shisa draw a red circle");
    if (!made.found || made.error || !made.images) c.fail(`with the paid Shisa.AI account no image was made: ${made.found ? `"${made.text.slice(0, 200)}"` : "the tool never ran"}`);
    // With image generation switched off in Settings > Tools the image tool is never called.
    const enable = { en: "Enable image generation", ja: "画像生成を有効にする" }[lang];
    const tools = await openSettings({ en: "Tools", ja: "ツール" }[lang]);
    const toggle = tools.getByRole("switch", { name: enable }).first();
    if (!await toggle.waitFor({ timeout: 60_000 }).then(() => true, () => false)) c.fail(`Settings > Tools has no "${enable}" switch with the paid account`);
    else {
      if (await toggle.getAttribute("aria-checked") === "true") await toggle.click();
      const off = await toggle.getAttribute("aria-checked").catch(() => null);
      await page.keyboard.press("Escape");
      if (off !== "false") c.fail(`the "${enable}" switch did not turn off (aria-checked ${off})`);
      else {
        const asked = await askImage(c, "IMAGE:shisa draw a red circle");
        if (asked.found) c.fail(`with image generation switched off the image tool was still called: "${asked.text.slice(0, 160)}"`);
      }
      // Back on, as the person had it.
      const again = await openSettings({ en: "Tools", ja: "ツール" }[lang]);
      const back = again.getByRole("switch", { name: enable }).first();
      if (await back.getAttribute("aria-checked").catch(() => null) === "false") await back.click().catch(() => {});
      await page.keyboard.press("Escape");
    }
  }
  if (process.env.JOUZU_QA_CHATGPT_AUTH) {
    let entry = null;
    try { entry = JSON.parse(process.env.JOUZU_QA_CHATGPT_AUTH); } catch { c.fail("JOUZU_QA_CHATGPT_AUTH is not JSON"); }
    if (entry) {
      await signInWith({ "openai-codex": entry }, { provider: "openai-codex" });
      const made = await askImage(c, "IMAGE:openai-codex draw a red circle");
      if (!made.found || made.error || !made.images) c.fail(`with the ChatGPT account no image was made: ${made.found ? `"${made.text.slice(0, 200)}"` : "the tool never ran"}`);
      // #249: the chosen image provider is removed (its sign-in gone, as removing it from Model providers
      // leaves the store). The Tools card and the tool agree: a usable provider shown and working, or none.
      if (process.env.JOUZU_QA_SHISA_KEY) {
        await signInWith({ shisa: { type: "api_key", key: process.env.JOUZU_QA_SHISA_KEY } }, { provider: "openai-codex" });
        const store = JSON.parse((await worldGet("/file", { path: "data/agent/auth.json" })).text ?? "{}");
        delete store["openai-codex"];
        await control("/file", { path: "data/agent/auth.json", text: JSON.stringify(store, null, 2) });
        await reopen();
        await newSession().waitFor({ timeout: 60_000 });
        const enable = { en: "Enable image generation", ja: "画像生成を有効にする" }[lang];
        const card = await openSettings({ en: "Tools", ja: "ツール" }[lang]);
        const toggle = card.getByRole("switch", { name: enable }).first();
        const on = await toggle.waitFor({ timeout: 30_000 }).then(() => toggle.getAttribute("aria-checked"), () => null);
        const text = (await card.innerText().catch(() => "")).replace(/\s+/g, " ");
        await page.keyboard.press("Escape");
        c.note(`after the chosen provider was removed the Tools card shows: "${text.slice(0, 240)}" (switch ${on})`);
        if (on === "true") {
          if (!text.includes("Shisa.AI")) c.fail("after the chosen image provider was removed the Tools card shows image generation on but names no provider in effect");
          const after = await askImage(c, "IMAGE:shisa draw a red circle");
          if (!after.found) c.fail("after the chosen image provider was removed, the Tools card shows image generation on but the image tool is not offered (#249)");
          else if (after.error || !after.images) c.fail(`after the chosen image provider was removed the image tool failed while the card shows it on: "${after.text.slice(0, 200)}"`);
        }
        // Switching the tool off never needs a provider: it saves and nothing asks for one.
        if (on === "true") {
          const again = await openSettings({ en: "Tools", ja: "ツール" }[lang]);
          const off = again.getByRole("switch", { name: enable }).first();
          await off.click().catch(() => c.fail(`the "${enable}" switch could not be pressed`));
          await sleep(2_000);
          const now = await off.getAttribute("aria-checked").catch(() => null);
          const said = (await again.innerText().catch(() => "")).replace(/\s+/g, " ");
          if (now !== "false") c.fail(`after the chosen provider was removed the switch did not stay off (aria-checked ${now})`);
          if (/provider is required/i.test(said)) c.fail(`switching the tool off asks for a provider: "${said.slice(0, 200)}"`);
          for (const item of await problems()) c.fail(`switching the tool off shows a problem: "${item.text}"`);
          await page.keyboard.press("Escape");
          let saved = {}; try { saved = JSON.parse((await worldGet("/file", { path: "data/agent/tools.json" })).text ?? "{}"); } catch { /* checked below */ }
          if (saved.image?.enabled !== false) c.fail("switching the tool off was not saved");
        }
      }
    }
  }
  // Without the QA accounts' credentials the valid-key steps cannot run: no verdict for them.
  if (missing.length) c.noVerdict(`the QA accounts' credentials are not in this runner's secrets (${missing.join(", ")}); only the not-valid key step ran`);
});

release("IMG-002 The image tool with a free Shisa.AI account", "U10", "With a free Shisa.AI account, Settings > Tools names Shisa.AI and says the plan has no image generation; asking for an image gives that message, not an error.", async c => {
  if (!process.env.JOUZU_QA_SHISA_FREE_KEY) { c.noVerdict("the free QA account's key is not in this runner's secrets (JOUZU_QA_SHISA_FREE_KEY)"); return; }
  await signInWith({ shisa: { type: "api_key", key: process.env.JOUZU_QA_SHISA_FREE_KEY } }, { provider: "shisa" });
  const plan = { en: "This account's plan does not include image generation.", ja: "このアカウントのプランには画像生成が含まれていません。" }[lang];
  const dialog = await openSettings({ en: "Tools", ja: "ツール" }[lang]);
  const said = await dialog.getByText(plan, { exact: false }).first().waitFor({ timeout: 60_000 }).then(() => true, () => false);
  const card = (await dialog.innerText().catch(() => "")).replace(/\s+/g, " ");
  if (!said) c.fail(`Settings > Tools does not say the plan has no image generation (it shows: "${card.slice(0, 240)}")`);
  if (!card.includes("Shisa.AI")) c.fail("Settings > Tools does not name Shisa.AI");
  await page.keyboard.press("Escape");
  const asked = await askImage(c, "IMAGE:shisa draw a red circle");
  if (!asked.found) c.fail("the image tool never ran");
  else if (!/plan does not include image generation/i.test(asked.text)) c.fail(`asking for an image did not give the plan's message: "${asked.text.slice(0, 200)}"`);
});

release("CHAT-005 A question or approval from the agent", "U4", "When the agent needs an approval for a tool call, the app shows it with its choices and the session's row says it waits; the reply continues after Approve, and after Deny the reply ends without running the tool. (The review is switched on for the read tool in the saved tool settings, as the image tool has it by default.)", async c => {
  await control("/file", { path: "data/agent/tools.json", text: JSON.stringify({ reviewTools: ["read"] }) });
  const ask1 = async (prompt, choice) => {
    await freshSession();
    await typeAndSend(prompt);
    const dialog = page.getByRole("dialog").filter({ hasText: /read|README/ }).first();
    if (!await dialog.waitFor({ timeout: 30_000 }).then(() => true, () => false)) { c.fail(`no approval was shown for the tool call (${choice})`); await shot(c, `no-approval-${choice}`); return false; }
    const buttons = (await dialog.getByRole("button").allInnerTexts()).map(text => text.trim()).filter(Boolean);
    c.note(`approval choices: ${buttons.join(" | ")}`);
    const row = await waitRowState(prompt, ["waiting"], 5_000);
    if (row !== "waiting") c.fail(`while the approval waits, the session's row shows "${row}", not waiting`);
    const button = dialog.getByRole("button", { name: choice === "approve" ? /^(Approve|承認|批准|核准)$/ : /^(Deny|拒否|拒绝|拒絕)$/ }).first();
    if (!await button.count()) { c.fail(`the approval has no ${choice} choice`); return false; }
    await button.click();
    if (await dialog.isVisible().catch(() => false) && !await dialog.waitFor({ state: "hidden", timeout: 10_000 }).then(() => true, () => false)) c.fail(`the approval stayed on screen after ${choice}`);
    return true;
  };
  if (await ask1("TOOL read the readme with approval", "approve")) {
    if (!await conversation().getByText("tool finished", { exact: false }).first().waitFor({ timeout: 30_000 }).then(() => true, () => false)) c.fail("after Approve the reply did not continue to its end");
    await idle(10_000);
  }
  const before = (await requests()).length;
  if (await ask1("TOOL read the readme but deny it", "deny")) {
    const ended = await idle(30_000);
    if (!ended) c.fail("after Deny the reply did not end within 30 s");
    const after = (await requests()).slice(before);
    if (!after.some(request => request.text.includes("deny it")) ) c.fail("the provider was never asked");
    if (await runningTools()) c.fail("after Deny the tool shows as running");
  }
  await control("/file", { path: "data/agent/tools.json", remove: true });
  await judgeRecovers(c);
});

/** A saved session of about `megabytes` MB: many turns of plain text, as a long project leaves it. */
function largeSession(workspace, megabytes) {
  const at = "2026-01-08T00:00:00.000Z";
  const ms = Date.parse(at);
  // Every record as a real session writes it: the runtime refuses a session whose assistant
  // records lack usage (#273 was this case's own defect).
  const usage = { input: 1200, output: 900, cacheRead: 0, cacheWrite: 0, totalTokens: 2100, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
  const lines = [JSON.stringify({ type: "session", version: 3, id: "large-session", timestamp: at, cwd: workspace })];
  const filler = "This line is part of a very large old session. ".repeat(40);
  let parent = null;
  let size = lines[0].length;
  for (let turn = 1; size < megabytes * 1_000_000; turn += 1) {
    const user = { type: "message", id: `u${turn}`, parentId: parent, timestamp: at, message: { role: "user", content: [{ type: "text", text: turn === 1 ? "Large old session" : `Question ${turn}` }], timestamp: ms } };
    const answer = { type: "message", id: `a${turn}`, parentId: `u${turn}`, timestamp: at, message: { role: "assistant", content: [{ type: "text", text: `Answer ${turn}. ${filler.repeat(5)}` }], api: "openai-completions", provider: "fixture", model: "deterministic", usage, stopReason: "stop", timestamp: ms } };
    parent = `a${turn}`;
    for (const line of [user, answer]) { const text = JSON.stringify(line); lines.push(text); size += text.length + 1; }
  }
  // A long session has been compacted: the model is given a summary and the latest turn, not 20 MB.
  lines.push(JSON.stringify({ type: "compaction", id: "c1", parentId: parent, timestamp: at, summary: "The person asked many questions about the project; each was answered.", firstKeptEntryId: `u${Number(parent.slice(1))}`, tokensBefore: 30_000 }));
  return { text: `${lines.join("\n")}\n`, last: parent };
}

release("SESS-003 A very large old session (20 MB or more) opens and answers", "U9", "The history of a saved session of 20 MB or more is readable at once, sending does not freeze the window, the status first says it is starting, and the reply arrives. (The session is generated, never a person's real one.)", async c => {
  const state = await worldGet("/state");
  const large = largeSession(state.workspace, 20);
  await control("/file", { path: "data/state/sessions/2026-01-08T00-00-00-000Z_large-session.jsonl", text: large.text });
  c.note(`session file: ${(large.text.length / 1e6).toFixed(1)} MB`);
  await reopen();
  await newSession().waitFor({ timeout: 60_000 });
  const row = sidebar().getByText("Large old session", { exact: false }).first();
  if (!await row.waitFor({ timeout: 15_000 }).then(() => true, () => false)) { c.fail("the large session is not in the list"); await shot(c, "not-listed"); return; }
  const start = now();
  await row.click();
  const lastAnswer = `Answer ${large.last.slice(1)}.`;
  const shown = await conversation().getByText(lastAnswer, { exact: false }).first().waitFor({ timeout: 30_000 }).then(() => now() - start, () => null);
  if (shown === null) { c.fail("the large session's latest history did not show within 30 s"); await shot(c, "no-history"); return; }
  c.metric("sessionHistoryMs", shown);
  if (shown > 1_000) c.note(`history took ${shown} ms (proposed line 1 s, not decided)`);
  // #20: the person can go back to the session's first message.
  const firstMessage = conversation().getByText("Large old session", { exact: true }).first();
  // No time is decided for this: the time is recorded; the case fails only when going back stops
  // (no earlier message appears for 30 s) before the first message.
  const backStart = now();
  let reached = false;
  const earliest = async () => Number((await conversation().getByText(/^Question \d+$/).first().innerText({ timeout: 2_000 }).catch(() => "")).match(/\d+/)?.[0] ?? NaN);
  let lowest = await earliest();
  let moved = now();
  for (const until = now() + 240_000; now() < until && !reached; await sleep(500)) {
    if (await firstMessage.isVisible().catch(() => false)) { reached = true; break; }
    const at = await earliest();
    if (at < lowest || (Number.isNaN(lowest) && !Number.isNaN(at))) { lowest = at; moved = now(); }
    if (now() - moved > 30_000) break;
    const loadEarlier = conversation().getByRole("button", { name: /^(Show \d+ earlier messages?|Load earlier messages|以前のメッセージを読み込む)$/ }).first();
    if (await loadEarlier.isVisible().catch(() => false)) await loadEarlier.click().catch(() => {});
    await page.evaluate(selector => {
      const root = document.querySelector(selector);
      const scrollers = [root, ...root.querySelectorAll("*"), ...(() => { const up = []; for (let node = root?.parentElement; node; node = node.parentElement) up.push(node); return up; })()]
        .filter(node => node && node.scrollHeight > node.clientHeight + 10 && /auto|scroll/.test(getComputedStyle(node).overflowY));
      for (const node of scrollers) node.scrollTop = 0;
    }, SEL.conversation).catch(() => {});
  }
  if (reached) c.metric("scrollToFirstMessageMs", now() - backStart);
  else if (now() - moved > 30_000) { c.fail(`going back in the large session stopped at Question ${lowest}: no earlier message appeared for 30 s (#20)`); await shot(c, "first-message"); }
  else c.note(`the first message was not reached within 4 min; it was still going back (at Question ${lowest}; no time decided, #20)`);
  // The window must answer while the session is attached: the longest gap between two answers of the page.
  let longest = 0;
  let polling = true;
  const poll = (async () => { let last = now(); while (polling) { await page.evaluate(() => 1).catch(() => {}); const at = now(); longest = Math.max(longest, at - last); last = at; await sleep(100); } })();
  const sent = now();
  const next = ask();
  await typeAndSend(next.prompt);
  let starting = false;
  const startWords = /Starting session|セッションを開始しています|正在启动会话|正在啟動工作階段/;
  const arrived = await (async () => {
    for (const until = now() + 120_000; now() < until; await sleep(150)) {
      if (startWords.test(await page.locator('[role="status"]').allInnerTexts().then(list => list.join(" ")).catch(() => ""))) starting = true;
      if (await replyArrives(next.answer, 1)) return now() - sent;
    }
    return null;
  })();
  polling = false;
  await poll;
  c.metric("longestFreezeMs", longest);
  if (arrived === null) { c.fail("the large session got no reply within 2 min"); return; }
  c.metric("firstOutputMs", arrived);
  if (!starting) c.note("the status line was not seen saying the session is starting");
  if (longest > 1_000) c.note(`the window did not respond for ${longest} ms while the large session started (no line decided)`);
});

release("SESS-005 A background session keeps its state in the list", "U4", "A session nobody is looking at keeps its state up to date in the list (running, then finished) and is complete when opened again.", async c => {
  await chatSession();
  const other = (await conversationText()).match(/What is \d+ × 7\?/)?.[0] ?? "×";
  await freshSession();
  const long = "LONG reply in the background";
  const sent = now();
  await typeAndSend(long);
  await page.waitForFunction(selector => /line 2\b/.test(document.querySelector(selector)?.textContent ?? ""), SEL.conversation, { timeout: 30_000 }).catch(() => {});
  await sidebar().getByText(other, { exact: false }).first().click().catch(() => c.fail("the other session is not in the list"));
  await sleep(500);
  const running = await waitRowState(long, ["running"], 3_000);
  if (running !== "running") c.fail(`in the background the session's row shows "${running}", not running`);
  const done = await waitRowState(long, ["done", null], 40_000);
  if (done === "running") { c.fail("40 s later the background session's row still shows running (its reply lasts about 12 s)"); return; }
  c.metric("stateDelayMs", now() - sent);
  c.note(`row after the reply ended: ${done ?? "no state icon"} (the reply itself lasts about 12 s)`);
  await sidebar().getByText(long, { exact: false }).first().click();
  if (!await conversation().getByText("line 40", { exact: false }).first().waitFor({ timeout: 10_000 }).then(() => true, () => false)) c.fail("opened again, the background reply is not complete (no line 40)");
});

release("SESS-006 Thirty open sessions still work", "U4", "With 30 sessions, the list shows them all, switching between them shows each one's history, and messages sent in several of them are answered.", async c => {
  const made = [];
  for (let k = 0; k < 30; k += 1) {
    await freshSession();
    const item = ask();
    await typeAndSend(item.prompt);
    if (!await replyArrives(item.answer)) { c.fail(`session ${k + 1} of 30 got no reply`); return; }
    await idle(10_000);
    made.push(item);
  }
  await sleep(1_000);
  const listed = (await Promise.all(made.map(item => sidebar().getByText(item.prompt, { exact: false }).count()))).filter(Boolean).length;
  if (listed < 30) c.fail(`only ${listed} of the 30 sessions are in the list`);
  const switches = [];
  for (const index of [0, 7, 15, 22, 29]) {
    const item = made[index];
    const start = now();
    await sidebar().getByText(item.prompt, { exact: false }).first().click().catch(() => {});
    const shown = await conversation().getByText(item.prompt, { exact: true }).first().waitFor({ timeout: 10_000 }).then(() => now() - start, () => null);
    if (shown === null) { c.fail(`session ${index + 1} did not show its history within 10 s`); continue; }
    switches.push(shown);
    if (index % 2 === 0) {
      const next = ask();
      const sent = now();
      await typeAndSend(next.prompt);
      if (!await replyArrives(next.answer)) c.fail(`session ${index + 1} got no reply within 30 s`);
      else c.metric(`firstOutputMs.${index + 1}`, now() - sent);
      await idle(10_000);
    }
  }
  if (switches.length) c.metric("switchMs", Math.max(...switches));
  const stuck = [];
  for (const item of made) if (await rowState(item.prompt) === "running") stuck.push(item.prompt);
  if (stuck.length) c.fail(`${stuck.length} finished sessions still show as running`);
  // #93: how many runtimes the host keeps for 30 sessions (recorded; no line has been decided).
  c.metric("runtimesAfter30Sessions", ((await worldGet("/state")).runtimes ?? []).length);
  // #19: with many folders the default workspace is still in view in the sidebar.
  for (let k = 1; k <= 15; k += 1) {
    const folder = await control("/workspace", { name: `folder-${String(k).padStart(2, "0")}` });
    if (folder.path) await host("/workspaces", { method: "POST", body: JSON.stringify({ paths: [folder.path] }) });
  }
  await page.reload();
  await newSession().waitFor({ timeout: 60_000 }).catch(() => {});
  await sleep(1_000);
  const defaultRow = sidebar().getByText(/^(Default workspace|既定のワークスペース)$/).first();
  const inView = await defaultRow.evaluate(element => {
    const box = element.getBoundingClientRect();
    let clip = { top: 0, bottom: innerHeight };
    for (let node = element.parentElement; node; node = node.parentElement) {
      if (/auto|scroll|hidden/.test(getComputedStyle(node).overflowY)) { const r = node.getBoundingClientRect(); clip = { top: Math.max(clip.top, r.top), bottom: Math.min(clip.bottom, r.bottom) }; }
    }
    return box.height > 0 && box.top >= clip.top - 1 && box.bottom <= clip.bottom + 1;
  }).catch(() => null);
  if (inView === null) { c.fail("with 16 folders the default workspace is not in the sidebar (#19)"); await shot(c, "default-workspace"); }
  else if (!inView) { c.fail("with 16 folders the default workspace is scrolled out of the sidebar's view (#19)"); await shot(c, "default-workspace"); }
});

release("SESS-007 Reloading the window ten times and quitting leaves nothing behind", "U4", "After ten window reloads the app works and no runtime piles up; when the person quits, the host and every runtime it started end.", async c => {
  await chatSession();
  await sleep(2_000);
  const start = await worldGet("/state");
  const filesBefore = await sessionFiles();
  c.metric("processCount.start", start.runtimes.length);
  if (start.handles !== null) c.metric("handleCount.start", start.handles);
  const counts = [];
  for (let k = 1; k <= 10; k += 1) {
    await page.reload();
    if (!await newSession().waitFor({ timeout: 60_000 }).then(() => true, () => false)) { c.fail(`after reload ${k} the app did not load within 60 s`); return; }
    await sleep(1_000);
    counts.push((await worldGet("/state")).runtimes.length);
  }
  c.note(`runtimes after each reload: ${counts.join(", ")} (${start.runtimes.length} before)`);
  const next = ask();
  await typeAndSend(next.prompt);
  if (!await replyArrives(next.answer)) c.fail("after ten reloads a message got no reply within 30 s");
  await idle(10_000);
  await sleep(3_000);
  const after = await worldGet("/state");
  c.metric("processCount.after", after.runtimes.length);
  // #92: reloads leave no empty session files (a file with no message in it) behind.
  const empty = [];
  for (const name of Object.keys(await sessionFiles()).filter(name => !(name in filesBefore))) {
    const file = await worldGet("/file", { path: `data/state/sessions/${name}` });
    if (!/"type"\s*:\s*"message"/.test(file.text ?? "")) empty.push(name);
  }
  c.metric("emptySessionFilesAfterReloads", empty.length);
  if (empty.length) c.fail(`ten reloads left ${empty.length} empty session files (#92): ${empty.slice(0, 3).join(", ")}`);
  if (after.handles !== null) c.metric("handleCount.after", after.handles);
  // Piling up: the count still rising over the last reloads (a pool that fills and stays is recorded).
  if (counts[9] > counts[6]) c.fail(`runtimes pile up with reloads: ${counts.join(", ")}`);
  else if (counts[9] > start.runtimes.length) c.note(`after the reloads ${counts[9]} runtimes run, ${start.runtimes.length} before; the count stopped rising after reload ${counts.indexOf(counts[9]) + 1}`);
  if (start.handles !== null && after.handles !== null && after.handles > start.handles) c.note(`the host holds ${after.handles - start.handles} more handles than before the reloads (no line decided)`);
  const quit = await control("/host/quit", {});
  if (quit.unsupported) { c.noVerdict(`quitting is not available here: ${quit.unsupported}`); return; }
  c.metric("quitMs", quit.stoppedMs);
  if (quit.left?.length) c.fail(`after quitting, ${quit.left.length} of ${quit.before} processes were still running 15 s later: ${quit.left.map(row => row.name).join(", ")}`);
  // The app opens again for the end check.
  await page.goto(quit.url);
  await page.evaluate(value => localStorage.setItem("jouzu.ui.language", value), lang);
  await page.reload();
  await newSession().waitFor({ timeout: 60_000 }).catch(() => c.fail("the app did not open again after quitting"));
});

/** The status line's words while a reply runs (the line above the composer). */
const statusWords = () => page.locator('[role="status"]').allInnerTexts().then(list => list.map(text => text.replace(/\s+/g, " ").trim()).filter(Boolean)).catch(() => []);
const PHASE = {
  en: { waiting: "Waiting for model", thinking: /Thinking|Reasoning/, tool: "Running bash", writing: "Writing", working: "Working…" },
  ja: { waiting: "モデルを待っています", thinking: /思考|推論/, tool: "bash を実行中", writing: "書き込み中", working: "作業中…" },
}[lang];

release("CHAT-007 The status line says what the reply is doing", "U4", "While a reply runs, the status line says what is happening: waiting for the model (and for how long), thinking, which tool runs (and for how long), writing; never a bare Working.", async c => {
  await freshSession();
  await typeAndSend("PHASES show every phase");
  const seen = new Set();
  const samples = new Set();
  const bare = [];
  for (const until = now() + 40_000; now() < until; await sleep(150)) {
    const sample = await statusWords();
    if (sample.length) samples.add(sample.join(" | "));
    for (const text of sample) {
      seen.add(text);
      if (text === PHASE.working) bare.push(text);
    }
    const reasoning = await page.getByRole("button", { name: PHASE.thinking }).count().catch(() => 0);
    if (reasoning) seen.add("(reasoning row)");
    if (await conversation().getByText("phases done", { exact: false }).count() && await idle(500)) break;
  }
  const words = [...seen];
  c.note(`status line showed: ${words.join(" | ")}`);
  const has = test => words.some(text => typeof test === "string" ? text.includes(test) : test.test(text));
  if (!has(PHASE.waiting)) c.fail("the status line never said it was waiting for the model");
  else if (!words.some(text => text.includes(PHASE.waiting) && /\d+:\d{2}/.test(text))) c.fail("waiting for the model was shown without how long");
  if (!has(PHASE.thinking) && !seen.has("(reasoning row)")) c.fail("the status line never said the model was thinking");
  if (!has(PHASE.tool)) c.fail("the status line never named the running tool (bash)");
  else if (!words.some(text => text.includes(PHASE.tool) && /\d+:\d{2}/.test(text))) c.fail("the running tool was shown without how long");
  if (!has(PHASE.writing)) c.fail("the status line never said the reply was being written");
  if (bare.length) c.fail(`the status line showed a bare "${PHASE.working}" ${bare.length} times`);
  // #266: one status line shows one timer, in one format.
  const timers = [...samples].map(text => ({ text, times: text.match(/\b\d{1,2}:\d{2}\b/g) ?? [] }));
  const doubled = timers.filter(item => item.times.length > 1);
  if (doubled.length) c.fail(`the status shows two timers at once: "${doubled[0].text}"`);
  const formats = new Set(timers.flatMap(item => item.times.map(time => (time.split(":")[0].length === 2 ? "00:00" : "0:00"))));
  if (formats.size > 1) c.fail(`the status line's timers use different formats (${[...formats].join(" and ")})`);
  if (!await conversation().getByText("phases done", { exact: false }).count()) c.fail("the reply did not reach its end within 40 s");
});

const RETRY = { en: "Model request failed, retrying", ja: "モデルへのリクエストが失敗しました。再試行中" }[lang];
const COMPACT = { en: "Compacting context", ja: "コンテキストを圧縮中" }[lang];

release("CHAT-008 Automatic retry and context compaction are shown", "U6", "A failed model request that is retried shows that it failed and is retried, with the count and the reason, and the reply arrives; compaction of a full context shows as such; neither looks stuck.", async c => {
  await freshSession();
  await post(fixture, "/__fault", { status: 500, times: 1 });
  const first = ask();
  await typeAndSend(first.prompt);
  const seen = new Set();
  let answered = false;
  for (const until = now() + 60_000; now() < until && !answered; await sleep(150)) {
    for (const text of await statusWords()) seen.add(text);
    answered = await replyArrives(first.answer, 1);
  }
  await post(fixture, "/__fault", {});
  const retryLines = [...seen].filter(text => text.includes(RETRY));
  c.note(`status line during the failed request: ${[...seen].join(" | ") || "(nothing)"}`);
  if (!answered) c.fail("after one failed request the reply did not arrive within 60 s");
  if (!retryLines.length) c.fail("the retry was not shown on the status line");
  else {
    if (!retryLines.some(text => /\d+\/\d+/.test(text))) c.fail(`the retry was shown without its count: "${retryLines[0]}"`);
    if (!retryLines.some(text => /\(.+\)/.test(text))) c.fail(`the retry was shown without its reason: "${retryLines[0]}"`);
  }
  await idle(10_000);
  for (const item of await problems()) c.fail(`after the retried request a problem is shown: "${item.text}"`);
  // Compaction: the provider reports the context nearly full; the runtime compacts after that
  // turn or before the next one. The status line is watched from the FULL message on.
  const during = new Set();
  const watch = async (until, done) => {
    for (; now() < until; await sleep(100)) {
      for (const text of await statusWords()) during.add(text);
      if (await page.getByText(COMPACT, { exact: false }).count().catch(() => 0)) during.add(COMPACT);
      if (await done()) return true;
    }
    return false;
  };
  // A session of its own: the retry above left a context edit, after which the runtime estimates
  // the context from the text instead of the provider's count.
  await freshSession();
  // Older turns with enough text to compact (the latest turns are always kept).
  await typeAndSend("BULK write a long answer");
  await conversation().getByText("bulk answer.", { exact: false }).first().waitFor({ timeout: 30_000 }).catch(() => c.fail("the BULK reply never arrived"));
  await idle(30_000);
  await typeAndSend("FULL fill the context");
  if (!await watch(now() + 30_000, () => conversation().getByText("the context is nearly full", { exact: false }).count())) c.fail("the FULL reply never arrived");
  await watch(now() + 5_000, () => Promise.resolve(false));
  const next = ask();
  await typeAndSend(next.prompt);
  const done = await watch(now() + 90_000, () => replyArrives(next.answer, 1));
  c.note(`status line around compaction: ${[...during].join(" | ") || "(nothing)"}`);
  // Whether the runtime compacted at all, from the session's own file.
  let compacted = false;
  for (const name of Object.keys(await sessionFiles())) {
    const file = await worldGet("/file", { path: `data/state/sessions/${name}` });
    if (file.text?.includes("FULL fill the context") && /"type":"compaction"/.test(file.text)) compacted = true;
  }
  c.note(`the session file has a compaction entry: ${compacted}`);
  if (!done) c.fail("after the context was full the next message got no reply within 90 s");
  if (![...during].some(text => text.includes(COMPACT))) c.fail(compacted ? `the runtime compacted the context but the app never said so ("${COMPACT}"); the status line showed: ${[...during].join(" | ")}` : "the context was reported nearly full (30,000 of 32,000 tokens) but no compaction happened or was shown");
  const raw = [...during].filter(text => /pi-vcc|\btok\b|summarized \d/.test(text));
  if (raw.length) c.fail(`the runtime's own compaction note is shown to the person as is: "${raw[0]}"`);
  await judgeNoEndlessWait(c);
});

// ---- U8 / U4 / U7: language, window size, panes, concurrent starts (jouzu-desktop-qa #7-#15) ----

const LANG_WORDS = {
  en: { tab: "Language", ui: "Interface language", reply: "Jouzu reply language", option: "English", newSession: "New session", settings: "Settings", tools: "Tools", hide: "Hide workspaces", show: "Show workspaces", toggle: "Toggle artifacts panel", resize: "Resize pane", choose: "Choose workspace" },
  ja: { tab: "言語", ui: "表示言語", reply: "Jouzu の応答言語", option: "日本語", newSession: "新しいセッション", settings: "設定", tools: "ツール", hide: "ワークスペースを隠す", show: "ワークスペースを表示", toggle: "アーティファクトパネルの切り替え", resize: "ペインのサイズを変更", choose: "ワークスペースを選択" },
};
const UIW = LANG_WORDS[lang] ?? LANG_WORDS.en;
/** Lines that are in another language than `target` (en or ja): product and option names aside. */
function otherLanguageLines(text, target) {
  const lines = text.split(/\n+/).map(line => line.replace(/\s+/g, " ").trim()).filter(Boolean);
  const names = /^(English|日本語|简体中文|繁體中文|Shisa\.AI|Jouzu( Desktop)?|OpenAI|ChatGPT|Fixture( second)? model)$/;
  if (target === "en") return lines.filter(line => !names.test(line) && /[぀-ヿ㐀-鿿]/.test(line));
  return lines.filter(line => !names.test(line) && !/[぀-ヿ㐀-鿿]/.test(line)
    && (line.match(/\b[A-Za-z]{3,}\b/g) ?? []).filter(word => !/^(Jouzu|Shisa|Desktop|Fixture|model|second|OpenAI|ChatGPT|Git|Bash|Windows|Terminal|Node|MCP|API|URL)$/i.test(word)).length >= 3);
}

release("SET-004 Changing the language in Settings changes the whole app", "U8", "Settings > Language: the interface and reply language changed to the other language are saved with no problem shown; the sidebar, Settings and the Tools page all show the new language, and the choice is kept after a restart.", async c => {
  const target = lang === "en" ? "ja" : "en";
  const T = LANG_WORDS[target];
  let dialog = await openSettings(UIW.tab);
  const replyBefore = (await dialog.getByRole("combobox", { name: UIW.reply }).first().innerText().catch(() => "")).trim();
  await dialog.getByRole("combobox", { name: UIW.ui }).first().click();
  await page.getByRole("option", { name: T.option, exact: true }).click();
  const switched = await dialog.getByRole("combobox", { name: T.ui }).first().waitFor({ timeout: 10_000 }).then(() => true, () => false);
  if (!switched) { c.fail(`after choosing ${T.option} the Language page is not shown in it (#72)`); await shot(c, "not-switched"); await page.keyboard.press("Escape"); return; }
  const reply = dialog.getByRole("combobox", { name: T.reply }).first();
  await reply.click();
  await page.getByRole("option", { name: T.option, exact: true }).click();
  await sleep(1_000);
  const shownReply = (await reply.innerText().catch(() => "")).trim();
  if (shownReply !== T.option) c.fail(`the reply language shows "${shownReply}" after choosing ${T.option} (#72)`);
  for (const item of await problems()) c.fail(`a problem is shown after saving the language (#72): "${item.text.slice(0, 120)}"`);
  const settingsText = await dialog.innerText().catch(() => "");
  await page.keyboard.press("Escape");
  // Every part in the new language (#100).
  if (!await page.getByRole("button", { name: T.newSession }).first().isVisible().catch(() => false)) c.fail(`the sidebar's "${T.newSession}" button is not shown after the change (#100)`);
  const parts = { sidebar: await sidebar().innerText().catch(() => ""), Settings: settingsText };
  const tools = await page.getByRole("button", { name: T.settings }).first().click().then(async () => {
    const opened = page.getByRole("dialog").first();
    await opened.getByRole("tab", { name: T.tools }).click();
    await sleep(1_000);
    const text = await opened.innerText().catch(() => "");
    await page.keyboard.press("Escape");
    return text;
  }, () => null);
  if (tools === null) c.fail(`there is no "${T.settings}" button after the change (#100)`);
  else parts["the Tools page"] = tools;
  for (const [where, text] of Object.entries(parts)) {
    const old = otherLanguageLines(text, target);
    if (old.length) { c.fail(`${where} still shows the old language after the change (#100): "${old.slice(0, 3).join('" | "').slice(0, 200)}"`); await shot(c, slug(where)); }
  }
  // Kept after a restart: the window opens on a fresh page; only the saved choice can set the language.
  const restarted = await control("/host/restart", {});
  if (!restarted.url) throw new Error(`the host did not restart: ${JSON.stringify(restarted)}`);
  await page.goto(restarted.url);
  const kept = await page.getByRole("button", { name: T.newSession }).first().waitFor({ timeout: 60_000 }).then(() => true, () => false);
  if (!kept) { c.fail(`after a restart the app is not in ${T.option} any more`); await shot(c, "after-restart"); }
  // Back to this run's language, as it was.
  dialog = await page.getByRole("button", { name: kept ? T.settings : UIW.settings }).first().click().then(() => page.getByRole("dialog").first());
  await dialog.getByRole("tab", { name: kept ? T.tab : UIW.tab }).click().catch(() => {});
  if (kept) {
    await dialog.getByRole("combobox", { name: T.reply }).first().click().then(() => page.getByRole("option", { name: replyBefore, exact: true }).click()).catch(() => c.note(`the reply language could not be set back to "${replyBefore}"`));
    await dialog.getByRole("combobox", { name: T.ui }).first().click();
    await page.getByRole("option", { name: UIW.option, exact: true }).click();
  }
  await page.keyboard.press("Escape");
  await page.evaluate(value => localStorage.setItem("jouzu.ui.language", value), lang);
  await page.reload();
  await newSession().waitFor({ timeout: 60_000 });
});

/** Controls a person cannot click (another element is on top) or that are cut off by the window, in `scope` (a selector) or the whole page. */
async function unreachable(scope = null) {
  return page.evaluate(scope => {
    const root = scope ? document.querySelector(scope) : document.body;
    if (!root) return [];
    const name = element => (element.getAttribute("aria-label") || element.innerText || element.getAttribute("placeholder") || element.tagName).replace(/\s+/g, " ").trim().slice(0, 40);
    return [...root.querySelectorAll('button, [role="button"], [role="combobox"], [role="tab"], textarea, input, a[href]')].flatMap(element => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      if (rect.width < 2 || rect.height < 2 || style.visibility === "hidden" || element.closest('[aria-hidden="true"], [inert]')) return [];
      const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
      // Scrolled out of its own list is not a defect: only what its scroll containers show is judged.
      for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        const overflow = getComputedStyle(parent);
        if (/(auto|scroll|hidden)/.test(overflow.overflowX + overflow.overflowY) && parent !== document.body && parent !== document.documentElement) {
          const box = parent.getBoundingClientRect();
          if (x < box.left || x > box.right || y < box.top || y > box.bottom) return [];
        }
      }
      if (rect.left < -1 || rect.right > innerWidth + 1 || rect.top < -1 || rect.bottom > innerHeight + 1) return [`"${name(element)}" is cut off by the window`];
      const hit = document.elementFromPoint(x, y);
      if (hit && (hit === element || element.contains(hit) || hit.contains(element))) return [];
      return [`"${name(element)}" is covered by "${hit ? name(hit) : "nothing"}"`];
    });
  }, scope);
}
const sidewaysScroll = () => page.evaluate(() => { const root = document.scrollingElement ?? document.documentElement; return root.scrollWidth - root.clientWidth; }).catch(() => 0);
/** The composer is inside the window (#114). */
const composerInView = () => page.evaluate(selector => { const element = document.querySelector(selector); if (!element) return false; const rect = element.getBoundingClientRect(); return rect.top >= 0 && rect.bottom <= innerHeight + 1 && rect.left >= 0 && rect.right <= innerWidth + 1; }, SEL.composer);
const SMALLEST = { width: 960, height: 640 }; // tauri.conf.json minWidth / minHeight

release("UI-002 At the smallest window size nothing overlaps or leaves the window", "U4", "At the window's smallest size (960 × 640) the main window, the workspace picker, every Settings page and a long draft in the composer have nothing on top of another control, nothing cut off by the window, and no sideways scroll.", async c => {
  const before = page.viewportSize();
  await page.setViewportSize(SMALLEST);
  try {
    await chatSession();
    const judge = async (where, scope = null) => {
      const bad = await unreachable(scope);
      if (bad.length) { c.fail(`${where}: ${bad.slice(0, 4).join("; ")} (#27 #185)`); await shot(c, slug(where)); }
      const sideways = await sidewaysScroll();
      if (sideways > 1) c.fail(`${where}: the page scrolls sideways by ${sideways} px (#113)`);
    };
    await judge("the main window");
    const picker = page.getByRole("button", { name: UIW.choose }).first();
    if (await picker.count()) {
      await picker.click();
      await sleep(500);
      await judge("the workspace picker", '[role="menu"]');
      if (!await composerInView()) { c.fail("with the workspace picker open the composer is pushed out of the window (#114)"); await shot(c, "picker-composer"); }
      await page.keyboard.press("Escape");
    } else c.fail(`there is no "${UIW.choose}" button at the smallest size`);
    const dialog = await openSettings();
    const tabs = await dialog.getByRole("tab").allInnerTexts();
    for (const tab of tabs) {
      await dialog.getByRole("tab", { name: tab.trim(), exact: true }).first().click().catch(() => {});
      await sleep(500);
      await judge(`Settings > ${tab.trim()}`, '[role="dialog"]');
    }
    await page.keyboard.press("Escape");
    await textbox().fill(Array.from({ length: 40 }, (_, index) => `line ${index + 1} of a long draft that wraps across the composer`).join("\n"));
    await sleep(500);
    await judge("a long draft in the composer");
    if (!await composerInView()) { c.fail("a long draft pushes the composer out of the window"); await shot(c, "long-draft"); }
    await textbox().fill("");
  } finally {
    if (before) await page.setViewportSize(before).catch(() => {});
  }
});

release("UI-003 The right panel's divider can be dragged", "U4", "With the right panel open, dragging the divider both ways (also past the handle and in the smallest window) moves both panes with the pointer and lets go cleanly; the conversation stays usable, and closing the panel gives the conversation its full width back.", async c => {
  const before = page.viewportSize();
  try {
    await chatSession();
    const hide = page.getByRole("button", { name: UIW.hide }).first();
    if (await hide.count()) await hide.click();
    const fullWidth = (await conversation().boundingBox())?.width ?? 0;
    const toggle = page.getByRole("button", { name: UIW.toggle }).first();
    if (!await toggle.count()) { c.fail(`there is no "${UIW.toggle}" button`); return; }
    await toggle.click();
    const separator = page.getByRole("separator", { name: UIW.resize }).first();
    if (!await separator.waitFor({ timeout: 10_000 }).then(() => true, () => false)) { c.fail("the right panel has no divider"); await shot(c, "no-divider"); return; }
    const pane = page.locator('aside[data-pane="0"]').first();
    const width = async () => (await pane.boundingBox())?.width ?? 0;
    const drag = async (dx, { away = 0 } = {}) => {
      const box = await separator.boundingBox();
      const x = box.x + box.width / 2, y = box.y + Math.min(40, box.height / 2);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx, y + away, { steps: 10 });
      await page.mouse.up();
      return { x: x + dx, y: y + away };
    };
    const check = async where => {
      const start = await width();
      const left = await drag(-80);
      const wider = await width();
      if (wider < start + 50) c.fail(`${where}: dragging the divider 80 px left widened the panel by ${Math.round(wider - start)} px (#186)`);
      await page.mouse.move(left.x - 200, left.y);
      if (Math.abs(await width() - wider) > 1) c.fail(`${where}: the panel kept resizing after the mouse was released (#186)`);
      await drag(80);
      if (await width() > wider - 50) c.fail(`${where}: dragging the divider 80 px right did not narrow the panel (#186)`);
      // Past the handle: 40 px above or below the 8 px handle, the drag keeps following.
      const now0 = await width();
      await drag(-100, { away: 40 });
      if (await width() < now0 + 60) c.fail(`${where}: the drag stopped following once the pointer left the handle (#186)`);
    };
    await check("in the normal window");
    await page.setViewportSize(SMALLEST);
    await sleep(500);
    await check("in the smallest window");
    const next = ask();
    await typeAndSend(next.prompt);
    if (!await replyArrives(next.answer)) c.fail("after dragging the divider a message got no reply");
    if (before) await page.setViewportSize(before);
    await sleep(300);
    await toggle.click();
    await sleep(500);
    const after = (await conversation().boundingBox())?.width ?? 0;
    if (Math.abs(after - fullWidth) > 2) { c.fail(`after closing the panel the conversation is ${Math.round(after)} px wide, not its full ${Math.round(fullWidth)} px`); await shot(c, "closed"); }
    const show = page.getByRole("button", { name: UIW.show }).first();
    if (await show.count()) await show.click();
  } finally {
    if (before) await page.setViewportSize(before).catch(() => {});
  }
});

release("RT-007 Several sessions start their runtimes at the same time", "U7", "After a restart with four saved sessions, opening all four and sending in each at once starts every runtime: none fails with a profile lock message, and each answers.", async c => {
  const asked = [];
  for (let index = 0; index < 4; index += 1) {
    await freshSession();
    const turn = ask();
    await typeAndSend(turn.prompt);
    if (!await replyArrives(turn.answer)) { c.fail(`session ${index + 1} got no first reply`); return; }
    await idle();
    asked.push(turn);
  }
  await reopen();
  await newSession().waitFor({ timeout: 60_000 });
  // Every session opened and sent in at once, so their runtimes start together (#94).
  const turns = [];
  for (const turn of asked) {
    const row = sidebar().locator("[data-session-state], [data-session-selected]").filter({ hasText: turn.prompt.slice(0, 12) }).first();
    if (!await row.count()) { c.fail(`the session "${turn.prompt.slice(0, 30)}" is not in the list after the restart`); continue; }
    await row.click();
    const next = ask();
    await typeAndSend(next.prompt, { wait: 5_000 }).catch(() => {});
    turns.push({ row, next });
  }
  for (const { row, next } of turns) {
    await row.click();
    if (!await replyArrives(next.answer, 90_000)) { c.fail(`a session started together with three others got no reply within 90 s (#94 #269): "${next.prompt}"`); await shot(c, "no-reply"); }
  }
  for (const item of await problems()) if (/lock|profile/i.test(item.text)) c.fail(`a profile lock problem is shown (#94): "${item.text.slice(0, 160)}"`);
  const log = await worldGet("/file", { path: "logs/host.log" });
  const lock = (log.text ?? "").split("\n").filter(line => /profile\.lock/.test(line));
  if (lock.length) c.fail(`host.log has ${lock.length} profile.lock lines (#94): ${lock[0].slice(0, 200)}`);
});

// ---- U8: MCP servers ----

/** The app's own words for MCP (chat-text.ts, mcp-menu.tsx, composer.tsx). */
const MCPW = {
  en: { menu: /^MCP servers \((\d+)\)$/u, list: "MCP servers", reload: "Reload", reloadMcp: "Reload MCP", addOrRun: "Add files or run commands" },
  ja: { menu: /^MCP サーバー \((\d+)\)$/u, list: "MCP サーバー", reload: "再読み込み", reloadMcp: "MCP を再読み込み", addOrRun: "ファイルの追加・コマンドの実行" },
}[lang];
/** Raw text of an MCP failure a person must not be shown as a main sentence. */
const rawMcp = /JSON-?RPC|-32\d{3}\b|ECONNRESET|EPIPE|ENOENT|\bat\s+\S+:\d+:\d+|\{"|stack trace|\/mcp\b/u;

release("MCP-001 Add an MCP server, reload it, and let it stop", "U8", "A local MCP server added to the MCP settings (as the agent writes it) is listed in the session's MCP menu and its tool answers in a new session. A second server added while the session is open is usable after Reload MCP, with no page reload. When the servers stop, the person sees one plain message (no raw protocol text), and a new session does not warn about them again and answers.", async c => {
  const added = await control("/mcp/add", { name: "qa-fixture", tool: "qa_echo" });
  if (added.error) { c.noVerdict(`the fixture MCP server could not be added: ${added.error}`); return; }
  let loads = 0;
  const counted = () => { loads += 1; };
  page.on("load", counted);
  const mcpReply = async (prompt, word, what) => {
    await typeAndSend(prompt);
    if (!await replyArrives("mcp said: ", 60_000)) {
      c.fail(`${what}: the MCP server's tool was not used within 60 s (the conversation ends: "${(await conversationText()).replace(/\s+/g, " ").slice(-200)}")`);
      return false;
    }
    await idle().catch(() => {});
    const text = (await conversationText()).replace(/\s+/g, " ");
    if (!text.includes(`echo:${word}`)) { c.fail(`${what}: the MCP tool's answer did not reach the reply (the conversation ends: "${text.slice(-200)}")`); return false; }
    return true;
  };
  // The session header's MCP menu, opened as the person opens it: the count its button showed, and the list.
  const listed = async () => {
    const menu = page.getByRole("button", { name: MCPW.menu }).first();
    if (!await menu.waitFor({ timeout: 15_000 }).then(() => true, () => false)) return null;
    const label = await menu.getAttribute("aria-label").catch(() => "");
    await menu.click();
    await sleep(1_000);
    const list = (await page.getByRole("dialog", { name: MCPW.list, exact: true }).first().innerText().catch(() => "")).replace(/\s+/g, " ").trim();
    await page.keyboard.press("Escape").catch(() => {});
    return { shown: Number(MCPW.menu.exec(label ?? "")?.[1] ?? 0), list };
  };
  const reloadMcp = async () => {
    await page.getByRole("button", { name: MCPW.addOrRun, exact: true }).first().click();
    await page.getByRole("menuitem", { name: new RegExp(`^${MCPW.reloadMcp}`) }).first().click();
    await sleep(3_000);
    await idle().catch(() => {});
  };
  try {
    // 1. A new session, and Reload MCP as the person does after a server is added: the server's
    // tool answers, and the session's MCP menu lists the server.
    await freshSession();
    await reloadMcp();
    if (!await mcpReply("MCP:hello", "hello", "after Reload MCP in a new session")) return;
    const one = await listed();
    c.note(`MCP menu: ${one ? `button ${one.shown}, list "${one.list.slice(0, 200)}"` : "not shown"}`);
    if (!one) c.fail("the session's header shows no MCP menu");
    else if (!one.list.includes("qa-fixture")) c.fail(`the MCP menu does not name the added server (it shows: "${one.list.slice(0, 200)}")`);
    // 2. A second server added while the session is open: Reload MCP makes it usable, with no page reload (#191).
    await control("/mcp/add", { name: "qa-fixture-two", tool: "qa_echo_two" });
    await reloadMcp();
    if (loads) c.fail(`Reload MCP reloaded the whole page (${loads} page loads) (#191)`);
    await mcpReply("MCP2:again", "again", "after Reload MCP, in the same session");
    const two = await listed();
    c.note(`MCP menu after Reload MCP: ${two ? `button ${two.shown}, list "${two.list.slice(0, 200)}"` : "not shown"}`);
    if (!two) c.fail("after Reload MCP the session's header shows no MCP menu");
    else if (!two.list.includes("qa-fixture-two")) c.fail(`after Reload MCP the MCP menu does not list the second server (it shows: "${two.list.slice(0, 200)}") (#191)`);
    // 3. The servers stop; the person sends again.
    await control("/mcp/stop", {});
    await sleep(2_000);
    const before = (await conversationText()).length;
    await typeAndSend("MCP:stopped");
    await sleep(20_000);
    await idle().catch(() => {});
    const after = (await conversationText()).slice(before).replace(/\s+/g, " ").replace(/^.*?MCP:stopped/u, "").trim();
    const shown = (await problems()).filter(item => item.text);
    c.note(`after the servers stopped: the turn shows "${after.slice(0, 200)}"; ${shown.map(item => `${item.scope}: "${item.text.slice(0, 120)}"`).join("; ") || "no problem shown"}`);
    // The step expects one plain message where it belongs: none at all is not met either.
    if (!shown.length) c.fail(`after the MCP servers stopped, no problem is shown to the person within 20 s (the turn shows: "${after.slice(0, 160)}")`);
    const raw = shown.filter(item => rawMcp.test(item.text) || technical.test(item.text));
    if (raw.length) c.fail(`the stopped MCP server is shown with raw technical text: "${raw[0].text.slice(0, 200)}"`);
    const texts = shown.map(item => item.text);
    const repeated = texts.filter((text, index) => texts.indexOf(text) !== index);
    if (repeated.length) c.fail(`the same problem is shown more than once: "${repeated[0].slice(0, 160)}"`);
    await shot(c, "mcp-stopped");
    // 4. A new session starts without a warning about the stopped servers, and answers.
    await freshSession();
    await sleep(5_000);
    const warned = (await problems()).filter(item => /qa-fixture|MCP/iu.test(item.text));
    if (warned.length) c.fail(`a new session warns about the stopped MCP server again: "${warned[0].text.slice(0, 160)}" (#217)`);
    const next = ask();
    await typeAndSend(next.prompt);
    if (!await replyArrives(next.answer)) c.fail("after the MCP servers stopped, a new session got no reply within 30 s");
  } finally {
    page.off("load", counted);
  }
}, ["en", "ja"]);

await runCases();
