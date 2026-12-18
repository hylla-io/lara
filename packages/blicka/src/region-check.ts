/**
 * "As written": small models tidy what they read, adding a multiplication dot, a list number or
 * a "+ C" that is not on the page. This finds such tokens in a reading so that a second, cheap
 * pass can be asked whether each is really there. Only a "no" from that pass raises a doubt;
 * nothing is removed.
 */

export interface Suspect {
  /** What the token is, in words the second pass understands. */
  readonly what: string;
  /** The token as it stands in the reading. */
  readonly token: string;
  /** The line it stands in, as read. */
  readonly line: string;
  /** 1-based number of that line. */
  readonly lineNumber: number;
  /** The line without the token: the reading if the token is not on the page. */
  readonly without: string;
}

interface Pattern {
  readonly what: string;
  readonly re: RegExp;
}

/** Additions the earlier test caught small models making. Each regex is global, matched per line. */
export const HELPFUL_ADDITIONS: readonly Pattern[] = [
  { what: "a raised dot (·) meaning multiply", re: /\\cdot(?![A-Za-z])/g },
  { what: "a multiplication cross (×)", re: /\\times(?![A-Za-z])/g },
  { what: "a star (*) meaning multiply", re: /(?<=\S\s*)\*(?=\s*\S)/g },
  { what: 'a list number such as "2." at the start', re: /^\s*\(?\d{1,2}[.)](?=\s)/g },
  { what: 'a "+ C" at the end', re: /\+\s*C(?=\s*\$?\s*$)/g },
];

const squash = (s: string) => s.replace(/\s{2,}/g, " ").trim();

/** The suspect tokens in the given lines, in reading order, at most one per kind per line. Pure. */
export function findSuspects(lines: readonly string[]): Suspect[] {
  const out: Suspect[] = [];
  lines.forEach((line, i) => {
    for (const p of HELPFUL_ADDITIONS) {
      p.re.lastIndex = 0;
      const m = p.re.exec(line);
      if (!m) continue;
      const without = squash(line.slice(0, m.index) + " " + line.slice(m.index + m[0].length));
      out.push({ what: p.what, token: m[0].trim(), line, lineNumber: i + 1, without });
    }
  });
  return out;
}

/** The second pass's answer: yes, no, or unclear when it said anything else. Pure. */
export function readYesNo(answer: string): "yes" | "no" | "unclear" {
  const m = /^[\s"'*_.(\[]*(yes|no)\b/i.exec(answer);
  if (!m) return "unclear";
  return m[1]!.toLowerCase() === "yes" ? "yes" : "no";
}
