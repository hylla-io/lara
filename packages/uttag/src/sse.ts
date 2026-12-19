/**
 * Server-sent events read in pieces: a stream's text can be cut anywhere (inside a line, between
 * "\r" and "\n", inside "data:" or a multi-byte character's text), and the reader still gives
 * each data line whole. OpenAI-compatible streams put one JSON chunk on each "data:" line, and
 * some send no blank line between them, so each data line is given on its own as soon as its
 * line ends (not joined per event). Comment lines (": keep-alive"), blank lines and other fields
 * are skipped. Lines end with "\n", "\r\n" or "\r", as the format allows.
 */
export interface SseReader {
  /** Takes the next piece of the stream; gives the value of every data line it finished. */
  push(text: string): string[];
  /** The stream ended: gives the value of a last data line that had no line end. */
  end(): string[];
}

export function createSseReader(): SseReader {
  let carry = "";
  /** A "\r" ended the last piece: a "\n" at the start of the next one belongs to it. */
  let afterCr = false;

  const line = (l: string, out: string[]): void => {
    if (l === "" || l.startsWith(":")) return;
    const colon = l.indexOf(":");
    const field = colon < 0 ? l : l.slice(0, colon);
    if (field !== "data") return;
    let value = colon < 0 ? "" : l.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    out.push(value);
  };

  return {
    push(text) {
      const out: string[] = [];
      let s = text;
      if (afterCr && s.startsWith("\n")) s = s.slice(1);
      if (s !== "") afterCr = false;
      let buf = carry + s;
      for (;;) {
        const at = buf.search(/\r\n|\r|\n/u);
        if (at < 0) break;
        const crlf = buf.startsWith("\r\n", at);
        // A "\r" at the very end may be half of "\r\n": the line ends here, and a "\n" next is skipped.
        if (!crlf && buf[at] === "\r" && at === buf.length - 1) afterCr = true;
        line(buf.slice(0, at), out);
        buf = buf.slice(at + (crlf ? 2 : 1));
      }
      carry = buf;
      return out;
    },
    end() {
      const out: string[] = [];
      if (carry !== "") line(carry, out);
      carry = "";
      afterCr = false;
      return out;
    },
  };
}
