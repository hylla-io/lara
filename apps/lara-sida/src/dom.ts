/** Small DOM helpers shared by the page's browser modules. */
import "./applet-boot.ts";
import { send, type SendInit } from "./transport.ts";

export function must<T extends Element>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error("lara-sida: the page has no " + selector);
  return el;
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: { readonly class?: string; readonly text?: string; readonly attrs?: Readonly<Record<string, string>> } = {},
  children: readonly (Node | string)[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.class) node.className = props.class;
  if (props.text !== undefined) node.textContent = props.text;
  for (const [k, v] of Object.entries(props.attrs ?? {})) node.setAttribute(k, v);
  for (const c of children) node.append(c);
  return node;
}

export const reducedMotion = (): boolean => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

/** An answer from the server: the status and the JSON body, or status null when it did not answer. */
export interface Answer {
  readonly status: number | null;
  readonly body: unknown;
}

export async function getJson(path: string): Promise<Answer> {
  try {
    const res = await send(path, { cache: "no-store" });
    const body: unknown = await res.json().catch(() => null);
    return { status: res.status, body };
  } catch {
    return { status: null, body: null };
  }
}

/** A same-origin JSON write; the browser adds the Origin the server checks (Zephium's request sends none, which the server takes as not a browser). */
export async function postJson(path: string, body: string, how: Pick<SendInit, "timeoutMs" | "keepalive"> = {}): Promise<Answer> {
  try {
    const res = await send(path, { method: "POST", headers: { "Content-Type": "application/json" }, body, ...how });
    const json: unknown = await res.json().catch(() => null);
    return { status: res.status, body: json };
  } catch {
    return { status: null, body: null };
  }
}

/** A same-origin JSON write with another method (PUT, DELETE), as the canvas contract asks. */
export async function sendJson(method: "PUT" | "DELETE" | "POST", path: string, body?: string): Promise<Answer> {
  try {
    const res = await send(path, { method, headers: { "Content-Type": "application/json" }, ...(body !== undefined ? { body } : {}) });
    const json: unknown = await res.json().catch(() => null);
    return { status: res.status, body: json };
  } catch {
    return { status: null, body: null };
  }
}

/** Says a short change to a screen reader through the page's polite status line. */
export function announce(text: string): void {
  const line = document.querySelector<HTMLElement>("#announce");
  if (!line) return;
  // A repeat of the same words is only read when the text changes, so clear it first.
  line.textContent = "";
  requestAnimationFrame(() => (line.textContent = text));
}

export const ok = (a: Answer): boolean => a.status !== null && a.status >= 200 && a.status < 300;
