import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";

// #271: the runtime compacts the context in milliseconds, so its status is
// never seen. The transcript keeps a line where each compaction took place.
// Here a saved conversation is opened; the live event and the host's history
// rows are covered by session-store and chat-projection tests. Runs against
// the built UI (`vite build`) with the host's HTTP API stubbed.

const workspace = "C:/Projects/demo";
const saved = [{
  sessionId: null, sessionPath: "C:/s/compacted.jsonl", workspacePath: workspace, title: "Compacted session",
  status: "stopped", updatedAt: new Date().toISOString(), running: false, pinned: false, archived: false,
}];
// A saved file, as the host reads it: runtime messages, oldest first.
const savedMessages = [
  { role: "user", content: [{ type: "text", text: "first question" }], timestamp: 1 },
  { role: "assistant", content: [{ type: "text", text: "first answer" }], stopReason: "stop", timestamp: 2 },
  { role: "compactionSummary", id: "c1", timestamp: "2026-01-01T00:02:00Z" },
  { role: "user", content: [{ type: "text", text: "second question" }], timestamp: 3 },
  { role: "assistant", content: [{ type: "text", text: "second answer" }], stopReason: "stop", timestamp: 4 },
];

async function setup(page: Page, language: string) {
  await page.setViewportSize({ width: 1100, height: 700 });
  await page.addInitScript(language => {
    localStorage.setItem("jouzu.ui.language", language);
    (window as any).__JOUZU_HOST__ = { baseUrl: "http://jouzu-ui.test", token: "t" };
  }, language);
  await page.route("http://jouzu-ui.test/v1/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (path === "/v1/capabilities") return json({ host: true, native: false, features: [], scopes: ["*"] });
    if (path === "/v1/status") return json({ hostVersion: "x", runtimeHome: "C:/h", node: true, app: true, bash: true, git: true, terminal: false });
    if (path === "/v1/workspaces") return json({ workspaces: [{ id: "w0", path: workspace, environment: { kind: "windows" } }] });
    if (path === "/v1/sessions" && request.method() === "GET") return json({ sessions: [] });
    if (path === "/v1/sessions/persisted") return json({ sessions: saved });
    if (path === "/v1/sessions/history") return json({ messages: savedMessages, nextBefore: null, turn: 0 });
    if (path === "/v1/runtime/warm") return json({ state: "ready", workspace });
    if (path === "/v1/events") return route.fulfill({ status: 200, contentType: "text/event-stream", body: ": hi\n\n" });
    if (path === "/v1/models") return json({ models: [{ provider: "f", id: "d", name: "Fixture model" }] });
    if (path === "/v1/artifacts/counts") return json({ counts: {} });
    return json({});
  });
  const dist = resolve("dist");
  await page.route(url => !new URL(url).pathname.startsWith("/v1/"), async route => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname);
    const file = resolve(dist, path === "/" ? "index.html" : `.${path}`);
    if (!file.startsWith(dist + sep)) return route.abort();
    const type = ({ ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" } as Record<string, string>)[extname(file)] ?? "application/octet-stream";
    try { await route.fulfill({ body: await readFile(file), contentType: type }); } catch { await route.fulfill({ status: 404, body: "" }); }
  });
  await page.goto("http://jouzu-ui.test/");
  await page.locator("button", { hasText: "Compacted session" }).click();
}

/** The transcript top to bottom: each message by its first words, each compaction as "compacted". */
async function transcript(page: Page) {
  return page.locator("article[aria-label='user message'], article[aria-label='assistant message'], [data-compaction]").evaluateAll(nodes =>
    nodes.flatMap(node => node.hasAttribute("data-compaction") ? ["compacted"] : [node.textContent?.includes("second") ? `${node.getAttribute("aria-label")} 2` : `${node.getAttribute("aria-label")} 1`]),
  );
}

for (const [language, words] of [["en", "Earlier conversation compacted."], ["ja", "以前の会話を圧縮しました。"]] as const) {
  test(`a saved conversation shows a line where its context was compacted (${language})`, async ({ page }) => {
    await setup(page, language);
    const marks = page.getByRole("note").filter({ hasText: words });
    await expect(marks).toHaveCount(1);
    await expect.poll(() => transcript(page)).toEqual(["user message 1", "assistant message 1", "compacted", "user message 2", "assistant message 2"]);
  });
}
