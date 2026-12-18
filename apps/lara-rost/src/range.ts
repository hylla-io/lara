/**
 * Byte ranges for audio and other files, as iOS's media stack asks for them: it plays nothing from a server that
 * ignores "Range". One range ("bytes=a-b", "bytes=a-" or "bytes=-n") gets 206 with Content-Range; a range past the
 * end gets 416; a header this does not read (several ranges, a typo) gets the whole file with 200, as RFC 9110 allows.
 */

export type RangeAnswer =
  | { readonly kind: "whole" }
  | { readonly kind: "part"; readonly start: number; readonly end: number }
  | { readonly kind: "unsatisfiable" };

const ONE = /^bytes=(\d*)-(\d*)$/;

/** Reads a Range header against a file of length bytes; end is inclusive. */
export function parseRange(header: string | null, length: number): RangeAnswer {
  if (header === null) return { kind: "whole" };
  const m = ONE.exec(header.trim());
  if (m === null) return { kind: "whole" };
  const [, a = "", b = ""] = m;
  if (a === "" && b === "") return { kind: "whole" };
  if (a === "") {
    const n = Number(b);
    if (n === 0 || length === 0) return { kind: "unsatisfiable" };
    return { kind: "part", start: Math.max(0, length - n), end: length - 1 };
  }
  const start = Number(a);
  if (b !== "" && Number(b) < start) return { kind: "whole" };
  if (start >= length) return { kind: "unsatisfiable" };
  const end = b === "" ? length - 1 : Math.min(Number(b), length - 1);
  return { kind: "part", start, end };
}

/**
 * Answers a GET or HEAD for these bytes, honouring one Range. headers (Content-Type, security headers, caching) are
 * kept on every answer; Accept-Ranges and a correct Content-Length are always set, HEAD included.
 */
export function rangeResponse(request: Request, bytes: Uint8Array<ArrayBuffer>, headers: Readonly<Record<string, string>>): Response {
  const head = request.method === "HEAD";
  const answer = parseRange(request.headers.get("range"), bytes.length);
  const out = new Headers(headers);
  out.set("Accept-Ranges", "bytes");
  if (answer.kind === "unsatisfiable") {
    out.set("Content-Range", `bytes */${bytes.length}`);
    out.set("Content-Length", "0");
    return new Response(null, { status: 416, headers: out });
  }
  const body = answer.kind === "part" ? bytes.subarray(answer.start, answer.end + 1) : bytes;
  if (answer.kind === "part") out.set("Content-Range", `bytes ${answer.start}-${answer.end}/${bytes.length}`);
  out.set("Content-Length", String(body.length));
  return new Response(head ? null : body, { status: answer.kind === "part" ? 206 : 200, headers: out });
}
