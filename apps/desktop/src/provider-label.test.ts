import { describe, expect, it } from "vitest";
import { providerLabel } from "./provider-label";

describe("providerLabel", () => {
  it("names a runtime provider as the runtime does", () => {
    expect(providerLabel("openai", { openai: "OpenAI", "openai-codex": "OpenAI Codex (legacy)" })).toBe("OpenAI");
    expect(providerLabel("openai-codex", { "openai-codex": "OpenAI Codex (legacy)" })).toBe("OpenAI Codex (legacy)");
  });
  it("falls back to the id when the runtime has not named the provider", () => {
    expect(providerLabel("openai")).toBe("openai");
  });
  it("keeps the readable id of a catalog provider", () => {
    expect(providerLabel("catalog:shisa:gpt-oss", { "catalog:shisa:gpt-oss": "ignored" })).toBe("Gpt Oss");
    expect(providerLabel(undefined)).toBe("—");
  });
});
