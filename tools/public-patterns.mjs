// What must never be published from this repository or by the QA bot: keys and tokens,
// personal folders, e-mail addresses, and the private words (machine and user names) given in
// QA_PRIVATE_WORDS. Used by tools/scan-public.mjs for files and by harness/run/file-issues.mjs
// for the log lines it puts on an issue.

export const PUBLIC_PATTERNS = [
  ["api key or token", /\b(sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[abp]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})\b/u],
  ["token in a URL", /[?&](token|key|secret|password)=[A-Za-z0-9._~-]{8,}/iu],
  ["bearer credential", /\bBearer\s+[A-Za-z0-9._~+/-]{16,}/u],
  ["private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/u],
  ["personal Windows folder", /[A-Za-z]:\\+Users\\+(?!Public\b|Default\b|runneradmin\b|test\b|<)[^\\\s"']+/iu],
  ["personal home folder", /\/(home|Users)\/(?!runner\b|user\b|test\b|<)[a-z][\w.-]+/u],
  ["email address", /\b[A-Za-z0-9._%+-]+@(?!example\.(com|org)\b|users\.noreply\.github\.com\b)[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/u],
];

/** The private words of QA_PRIVATE_WORDS (comma separated) as patterns; the list itself is never published. */
export function privateWordPatterns(env = process.env) {
  return (env.QA_PRIVATE_WORDS ?? "").split(",").map(word => word.trim()).filter(Boolean)
    .map(word => ["private word", new RegExp(word.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"), "iu")]);
}

/** What a line must not publish: the name of the first pattern it matches, or null. */
export function unpublishable(line, patterns = [...PUBLIC_PATTERNS, ...privateWordPatterns()]) {
  for (const [what, pattern] of patterns) if (pattern.test(line)) return what;
  return null;
}

/** A log line as it may go on a public issue: each of `places` ([path, name]) written as its
 *  name, code fences broken, at most 300 characters; withheld when it still holds anything above. */
export function publishableLine(line, places = [], patterns = undefined) {
  let text = String(line);
  for (const [path, name] of places) {
    const source = path.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&").replace(/\\\\|\//gu, "[\\\\/]");
    text = text.replace(new RegExp(source, "giu"), name);
  }
  text = text.replace(/```/gu, "'''").slice(0, 300);
  const what = unpublishable(text, patterns);
  return what ? `[line withheld: ${what}]` : text;
}
