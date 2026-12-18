/**
 * The pairing link's base, as the host's builder states it: a bare https origin on a Tailscale
 * name, https://<name>.ts.net[:port], with no path, query, fragment or login. The host joins
 * /api/... to it, so anything more would change where requests go.
 */
export type OriginCheck = { readonly ok: true; readonly origin: string } | { readonly ok: false; readonly reason: string };

/** Accepts only a bare https origin; on a refusal, reason says what to change. One trailing "/" is let through and dropped. */
export function bareOrigin(text: string): OriginCheck {
  const no = (reason: string): OriginCheck => ({ ok: false, reason });
  if (text !== text.trim()) return no("the address has spaces around it; paste it without them");
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return no("this is not an address; it should look like https://mac.tailnet.ts.net:8443");
  }
  if (url.protocol !== "https:") return no("the address must start with https:// (it starts with " + url.protocol + "//)");
  if (url.username !== "" || url.password !== "") return no("the address must not carry a user name or password");
  if (!url.hostname.endsWith(".ts.net") || url.hostname.length <= ".ts.net".length) return no("the host must be a Tailscale name ending in .ts.net (it is " + url.hostname + ")");
  if (text.includes("?") || url.search !== "") return no("the address must have no query (the part from ?)");
  if (text.includes("#") || url.hash !== "") return no("the address must have no fragment (the part from #)");
  const afterHost = text.slice(text.indexOf("//") + 2).replace(/^[^/]*/, "");
  if (afterHost !== "" && afterHost !== "/") return no("the address must have no path; drop " + afterHost);
  return { ok: true, origin: url.origin };
}
