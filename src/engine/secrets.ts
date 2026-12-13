// The owner's private secrets file, kept outside the project and the data
// folder: one NAME='value' line per key. Values are only ever handed to the
// adapter that needs them; the page sees names and presence only.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const DEFAULT_SECRETS_FILE = join(homedir(), "Library", "Application Support", "Source Feed", "config", "secrets.env");

/** Read the secrets file. A missing file means no keys. */
export function readSecrets(file: string): Map<string, string> {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return new Map();
  }
  const secrets = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m) continue;
    let value = m[2]!;
    if (/^'.*'$/.test(value) || /^".*"$/.test(value)) value = value.slice(1, -1);
    if (value) secrets.set(m[1]!, value);
  }
  return secrets;
}

/**
 * The names of the keys that have a value, for the page. Reads names only:
 * no value is captured or kept.
 */
export function secretNames(file: string): Set<string> {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return new Set();
  }
  const names = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=\s*(?!''\s*$|""\s*$)\S/.exec(line);
    if (m) names.add(m[1]!);
  }
  return names;
}
