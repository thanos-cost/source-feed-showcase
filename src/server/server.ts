// The local page server. It binds to the loopback address only and refuses
// requests whose Host header is not a loopback name or a name the owner listed
// in config.json as allowedHosts (the Mac's Tailscale name, reached through
// `tailscale serve`), so other machines and other websites cannot read the feed.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join, normalize } from "node:path";
import type { Clock } from "../engine/clock.ts";
import { openDb } from "../engine/db.ts";
import { foundItemsView, isCalendarDate, paidView, projectsView, reactionView, savedView, searchesView, sourcesView, sourceView, todayView, updateProject } from "./api.ts";
import { isEditionSize, MAX_EDITION_SIZE, MIN_EDITION_SIZE } from "../../web/api-types.ts";
import { removeSaved, saveEntry } from "../engine/saved.ts";
import { followSource, InvalidSourceUrlError, unfollowSource } from "../engine/sources.ts";
import { createRefresher } from "./refresh.ts";
import { approveProfilePart, editProfile, profileView } from "./profiles-api.ts";
import { DEFAULT_SECRETS_FILE } from "../engine/secrets.ts";
import type { Fetcher } from "../engine/net/fetcher.ts";
import type { ModelClient } from "../engine/model/model-client.ts";
import { requestBriefing, type BriefingResult } from "../engine/briefings/briefings.ts";
import { discoverProjects } from "../engine/projects/discover.ts";
import { readConfig } from "../engine/config.ts";
import { deskItem, sendToDesk } from "../engine/send-to-tasks.ts";
import { monthOf } from "../engine/paid/ledger.ts";
import { openRunLog } from "../engine/run-log.ts";
import { formatUsd } from "../engine/paid/prices.ts";

export const LOOPBACK = "127.0.0.1";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const STATIC: Record<string, { file: string; type: string }> = {
  "/": { file: join(ROOT, "web/index.html"), type: "text/html; charset=utf-8" },
  "/saved": { file: join(ROOT, "web/index.html"), type: "text/html; charset=utf-8" },
  "/profiles": { file: join(ROOT, "web/index.html"), type: "text/html; charset=utf-8" },
  "/sources": { file: join(ROOT, "web/index.html"), type: "text/html; charset=utf-8" },
  "/styles.css": { file: join(ROOT, "web/styles.css"), type: "text/css; charset=utf-8" },
  "/app.js": { file: join(ROOT, "dist/web/app.js"), type: "text/javascript; charset=utf-8" },
  // Home screen install on the iPhone (#79).
  "/manifest.webmanifest": { file: join(ROOT, "web/manifest.webmanifest"), type: "application/manifest+json; charset=utf-8" },
  "/icons/apple-touch-icon.png": { file: join(ROOT, "web/icons/apple-touch-icon.png"), type: "image/png" },
  "/icons/icon-192.png": { file: join(ROOT, "web/icons/icon-192.png"), type: "image/png" },
  "/icons/icon-512.png": { file: join(ROOT, "web/icons/icon-512.png"), type: "image/png" },
};
const FONTS_DIR = join(ROOT, "design/assets/fonts");

export type ServerDeps = {
  dataDir: string;
  clock: Clock;
  port: number;
  /** Runs the run command. When given, opening the page refreshes stale data. */
  refresh?: () => Promise<unknown>;
  /** Read only to report whether each key is present. */
  secretsFile?: string;
  /** Reads an item and its discussion before a briefing. Without one, briefings fail with a plain message. */
  fetcher?: Fetcher;
  /** Writes briefings; absent when there is no key. */
  model?: ModelClient;
};

const noFetcher: Fetcher = {
  async fetchText() {
    throw new Error("No network for this server");
  },
};

