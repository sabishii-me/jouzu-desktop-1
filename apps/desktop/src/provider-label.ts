import { createContext, useContext } from "react";

/** Runtime provider names by id, as the configuration service lists them. */
export const ProviderNames = createContext<Readonly<Record<string, string>>>({});

/**
 * A readable provider name. A runtime provider is named by the runtime (the
 * name Settings > Model providers shows). Catalog providers are keyed as
 * `catalog:<source>:<encoded id>`; the id is what the user picked.
 */
export function providerLabel(provider?: string, names: Readonly<Record<string, string>> = {}): string {
  if (!provider) return "—";
  if (!provider.startsWith("catalog:")) return names[provider] ?? provider;
  const encoded = provider.split(":")[2] || provider.split(":")[1] || provider;
  let id = encoded;
  try { id = decodeURIComponent(encoded); } catch { /* keep the encoded id */ }
  return id.replaceAll("-", " ").replaceAll("_", " ").replace(/\b\w/gu, character => character.toUpperCase());
}

/** `providerLabel` with the names of the runtime providers in scope. */
export function useProviderLabel(): (provider?: string) => string {
  const names = useContext(ProviderNames);
  return provider => providerLabel(provider, names);
}
