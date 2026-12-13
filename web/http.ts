// The page's reads from its own server, with errors in words the owner can act on.
export class LoadFailure extends Error {}

/** GET a JSON route. Rejects with a LoadFailure whose message says what went wrong. */
export async function getJson<T>(url: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url);
  } catch {
    throw new LoadFailure("the page server did not answer");
  }
  if (!res.ok) throw new LoadFailure(`the page server answered with an error (HTTP ${res.status})`);
  return (await res.json()) as T;
}

/** POST JSON to a write route. Rejects with the reason in words. */
export async function postJson(url: string, body: unknown): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new LoadFailure("the page server did not answer");
  }
  if (!res.ok) throw new LoadFailure(`the page server refused it (HTTP ${res.status})`);
  return res;
}

export function reason(err: unknown): string {
  return err instanceof LoadFailure ? err.message : "something went wrong in the page";
}
