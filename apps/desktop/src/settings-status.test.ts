import { describe, expect, it } from "vitest";
import type { AppView, ConfigResult } from "./app-view";
import { messages } from "./i18n";
import { operationStatus, shisaStatus, statusTime } from "./settings-status";

const t = messages.en;
const now = new Date("2026-12-01T09:30:00Z");
const at = (minutes: number) => new Date(now.getTime() + minutes * 60_000).toISOString();
const result = (operationId: string, ok: boolean, finishedAt: string, params: Record<string, unknown> = {}, text: string | null = null): ConfigResult =>
  ({ operationId, ok, code: ok ? null : "config-failed", params, text, provider: null, finishedAt }) as ConfigResult;
const view = (signedIn: boolean, lastResult: AppView["config"]["lastResult"], more: Partial<AppView> = {}): AppView => ({
  revision: 1,
  config: { running: null, queued: [], lastResult },
  settings: { schemaVersion: 1, profile: "core", account: { signedIn, providers: ["shisa"] }, credentials: [], customProviders: [], providers: [] } as unknown as AppView["settings"],
  models: { generation: 1, state: "ready", list: [{ provider: "shisa", id: "a", name: "A" }, { provider: "shisa", id: "b", name: "B" }, { provider: "other", id: "c", name: "C" }], startModel: null },
  ...more,
});
const failed = { status: "failed", sources: [{ sourceId: "shisa", status: "error", code: "auth_rejected", message: "401" }] };

describe("the Shisa.AI card's line", () => {
  it("signed out: nothing beyond the hint, or the last sign-in that did not complete with its time", () => {
    expect(shisaStatus(view(false, {}), t, "en", now)).toBeNull();
    const line = shisaStatus(view(false, { "shisa-login": result("a", false, at(-45), {}, "timed out") }), t, "en", now);
    expect(line).toMatchObject({ tone: "error", text: t.statusSignInIncomplete, details: "timed out" });
    expect(line?.at).toBe(statusTime(at(-45), "en", now));
  });

  it("a cancelled sign-in is the person's own choice, not a failure", () => {
    const cancelled = { ...result("a", false, at(-1)), code: "config-cancelled" } as ConfigResult;
    expect(shisaStatus(view(false, { "shisa-login": cancelled }), t, "en", now)).toBeNull();
  });

  it("a successful sign-out after a failed sign-in leaves only the signed-out state", () => {
    expect(shisaStatus(view(false, { "shisa-login": result("a", false, at(-10)), "shisa-logout": result("b", true, at(-1)) }), t, "en", now)).toBeNull();
  });

  it("signed out, a refresh that failed while signed in is not shown (#274)", () => {
    expect(shisaStatus(view(false, { "refresh-catalogs": result("r", false, at(-2), { catalog: failed }) }), t, "en", now)).toBeNull();
  });

  it("signed in: the account's models and when they were updated (#46)", () => {
    const line = shisaStatus(view(true, { "shisa-login": result("a", true, at(-5), { catalog: { status: "complete", sources: [] } }) }), t, "en", now);
    expect(line).toMatchObject({ tone: "ok" });
    expect(line?.text).toBe(t.statusModels.replace("{n}", "2").replace("{time}", statusTime(at(-5), "en", now)));
  });

  it("signed in: why a refresh applied nothing, from the runtime's code (#46)", () => {
    const line = shisaStatus(view(true, { "refresh-catalogs": result("r", false, at(-1), { catalog: failed }, "Models could not be refreshed.") }), t, "en", now);
    expect(line).toMatchObject({ tone: "error", text: t.statusModelsNotUpdated.replace("{reason}", t.reasonAuth) });
    expect(line?.details).toContain("auth_rejected: 401");
  });

  it("a refresh from before the latest sign-in belongs to the earlier sign-in", () => {
    const line = shisaStatus(view(true, {
      "refresh-catalogs": result("r", false, at(-20), { catalog: failed }),
      "shisa-login": result("a", true, at(-5), { catalog: { status: "complete", sources: [] } }),
    }), t, "en", now);
    expect(line?.tone).toBe("ok");
  });

  it("a held revision waits for the person", () => {
    const line = shisaStatus(view(true, { "refresh-catalogs": result("r", true, at(-1), { catalog: { status: "quarantined", sources: [], held: { revision: "r2" } } }) }), t, "en", now);
    expect(line).toMatchObject({ tone: "hint", text: t.statusModelsHeld });
  });

  it("while models are being read again the line says so", () => {
    const line = shisaStatus(view(true, {}, { models: { generation: null, state: "updating", list: [], startModel: null } }), t, "en", now);
    expect(line).toMatchObject({ tone: "busy", text: t.statusModelsUpdating });
  });
});

describe("other cards' lines", () => {
  it("show their own newest failure with its time, until a later success", () => {
    const key = { ...result("k", false, at(-3), {}, "EPERM"), provider: "openai" } as ConfigResult;
    expect(operationStatus(view(false, { "provider-key": key }), t, "en", ["provider-key", "provider-remove"], "openai", {}, now)).toMatchObject({ tone: "error", text: t.failProviderKey, details: "EPERM" });
    expect(operationStatus(view(false, { "provider-key": key }), t, "en", ["provider-key"], "fixture", {}, now)).toBeNull();
    const removed = { ...result("r", true, at(-1)), provider: "openai" } as ConfigResult;
    expect(operationStatus(view(false, { "provider-key": key, "provider-remove": removed }), t, "en", ["provider-key", "provider-remove"], "openai", {}, now)).toBeNull();
  });
});