export async function startServer({ dataDir, clock, port, refresh, secretsFile = DEFAULT_SECRETS_FILE, fetcher = noFetcher, model }: ServerDeps): Promise<Server> {
  const db = openDb(dataDir);
  const refresher = createRefresher(db, clock, refresh);
  // Read once: changing allowedHosts takes a server restart.
  const { allowedHosts } = readConfig(dataDir);
  // One briefing request per entry at a time: a second click waits for the first.
  const briefingsInFlight = new Map<string, Promise<BriefingResult>>();
  const server = createServer((req, res) => {
    handle(req, res).catch((err) => {
      console.error(err);
      if (!res.headersSent) send(res, 500, "text/plain; charset=utf-8", "Internal error");
    });
  });
  server.on("close", () => db.close());

  async function handle(req: IncomingMessage, res: ServerResponse) {
    if (!isAllowedHost(req.headers.host, allowedHosts)) return send(res, 403, "text/plain; charset=utf-8", "Forbidden");
    const originOk = isAllowedOrigin(req.headers.origin, allowedHosts);
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;

    const savedMatch = /^\/api\/saved\/([^/]+)\/(\d+)$/.exec(path);
    if (savedMatch && (req.method === "PUT" || req.method === "DELETE")) {
      // PUT and DELETE force a CORS preflight, which this server never answers;
      // the Origin check also refuses any other site.
      if (!originOk) return send(res, 403, "text/plain; charset=utf-8", "Forbidden");
      const profileId = decodeURIComponent(savedMatch[1]!);
      const itemId = Number(savedMatch[2]);
      if (req.method === "DELETE") {
        removeSaved(db, profileId, itemId);
        return sendJson(res, { saved: false });
      }
      if (!saveEntry(db, profileId, itemId, clock.now())) return sendJson(res, { error: "That item was not shown to that profile." }, 404);
      return sendJson(res, { saved: true });
    }

    if (path === "/api/reaction" && req.method === "POST") {
      const input = await readJsonPost(req, res, originOk);
      if (input === REFUSED) return;
      const result = reactionView(db, clock, input);
      return sendJson(res, result.body, result.status);
    }

    if (path === "/api/send-to-tasks" && req.method === "POST") {
      const input = await readJsonPost(req, res, originOk);
      if (input === REFUSED) return;
      const { profileId, itemId } = (input ?? {}) as Record<string, unknown>;
      if (typeof profileId !== "string" || !Number.isInteger(itemId)) return sendJson(res, { error: "Expected profileId and itemId." }, 400);
      const item = deskItem(
        db,
        profileId,
        itemId as number,
        discoverProjects(readConfig(dataDir).projectsFolder).find((p) => p.id === profileId),
      );
      if (!item) return sendJson(res, { error: "That item was not shown to that profile." }, 404);
      return sendJson(res, await sendToDesk(readConfig(dataDir).deskUrl, item));
    }

    if (path === "/api/briefing" && req.method === "POST") {
      const input = await readJsonPost(req, res, originOk);
      if (input === REFUSED) return;
      const { profileId, itemId, rewrite } = (input ?? {}) as Record<string, unknown>;
      if (typeof profileId !== "string" || !Number.isInteger(itemId) || (rewrite !== undefined && typeof rewrite !== "boolean")) {
        return sendJson(res, { error: "Expected profileId, itemId and optionally rewrite: true." }, 400);
      }
      const key = `${profileId}\n${itemId}\n${rewrite === true}`;
      let pending = briefingsInFlight.get(key);
      if (!pending) {
        const config = readConfig(dataDir);
        const now = clock.now();
        pending = requestBriefing(
          { db, fetcher, model, paid: config.paid, month: monthOf(now, config.timeZone), now },
          profileId,
          itemId as number,
          rewrite === true,
        ).then((result) => {
          if (result.ok && result.requested) {
            const cost = result.briefing.costUsd === null ? "unknown cost" : formatUsd(result.briefing.costUsd);
            openRunLog(dataDir, clock, config.timeZone).write(`Wrote a ${result.briefing.rewrite ? "rewritten " : ""}briefing for ${profileId}, item ${itemId}, with ${result.briefing.model} (${cost})`);
          }
          return result;
        });
        briefingsInFlight.set(key, pending);
        pending.finally(() => briefingsInFlight.delete(key)).catch(() => {});
      }
      const result = await pending;
      return result.ok ? sendJson(res, { briefing: result.briefing }) : sendJson(res, { error: result.error }, result.status);
    }

    const projectSwitch = /^\/api\/projects\/([^/]+)$/.exec(path);
    if (projectSwitch && req.method === "POST") {
      const input = await readJsonPost(req, res, originOk);
      if (input === REFUSED) return;
      const { on, focusedSearch, editionSize } = (input ?? {}) as { on?: unknown; focusedSearch?: unknown; editionSize?: unknown };
      const valid = (v: unknown) => v === undefined || typeof v === "boolean";
      if (
        !valid(on) ||
        !valid(focusedSearch) ||
        (editionSize !== undefined && !isEditionSize(editionSize)) ||
        (on === undefined && focusedSearch === undefined && editionSize === undefined)
      ) {
        return sendJson(
          res,
          { error: `Expected {"on": true or false}, {"focusedSearch": true or false} or {"editionSize": a whole number from ${MIN_EDITION_SIZE} to ${MAX_EDITION_SIZE}}` },
          400,
        );
      }
      const view = updateProject(db, dataDir, clock, safeDecode(projectSwitch[1]!), {
        on: on as boolean | undefined,
        focusedSearch: focusedSearch as boolean | undefined,
        editionSize: editionSize as number | undefined,
      });
      return view ? sendJson(res, view) : sendJson(res, { error: "No such project in the projects folder." }, 404);
    }

    if (path === "/api/sources" && req.method === "POST") {
      const input = await readJsonPost(req, res, originOk);
      if (input === REFUSED) return;
      try {
        const { source, created } = followSource(db, (input as { url?: unknown } | null)?.url);
        return sendJson(res, { source: sourceView(source, clock.now()) }, created ? 201 : 200);
      } catch (err) {
        if (err instanceof InvalidSourceUrlError) return sendJson(res, { error: err.message }, 400);
        throw err;
      }
    }

    const sourceMatch = /^\/api\/sources\/(\d+)$/.exec(path);
    if (sourceMatch && req.method === "DELETE") {
      if (!originOk) return send(res, 403, "text/plain; charset=utf-8", "Forbidden");
      if (!unfollowSource(db, Number(sourceMatch[1]))) return sendJson(res, { error: "That source is not followed." }, 404);
      return send(res, 204, "text/plain; charset=utf-8", "");
    }

    const profileMatch = /^\/api\/profiles\/([^/]+)(?:\/(approve))?$/.exec(path);
    if (profileMatch && req.method === "POST") {
      const input = await readJsonPost(req, res, originOk);
      if (input === REFUSED) return;
      const id = safeDecode(profileMatch[1]!);
      const action = profileMatch[2] === "approve" ? approveProfilePart : editProfile;
      const result = action(db, dataDir, clock, id, input);
      return sendJson(res, result.body, result.status);
    }

    if (req.method !== "GET") return send(res, 405, "text/plain; charset=utf-8", "Method not allowed");

    if (path === "/api/today") {
      const date = url.searchParams.get("date") ?? undefined;
      if (date !== undefined && !isCalendarDate(date)) return sendJson(res, { error: "Expected a date written YYYY-MM-DD." }, 400);
      refresher.refreshIfStale();
      const project = url.searchParams.get("project") ?? undefined;
      return sendJson(res, { ...todayView(db, dataDir, clock, project, date), ...refresher.state() });
    }
    if (path === "/api/saved") return sendJson(res, savedView(db, clock, url.searchParams.get("q") ?? ""));
    if (path === "/api/projects") return sendJson(res, projectsView(db, dataDir));
    if (profileMatch && !profileMatch[2]) {
      const result = profileView(db, dataDir, safeDecode(profileMatch[1]!));
      return sendJson(res, result.body, result.status);
    }
    if (path === "/api/sources") return sendJson(res, sourcesView(db, clock));
    if (path === "/api/paid") return sendJson(res, paidView(db, dataDir, clock, secretsFile));
    if (path === "/api/searches") {
      const project = url.searchParams.get("project");
      if (!project) return sendJson(res, { error: "Give the project with ?project=ID" }, 400);
      return sendJson(res, searchesView(db, project));
    }
    if (path === "/api/searches/items") {
      const project = url.searchParams.get("project");
      if (!project) return sendJson(res, { error: "Give the project with ?project=ID" }, 400);
      const day = url.searchParams.get("date");
      if (!day || !isCalendarDate(day)) return sendJson(res, { error: "Expected a date written YYYY-MM-DD." }, 400);
      return sendJson(res, foundItemsView(db, project, day));
    }

    const asset = STATIC[path];
    if (asset) return sendFile(res, asset.file, asset.type);
    if (path.startsWith("/fonts/") && /^\/fonts\/[a-z0-9-]+\.woff2$/.test(path)) {
      return sendFile(res, normalize(join(FONTS_DIR, path.slice("/fonts/".length))), "font/woff2");
    }
    send(res, 404, "text/plain; charset=utf-8", "Not found");
  }

  await new Promise<void>((resolve) => server.listen(port, LOOPBACK, resolve));
  return server;
}

