/**
 * The words and choices of Settings › Lära in ro (zephium-pair.ts; the host browser was called
 * Zephium before, and the file names keep that), as plain data so they are tested without a page:
 * the device's kind, the name a pairing is given, whether a tap on the link opens ro here, and how
 * a paired device's times read.
 */

export const API_PAIR = "/api/pair";
export const API_DEVICES = "/api/devices";
/** The header the server asks of a pair or a removal from this page (apps/lara-server/src/pair-route.ts). */
export const PAIR_HEADER = "x-lara-pair";
/** How long a made link stays on the page. */
export const LINK_SHOWN_MS = 5 * 60_000;

export const ADD_WORDS = "Add Lära to ro on this device";
export const INSIDE_WORDS = "Lära is running inside ro on this device.";
export const PASTE_WORDS = "In ro, paste it under Settings › Applets.";
export const WARNING_WORDS = "This link lets one device read and write your notebook. Do not share it.";
export const GONE_WORDS = "The link is cleared from this page. Make a new one when you need it.";
export const QR_LABEL = "A code that holds the link. Scan it with the camera of the device that has ro.";
/** What the person does with the link here, under the buttons: a tap on iPhone and iPad (ro asks first), else a paste. */
export function whereWords(kind: DeviceKind | null): string {
  return tapOpensZephium(kind) ? "ro asks before it adds Lära." : PASTE_WORDS;
}

export type DeviceKind = "iPhone" | "iPad" | "Mac";

/** The kind of this device: an iPad that asks for the desktop site says Macintosh, but has touch. */
export function deviceKind(nav: { userAgent: string; maxTouchPoints: number }): DeviceKind | null {
  const ua = nav.userAgent;
  if (/iPhone|iPod/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Macintosh/.test(ua)) return nav.maxTouchPoints > 1 ? "iPad" : "Mac";
  return null;
}

export const defaultLabel = (kind: DeviceKind | null): string => kind ?? "My device";

/**
 * Whether a tap on a ro-applet:// link opens ro on this device. ro on iPhone and iPad registers the
 * scheme (zephium-mobile Info.plist, CFBundleURLSchemes ro-applet) and asks before it adds the applet,
 * also for a tap inside a ro page; a click inside a ro page on the Mac does not open it yet, so there
 * the link is pasted in ro's Settings › Applets. A tapped link only adds the applet or pairs it again
 * with the same server; moving it to another server takes a paste (ro link.rs).
 */
export const tapOpensZephium = (kind: DeviceKind | null): boolean => kind === "iPhone" || kind === "iPad";

/** A name the server takes: 1 to 64 characters, no control characters, after trimming. */
export function cleanLabel(text: string): string | null {
  const t = text.trim();
  if (t.length < 1 || t.length > 64) return null;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c < 32 || c === 127) return null;
  }
  return t;
}

export interface PairedDevice {
  readonly id: string;
  readonly label: string;
  readonly pairedAt: number;
  readonly lastSeen: number | null;
}

/** The devices still paired, newest first; removed ones are not shown. Anything else in the answer is ignored. */
export function pairedDevices(body: unknown): PairedDevice[] {
  if (!Array.isArray(body)) return [];
  const out: PairedDevice[] = [];
  for (const d of body as unknown[]) {
    if (typeof d !== "object" || d === null) continue;
    const r = d as Record<string, unknown>;
    if (typeof r.id !== "string" || typeof r.label !== "string" || typeof r.pairedAt !== "number" || r.revoked !== false) continue;
    out.push({ id: r.id, label: r.label, pairedAt: r.pairedAt, lastSeen: typeof r.lastSeen === "number" ? r.lastSeen : null });
  }
  return out.sort((a, b) => b.pairedAt - a.pairedAt);
}

const day = (ms: number): string => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export const addedWords = (pairedAt: number): string => "added " + day(pairedAt);

/**
 * Each paired device's shown name: its own name, and when two or more share it, a short mark from its id after it
 * ("iPad · 3F2A"), so the rows can be told apart.
 */
export function deviceNames(devices: readonly PairedDevice[]): Map<string, string> {
  const count = new Map<string, number>();
  for (const d of devices) count.set(d.label, (count.get(d.label) ?? 0) + 1);
  const out = new Map<string, string>();
  for (const d of devices) {
    const mark = d.id.replace(/[^a-z0-9]/gi, "").slice(-4).toUpperCase();
    out.set(d.id, (count.get(d.label) ?? 0) > 1 && mark !== "" ? d.label + " · " + mark : d.label);
  }
  return out;
}

/** The line under a paired device: when it was last seen first, then when it was added: "Last seen 2 hours ago · added 20 Dec 2026". */
export const deviceLine = (d: PairedDevice, now: number): string => seenWords(d.lastSeen, now) + " · " + addedWords(d.pairedAt);

export function seenWords(lastSeen: number | null, now: number): string {
  if (lastSeen === null) return "Not seen yet";
  const minutes = Math.floor(Math.max(0, now - lastSeen) / 60_000);
  if (minutes < 1) return "Last seen just now";
  if (minutes < 60) return "Last seen " + minutes + (minutes === 1 ? " minute" : " minutes") + " ago";
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return "Last seen " + hours + (hours === 1 ? " hour" : " hours") + " ago";
  return "Last seen " + day(lastSeen);
}

/** What the page says when a link was not made. */
export function pairFailedWords(status: number | null, body: unknown): string {
  if (status === null) return "Lära on your Mac is not answering. Try again in a moment.";
  const message = typeof body === "object" && body !== null ? (body as { message?: unknown }).message : undefined;
  if ((status === 409 || status === 429 || status === 400) && typeof message === "string") return message;
  return "The link was not made. Try again.";
}

/** The link the server answered, if it is a pairing link: ro-applet://, or the zephium-applet:// of a server from before the rename. */
export function linkOf(body: unknown): string | null {
  const link = typeof body === "object" && body !== null ? (body as { link?: unknown }).link : undefined;
  return typeof link === "string" && /^(ro|zephium)-applet:\/\/pair\?/i.test(link) ? link : null;
}
