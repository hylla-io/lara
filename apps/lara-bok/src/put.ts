import { parseGraph } from "karta";

/** What putGraph needs from the outside; tests pass fakes. */
export interface PutDeps {
  readText(path: string): Promise<string>;
  print(line: string): void;
  fetch(url: string, init: { method: "PUT"; headers: Record<string, string>; body: string; redirect: "error" }): Promise<{ status: number; text(): Promise<string> }>;
}

/** The address of PUT /api/graph under base, or why base is refused: only https, or http to this machine. */
export function graphUrl(base: string): { ok: true; url: string } | { ok: false; why: string } {
  let u: URL;
  try {
    u = new URL(base);
  } catch {
    return { ok: false, why: "--server is not an address such as http://127.0.0.1:8790" };
  }
  if (u.username !== "" || u.password !== "") return { ok: false, why: "--server may not hold a user name or password" };
  if (u.search !== "" || u.hash !== "") return { ok: false, why: "--server may not hold a query or a fragment" };
  if (u.protocol !== "https:" && !(u.protocol === "http:" && isLoopback(u.hostname)))
    return { ok: false, why: "--server must be https, or http to this machine (127.0.0.1, ::1 or localhost)" };
  return { ok: true, url: `${u.origin}${u.pathname.replace(/\/+$/, "")}/api/graph` };
}

function isLoopback(host: string): boolean {
  return host === "localhost" || host === "[::1]" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
}

/** Bad arguments to put; the command line prints the usage for it. */
export class PutUsageError extends Error {}

/** Checks the graph file with karta, sends it, and prints what the server says. Resolves the exit code: 0 taken, 1 refused. */
export async function putGraph(graphPath: string, base: string, deps: PutDeps): Promise<number> {
  const target = graphUrl(base);
  if (!target.ok) throw new PutUsageError(target.why);
  const g = parseGraph(await deps.readText(graphPath));
  if (!g.ok) {
    deps.print(`lara-bok: ${graphPath} is not a karta graph; nothing was sent`);
    for (const f of g.faults.slice(0, 20)) deps.print(`- ${f.message}`);
    return 1;
  }
  const res = await deps.fetch(target.url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ graph: g.value }),
    redirect: "error",
  });
  const body = await res.text();
  if (res.status >= 200 && res.status < 300) {
    deps.print(`The server took the graph: ${g.value.concepts.length} concepts (${res.status}).`);
    return 0;
  }
  deps.print(`lara-bok: the server refused the graph (${res.status}).`);
  for (const line of faultLines(body)) deps.print(`- ${line}`);
  return 1;
}

const MAX_LINES = 50;
const CONTROL = /[\x00-\x1f\x7f-\x9f]+/gu;

/** The server's faults as lines: { faults: [string | { message }] }, { error, message }, or the text itself. Control characters are dropped. */
export function faultLines(body: string): string[] {
  let v: unknown;
  try {
    v = JSON.parse(body);
  } catch {
    v = undefined;
  }
  const out: string[] = [];
  if (v !== null && typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (Array.isArray(o.faults))
      for (const f of o.faults) {
        if (typeof f === "string") out.push(f);
        else if (f !== null && typeof f === "object" && typeof (f as { message?: unknown }).message === "string") out.push((f as { message: string }).message);
      }
    if (out.length === 0 && typeof o.message === "string") out.push(o.message);
    if (out.length === 0 && typeof o.error === "string") out.push(o.error);
  }
  if (out.length === 0 && body.trim() !== "") out.push(body.slice(0, 500));
  const clean = out.slice(0, MAX_LINES).map((l) => l.replace(CONTROL, " ").trim());
  if (out.length > MAX_LINES) clean.push(`and ${out.length - MAX_LINES} more`);
  return clean;
}
