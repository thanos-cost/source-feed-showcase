// Loaded before every test file (see the "test" script). Any attempt to open a
// connection to a non-loopback address, or to resolve a name, throws, so a test
// can never reach the network by accident.
import net from "node:net";
import dns from "node:dns";

const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);
const original = net.Socket.prototype.connect;

net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
  const first = args[0];
  const opts = (typeof first === "object" && first !== null ? first : { host: args[1], port: first }) as { host?: string; path?: string };
  if (!opts.path && !LOOPBACK.has(String(opts.host ?? "localhost"))) {
    throw new Error(`Test tried to reach the network: ${String(opts.host)}`);
  }
  return (original as (...a: unknown[]) => net.Socket).apply(this, args);
} as typeof net.Socket.prototype.connect;

const lookup = dns.lookup;
const lookupPromise = dns.promises.lookup;
dns.lookup = function (host: string, ...rest: unknown[]) {
  if (!LOOPBACK.has(host)) throw new Error(`Test tried to resolve ${host}`);
  return (lookup as (...a: unknown[]) => void)(host, ...rest);
} as typeof dns.lookup;
dns.promises.lookup = function (host: string, ...rest: unknown[]) {
  if (!LOOPBACK.has(host)) throw new Error(`Test tried to resolve ${host}`);
  return (lookupPromise as (...a: unknown[]) => Promise<unknown>)(host, ...rest);
} as typeof dns.promises.lookup;
