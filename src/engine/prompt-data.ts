// Outside text placed in a model request as data inside tags.

/** JSON with < and > escaped, so quoted text can never close or open a tag. */
export function asData(value: unknown): string {
  return JSON.stringify(value, null, 2).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
}
