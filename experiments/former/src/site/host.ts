import { fail, ok, type Result } from '../result.ts';

export interface ServeArgs {
  port: number;
  host: string;
  results: string | null;
}

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const IPV6 = /^[0-9a-f:]+$/i;

/** An address the server may bind: one IPv4 or IPv6 address, never every interface. */
export function hostAllowed(host: string): boolean {
  if (host === '0.0.0.0' || host === '::' || host === '[::]') return false;
  return IPV4.test(host) || (host.includes(':') && IPV6.test(host)) || host === 'localhost';
}

/** True when the request's Host header names exactly the bound address and port; this stops DNS rebinding. */
export function hostHeaderOk(header: string | null, host: string, port: number): boolean {
  if (header === null) return false;
  const bound = host.includes(':') ? `[${host}]` : host;
  return header.trim().toLowerCase() === `${bound}:${port}`.toLowerCase();
}

export const SERVE_USAGE = 'Usage: bun experiments/former/src/serve.ts --port N [--host ADDRESS] [--results FILE]';

/** Reads the command line; every mistake comes back as a message. */
export function parseServeArgs(argv: readonly string[]): Result<ServeArgs> {
  const m = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 2) {
    const k = argv[i]!;
    const v = argv[i + 1];
    if (!['--port', '--host', '--results'].includes(k)) return fail(`unknown argument "${k}"`);
    if (v === undefined || v.startsWith('--')) return fail(`${k} needs a value`);
    if (m.has(k)) return fail(`${k} is given twice`);
    m.set(k, v);
  }
  const p = m.get('--port');
  if (p === undefined) return fail('--port is needed');
  const port = Number(p);
  if (!/^\d+$/.test(p) || port < 1 || port > 65535) return fail(`--port must be a whole number from 1 to 65535, got "${p}"`);
  const host = m.get('--host') ?? '127.0.0.1';
  if (!hostAllowed(host)) return fail(`--host must be one IP address (not every interface), got "${host}"`);
  return ok({ port, host, results: m.get('--results') ?? null });
}
