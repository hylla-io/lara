/**
 * Who may reach a small loopback server: the Host header it answers and the Origin a write may come from.
 * A server can sit behind "tailscale serve", an HTTPS proxy in front of the loopback listener: then the Host
 * is the proxy's name with the server's port, and a page's Origin is https://<that name>:<port>.
 * Pure functions, so each rule is tested as data.
 */

export interface Access {
  /** The address the server is bound to. */
  readonly host: string;
  readonly port: number;
  /** Names the Host header may carry besides the bound address, each with the server's port. */
  readonly allowHosts?: readonly string[];
  /** True when an HTTPS proxy sits in front: pages on an allowed name come from https, not http. */
  readonly behindHttps?: boolean;
}

const LABEL = "[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?";
const DNS_NAME = new RegExp(`^${LABEL}(\\.${LABEL})*$`);

/** A name --allow-host takes: a lower-case DNS name; no port, no wildcard, no scheme. */
export function allowHostValid(name: string): boolean {
  return name.length <= 253 && DNS_NAME.test(name);
}

export function hostHeaderFor(host: string, port: number): string {
  return host.includes(":") ? `[${host}]:${port}` : `${host}:${port}`;
}

/** True for the bound address or an allowed name, with the server's port; every other Host is refused (DNS rebinding). */
export function hostOk(header: string | null, access: Access): boolean {
  if (header === null) return false;
  const got = header.trim().toLowerCase();
  if (got === hostHeaderFor(access.host, access.port).toLowerCase()) return true;
  return (access.allowHosts ?? []).some((name) => got === `${name}:${access.port}`);
}

/**
 * True when a write may come from this Origin. No Origin passes (a client that is not a browser sends none);
 * a browser's must be this server's own page: http on the bound address, and on an allowed name http, or
 * https behind the proxy.
 */
export function originOk(origin: string | null, access: Access): boolean {
  if (origin === null) return true;
  const got = origin.trim().toLowerCase();
  if (got === `http://${hostHeaderFor(access.host, access.port)}`.toLowerCase()) return true;
  const scheme = access.behindHttps === true ? "https" : "http";
  return (access.allowHosts ?? []).some((name) => got === `${scheme}://${name}:${access.port}`);
}

export interface AccessFlags {
  readonly allowHosts: string[];
  readonly behindHttps: boolean;
  /** The arguments that are not access flags, in order, for the ordinary flag reader. */
  readonly rest: string[];
}

/** Takes --allow-host <name> (repeatable) and the bare --behind-https out of an argument list. */
export function takeAccessFlags(argv: readonly string[]): AccessFlags {
  const allowHosts: string[] = [];
  const rest: string[] = [];
  let behindHttps = false;
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i] as string;
    if (a === "--behind-https") {
      behindHttps = true;
    } else if (a === "--allow-host") {
      const v = argv[i + 1];
      i += 1;
      if (v === undefined || v.startsWith("--")) throw new Error("lara-rost: --allow-host needs a value");
      const name = v.toLowerCase();
      if (!allowHostValid(name)) throw new Error(`lara-rost: --allow-host takes a host name without a port, got ${JSON.stringify(v)}`);
      if (!allowHosts.includes(name)) allowHosts.push(name);
    } else {
      rest.push(a);
    }
  }
  if (behindHttps && allowHosts.length === 0) throw new Error("lara-rost: --behind-https needs the name the proxy answers on: add --allow-host <name>");
  return { allowHosts, behindHttps, rest };
}
