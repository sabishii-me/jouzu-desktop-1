import { expect, test } from "@playwright/test";
import { UI_BASE, emptyControlState, stubHost } from "./host-control";

// #287: the card for a pending prompt (the tool review card among them) takes the
// conversation column's width, not the window's. With the workspaces sidebar open
// at 800 px it must stay inside the column, with Deny fully on screen.
const WORKSPACE = "C:/Projects/Example";
const SESSION_ID = "prompt-width";

const handleWith = (approval: Record<string, unknown>) => ({
  sessionId: SESSION_ID,
  workspacePath: WORKSPACE,
  sessionPath: "C:/sessions/prompt-width.jsonl",
  title: "Prompt width",
  status: "waiting_approval",
  running: true,
  pinned: false,
  archived: false,
  cursor: 0,
  model: { provider: "fixture", id: "model", name: "Fixture model", state: "ready" },
  pendingApprovals: [approval],
});


// The generic prompt card, and the tool review card the issue shows: the image
// tool asks with a "Review tool call" title and a JSON body (ToolReviewDialog).
const cases = [
  {
    name: "a generic prompt card",
    dialog: "Run a command?",
    approval: { approvalId: "a-1", tool: "bash", args: { title: "Run a command?", message: "npm run build -- --some-long-flag-to-take-room" }, options: ["Approve", "Deny"] },
  },
  {
    name: "the tool review card",
    dialog: "Review tool call",
    approval: {
      approvalId: "a-2",
      tool: "generate_image",
      args: {
        title: `Review tool call\n${JSON.stringify({ tool: "generate_image", images: 1, prompt: "A watercolor of a lighthouse on a rocky coast at dawn, with long soft shadows", provider: "Shisa.AI", model: "gemini-3.1-flash-image", size: "1K" })}`,
        message: "",
      },
      options: ["Approve", "Deny"],
    },
  },
];

for (const { name, dialog, approval } of cases) test(`${name} stays inside the conversation column with the sidebar open (#287)`, async ({ page }) => {
  const handle = handleWith(approval);
  await page.setViewportSize({ width: 800, height: 600 });
  await page.addInitScript(() => {
    localStorage.setItem("jouzu.ui.language", "en");
    if (!crypto.randomUUID) {
      Object.defineProperty(crypto, "randomUUID", { value: () => `test-${Math.random().toString(16).slice(2)}` });
    }
  });
  await stubHost(page, {
    control: () => ({ ...emptyControlState, modelReady: true }),
    workspaces: [{ id: WORKSPACE, path: WORKSPACE, environment: { kind: "windows" } }],
  });
  await page.route("**/v1/sessions", async route => {
    if (route.request().method() === "POST") {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(handle) });
      return;
    }
    await route.fallback();
  });
  await page.route("**/v1/sessions/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (path === `/v1/sessions/${SESSION_ID}/messages`) {
      if (request.method() === "POST") return json({ messageId: "m-1", receipt: "queued" });
      return json({ messages: [], nextBefore: null });
    }
    if (path === `/v1/sessions/${SESSION_ID}/events`) return route.fulfill({ status: 200, contentType: "text/event-stream", body: "" });
    if (path === `/v1/sessions/${SESSION_ID}/snapshot`) return json(handle);
    if (path === `/v1/sessions/${SESSION_ID}/stats`) return json({ stats: {} });
    if (path === `/v1/sessions/${SESSION_ID}/view`) return json({});
    if (path === "/v1/sessions/timing") return json({ timing: { modelMs: 0, toolMs: 0, turns: 0, steps: 0, outputTokens: 0 } });
    if (path === "/v1/sessions/flow") return json({ reports: [] });
    await route.fallback();
  });
  await page.goto(UI_BASE);
  const composer = page.getByLabel("Message Jouzu");
  await expect(composer).toBeVisible({ timeout: 15_000 });
  await composer.fill("start");
  await composer.press("Enter");
  // The sidebar stays open: that is what narrows the column.
  await expect(page.getByRole("button", { name: "Hide workspaces" })).toBeVisible();
  const deny = page.getByRole("button", { name: "Deny", exact: true });
  await expect(deny).toBeVisible();
  const card = page.getByRole("dialog", { name: dialog });
  const column = await composer.locator("xpath=ancestor::div[contains(@class,'relative')][1]").boundingBox();
  const cardBox = await card.boundingBox();
  const denyBox = await deny.boundingBox();
  expect(column && cardBox && denyBox).toBeTruthy();
  expect(cardBox!.x).toBeGreaterThanOrEqual(column!.x - 0.5);
  expect(cardBox!.x + cardBox!.width).toBeLessThanOrEqual(column!.x + column!.width + 0.5);
  expect(denyBox!.x + denyBox!.width).toBeLessThanOrEqual(Math.min(800, column!.x + column!.width) + 0.5);
});