/** No origin, an http:// loopback origin, or the https:// origin of an allowed host. */
function isAllowedOrigin(origin: string | undefined, allowedHosts: string[]): boolean {
  if (origin === undefined) return true;
  try {
    const url = new URL(origin);
    if (url.protocol === "http:") return isLoopbackHost(url.host);
    return url.protocol === "https:" && allowedHosts.includes(url.hostname);
  } catch {
    return false;
  }
}

const MAX_BODY = 16 * 1024;
const REFUSED = Symbol("refused");

/**
 * The checks every POST route makes before reading its body. A cross-site page
 * can post plain text or forms without a preflight, so only JSON from no origin
 * or an allowed origin (`originOk`, from isAllowedOrigin) is accepted. On refusal
 * the answer is already sent.
 */
async function readJsonPost(req: IncomingMessage, res: ServerResponse, originOk: boolean): Promise<unknown> {
  if (!originOk) {
    send(res, 403, "text/plain; charset=utf-8", "Forbidden");
    return REFUSED;
  }
  if (!/^application\/json\b/.test(req.headers["content-type"] ?? "")) {
    send(res, 415, "text/plain; charset=utf-8", "Expected application/json");
    return REFUSED;
  }
  try {
    return JSON.parse(await readBody(req)) as unknown;
  } catch {
    sendJson(res, { error: "Invalid JSON" }, 400);
    return REFUSED;
  }
}

async function readBody(req: IncomingMessage): Promise<string> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error("Body too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function isLoopbackHost(host: string | undefined): boolean {
  if (!host) return false;
  const name = host.replace(/:\d+$/, "");
  return name === LOOPBACK || name === "localhost" || name === "[::1]";
}

function isAllowedHost(host: string | undefined, allowedHosts: string[]): boolean {
  if (!host) return false;
  return isLoopbackHost(host) || allowedHosts.includes(host.replace(/:\d+$/, "").toLowerCase());
}

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

async function sendFile(res: ServerResponse, file: string, type: string) {
  try {
    send(res, 200, type, await readFile(file));
  } catch {
    const hint = file.endsWith("app.js") ? "The page script is not built. Run: npm run build" : "Not found";
    send(res, 404, "text/plain; charset=utf-8", hint);
  }
}

function sendJson(res: ServerResponse, body: unknown, status = 200) {
  send(res, status, "application/json; charset=utf-8", JSON.stringify(body));
}

function send(res: ServerResponse, status: number, type: string, body: string | Buffer) {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff" });
  res.end(body);
}
