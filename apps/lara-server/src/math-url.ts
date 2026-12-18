/**
 * Which math service addresses the server may use. The service gets the math secret with every
 * call, so by default only this Mac's loopback over http is allowed; a remote service needs
 * --allow-remote-math and https, so the secret never crosses a network in clear text.
 */

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** The address to use, without trailing slashes; throws a plain message when it is not allowed. */
export function checkMathUrl(text: string, allowRemote: boolean): string {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new Error("FUNDERA_URL is not an address such as http://127.0.0.1:8791");
  }
  if (url.username !== "" || url.password !== "") throw new Error("FUNDERA_URL may not hold a user name or password; the secret goes in FUNDERA_SECRET");
  if (url.search !== "" || url.hash !== "") throw new Error("FUNDERA_URL may not hold a query or a fragment");
  const loopback = LOOPBACK.has(url.hostname.toLowerCase());
  if (url.protocol === "http:" && loopback) return text.replace(/\/+$/, "");
  if (!allowRemote) {
    throw new Error("FUNDERA_URL must be http on this Mac (127.0.0.1, localhost or [::1]); for a remote math service, use https and start the server with --allow-remote-math");
  }
  if (url.protocol !== "https:") throw new Error("FUNDERA_URL: a remote math service must use https");
  return text.replace(/\/+$/, "");
}
