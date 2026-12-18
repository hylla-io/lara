import { fail, ok, type Result } from '../result.ts';

export interface ServeArgs {
  port: number;
  host: string;
  results: string | null;
  /** Names the Host header may carry besides the bound address, such as the name tailscale serve answers on. */
  allowHosts: string[];
  /** True when an HTTPS proxy (tailscale serve) sits in front, so pages come from https://<allowed name>:<port>. */
  behindHttps: boolean;
}

/** What the request checks need: the bound address and port, and the names a proxy in front may use. */
export interface Access {
  readonly host: string;
  readonly port: number;
  readonly allowHosts?: readonly string[];
  readonly behindHttps?: boolean;
}

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const IPV6 = /^[0-9a-f:]+$/i;
const LABEL = '[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?';
/** A DNS name: letters, digits and hyphens in dot-separated labels; no port, no wildcard, no scheme. */
const DNS_NAME = new RegExp(`^${LABEL}(\\.${LABEL})*$`);

/** An address the server may bind: one IPv4 or IPv6 address, never every interface. */
export function hostAllowed(host: string): boolean {
  if (host === '0.0.0.0' || host === '::' || host === '[::]') return false;
  return IPV4.test(host) || (host.includes(':') && IPV6.test(host)) || host === 'localhost';
}

/** A name --allow-host takes: a lower-case DNS name of at most 253 characters. */
export function allowHostValid(name: string): boolean {
  return name.length <= 253 && DNS_NAME.test(name);
}

const bound = (host: string): string => (host.includes(':') ? `[${host}]` : host);

/**
 * True when the request's Host header names the bound address, or an allowed name, with the server's port.
 * Every other Host is refused, which stops DNS rebinding.
 */
export function hostHeaderOk(header: string | null, host: string, port: number, allowHosts: readonly string[] = []): boolean {
  if (header === null) return false;
  const got = header.trim().toLowerCase();
  if (got === `${bound(host)}:${port}`.toLowerCase()) return true;
  return allowHosts.some((name) => got === `${name}:${port}`);
}

/**
 * True when a write may come from this Origin. No Origin is allowed (a client that is not a browser sends none);
 * a browser's Origin must be this server's own: http on the bound address, and on each allowed name http, or
 * https when the server sits behind an HTTPS proxy.
 */
export function originOk(origin: string | null, access: Access): boolean {
  if (origin === null) return true;
  const got = origin.trim().toLowerCase();
  if (got === `http://${bound(access.host)}:${access.port}`.toLowerCase()) return true;
  const scheme = access.behindHttps === true ? 'https' : 'http';
  return (access.allowHosts ?? []).some((name) => got === `${scheme}://${name}:${access.port}`);
}

export const SERVE_USAGE =
  'Usage: bun experiments/former/src/serve.ts --port N [--host ADDRESS] [--results FILE] [--allow-host NAME]... [--behind-https]';

/** Reads the command line; every mistake comes back as a message. */
export function parseServeArgs(argv: readonly string[]): Result<ServeArgs> {
  const m = new Map<string, string>();
  const allowHosts: string[] = [];
  let behindHttps = false;
  for (let i = 0; i < argv.length; i += 1) {
    const k = argv[i]!;
    if (k === '--behind-https') {
      if (behindHttps) return fail('--behind-https is given twice');
      behindHttps = true;
      continue;
    }
    if (!['--port', '--host', '--results', '--allow-host'].includes(k)) return fail(`unknown argument "${k}"`);
    const v = argv[i + 1];
    i += 1;
    if (v === undefined || v.startsWith('--')) return fail(`${k} needs a value`);
    if (k === '--allow-host') {
      const name = v.toLowerCase();
      if (!allowHostValid(name)) return fail(`--allow-host takes a host name without a port, got "${v}"`);
      if (!allowHosts.includes(name)) allowHosts.push(name);
      continue;
    }
    if (m.has(k)) return fail(`${k} is given twice`);
    m.set(k, v);
  }
  const p = m.get('--port');
  if (p === undefined) return fail('--port is needed');
  const port = Number(p);
  if (!/^\d+$/.test(p) || port < 1 || port > 65535) return fail(`--port must be a whole number from 1 to 65535, got "${p}"`);
  const host = m.get('--host') ?? '127.0.0.1';
  if (!hostAllowed(host)) return fail(`--host must be one IP address (not every interface), got "${host}"`);
  if (behindHttps && allowHosts.length === 0) return fail('--behind-https needs the name the proxy answers on: add --allow-host NAME');
  return ok({ port, host, results: m.get('--results') ?? null, allowHosts, behindHttps });
}
