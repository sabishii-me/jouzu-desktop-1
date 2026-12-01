import type { AppView, ConfigKind, ConfigResult } from "./app-view";
import { configFailureText, messages } from "./i18n";

type Messages = typeof messages.en;

/**
 * The one line under a settings card's title that says where that card stands
 * (ui-layer §6). The result of an action is part of the state it changed, worded
 * against that state, and shown in the card's own line: never an alert laid
 * over the card, never anything to dismiss. A result that no longer describes
 * the state (an old sign-in failure after the person signed in, a refresh of an
 * account they left) is simply not part of the line.
 */
export interface CardStatus {
  tone: "hint" | "busy" | "ok" | "error";
  text: string;
  /** When the result it reports happened, already worded for the interface; shown beside the text, never cut. */
  at?: string;
  /** The original text (never translated), behind Details. */
  details?: string;
}

/** Hours and minutes in the interface's language; the date as well when it was not today. */
export function statusTime(at: string, locale: string, now = new Date()): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return "";
  const time = date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
  return date.toDateString() === now.toDateString() ? time : `${date.toLocaleDateString(locale, { month: "short", day: "numeric" })} ${time}`;
}

const fill = (template: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((text, [key, value]) => text.replaceAll(`{${key}}`, String(value)), template);

/** The newest result among these kinds, cancelled ones left out: a cancel is the person's own choice, not an outcome. */
function newest(view: AppView, kinds: readonly ConfigKind[], provider?: string): ConfigResult | null {
  let found: ConfigResult | null = null;
  for (const kind of kinds) {
    const result = view.config.lastResult[kind];
    if (!result || result.code === "config-cancelled") continue;
    if (provider !== undefined && result.provider && result.provider !== provider) continue;
    if (!found || result.finishedAt > found.finishedAt) found = result;
  }
  return found;
}

function pending(view: AppView, kinds: readonly ConfigKind[]): boolean {
  const { running, queued } = view.config;
  return (!!running && kinds.includes(running.kind)) || queued.some(item => kinds.includes(item.kind));
}

interface CatalogSource { sourceId?: string; label?: string; status?: string; code?: string; message?: string }
interface CatalogReport { status?: string; sources?: CatalogSource[]; held?: unknown }

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
function catalogOf(result: ConfigResult | null): CatalogReport | null {
  const catalog = result?.params?.catalog;
  return record(catalog) ? catalog as CatalogReport : null;
}

/** Runtime codes (jouzu `catalog-failure`) that mean the catalog could not be reached. */
const NETWORK = new Set(["dns_error", "connection_refused", "connection_reset", "network_unreachable", "timeout", "network_error", "tls_certificate_error", "proxy_auth_required", "redirect_blocked", "network_permission"]);
const AUTH = new Set(["auth_rejected", "access_denied", "auth_required"]);

/** Why a refresh applied nothing, in a few words, from the first source that failed. */
function refreshReason(t: Messages, catalog: CatalogReport | null): string {
  const failed = catalog?.sources?.find(source => source.status === "error" || source.status === "rejected");
  if (failed?.code && NETWORK.has(failed.code)) return t.reasonNetwork;
  if (failed?.code && AUTH.has(failed.code)) return t.reasonAuth;
  return t.reasonOther;
}

/** Each failed source's own words, for Details. */
function refreshDetails(result: ConfigResult, catalog: CatalogReport | null): string | undefined {
  const lines = (catalog?.sources ?? [])
    .filter(source => source.status === "error" || source.status === "rejected")
    .map(source => [source.label || source.sourceId, source.code, source.message].filter(Boolean).join(": "));
  const all = [result.text, ...lines].filter((line): line is string => !!line);
  return all.length ? all.join("\n") : undefined;
}

/**
 * The Shisa.AI card's line. Signed out, it is the sign-in hint, or the last
 * sign-in that did not complete, with its time, until the next attempt. Signed
 * in, it is the account's models: how many and when they were updated, that
 * they are updating, or why the last update applied nothing. A refresh belongs
 * to the sign-in it ran under: one from before the latest sign-in, or any while
 * signed out, is not shown (#274).
 */
export function shisaStatus(view: AppView | null, t: Messages, locale: string, now = new Date()): CardStatus | null {
  const account = view?.settings?.account;
  if (!view || !account) return null;
  const time = (result: ConfigResult) => statusTime(result.finishedAt, locale, now);
  if (pending(view, ["shisa-logout"])) return null;
  if (!account.signedIn) {
    const attempt = newest(view, ["shisa-login", "shisa-logout"]);
    if (attempt && !attempt.ok && attempt.code !== "config-cancelled" && view.config.lastResult["shisa-login"] === attempt) {
      return { tone: "error", text: t.statusSignInIncomplete, at: time(attempt), details: attempt.text ?? undefined };
    }
    return null;
  }
  const signOut = view.config.lastResult["shisa-logout"];
  const signIn = view.config.lastResult["shisa-login"];
  const signedInAt = signIn?.ok ? signIn.finishedAt : "";
  if (signOut && !signOut.ok && signOut.code !== "config-cancelled" && signOut.finishedAt > signedInAt) {
    return { tone: "error", text: configFailureText(t, "shisa-logout", signOut.code), at: time(signOut), details: signOut.text ?? undefined };
  }
  if (pending(view, ["refresh-catalogs"])) return { tone: "busy", text: t.statusModelsUpdating };
  // The latest catalog report under this sign-in: the sign-in's own refresh, or a later one.
  const refresh = view.config.lastResult["refresh-catalogs"];
  const candidates = [signIn?.ok && catalogOf(signIn) ? signIn : null, refresh && refresh.code !== "config-cancelled" && refresh.finishedAt >= signedInAt ? refresh : null]
    .filter((result): result is ConfigResult => !!result)
    .sort((a, b) => b.finishedAt.localeCompare(a.finishedAt));
  const report = candidates[0] ?? null;
  const catalog = catalogOf(report);
  if (report && (!report.ok || catalog?.status === "failed" || catalog?.status === "partial")) {
    // Without a report from the sources (the operation timed out, say), the operation's own words.
    const text = catalog ? fill(t.statusModelsNotUpdated, { reason: refreshReason(t, catalog) }) : configFailureText(t, "refresh-catalogs", report.code);
    return { tone: "error", text, at: time(report), details: refreshDetails(report, catalog) };
  }
  if (catalog?.status === "quarantined") return { tone: "hint", text: t.statusModelsHeld };
  const providers = new Set(account.providers ?? ["shisa"]);
  if (!view.models || view.models.state !== "ready") return { tone: "busy", text: t.statusModelsUpdating };
  const count = view.models.list.filter(model => providers.has(model.provider)).length;
  if (!report) return { tone: "ok", text: fill(count === 1 ? t.statusModelCountOne : t.statusModelsCount, { n: count }) };
  return { tone: "ok", text: fill(count === 1 ? t.statusModelOne : t.statusModels, { n: count, time: time(report) }) };
}

/**
 * Any other card's line: the newest result of its own kinds, when it failed,
 * with its time. A later success of the same kinds replaces it.
 */
export function operationStatus(view: AppView | null, t: Messages, locale: string, kinds: readonly ConfigKind[], provider?: string, refused: Partial<Record<ConfigKind, ConfigResult>> = {}, now = new Date()): CardStatus | null {
  const results = kinds.flatMap(kind => [view?.config.lastResult[kind], refused[kind]]
    .filter((result): result is ConfigResult => !!result && result.code !== "config-cancelled" && (provider === undefined || !result.provider || result.provider === provider))
    .map(result => ({ kind, result })))
    .sort((a, b) => b.result.finishedAt.localeCompare(a.result.finishedAt));
  const latest = results[0];
  if (!latest || latest.result.ok) return null;
  const { kind, result } = latest;
  return { tone: "error", text: configFailureText(t, kind, result.code), at: statusTime(result.finishedAt, locale, now), details: result.text ?? undefined };
}
