import { expect, test } from "bun:test";
import { ContractError } from "./entry.ts";
import { buildPairLink, newPairing, OLD_PAIR_PREFIX, PAIR_PREFIX, parsePairLink } from "./pair.ts";

const fixed = (n: number): Uint8Array => new Uint8Array(n).map((_, i) => (i * 7 + n) & 255);

test("a pairing link round trips", () => {
  const p = newPairing({ base: "https://mac.tail1.ts.net:8790/", randomBytes: fixed });
  expect(p.base).toBe("https://mac.tail1.ts.net:8790");
  expect(p.device.length).toBe(22);
  expect(p.secret.length).toBe(43);
  const link = buildPairLink(p);
  expect(link.startsWith("ro-applet://pair?v=1&name=lara&base=https%3A%2F%2Fmac.tail1.ts.net%3A8790&device=")).toBe(true);
  expect(parsePairLink(link)).toEqual(p);
});

test("a link of the old zephium-applet form is still read, and either scheme in any letter case; only ro-applet is made", () => {
  const p = newPairing({ base: "https://mac.tail1.ts.net:8790", randomBytes: fixed });
  const link = buildPairLink(p);
  for (const scheme of ["ro-applet", "RO-APPLET", "Ro-Applet", "zephium-applet", "ZEPHIUM-APPLET", "Zephium-Applet"]) {
    expect({ scheme, read: parsePairLink(link.replace("ro-applet", scheme)) }).toEqual({ scheme, read: p });
  }
  for (const bad of ["ro-appletx", "zephium", "ro", "xro-applet"]) expect(() => parsePairLink(link.replace("ro-applet", bad))).toThrow(ContractError);
  expect(OLD_PAIR_PREFIX).toBe("zephium-applet://pair?");
  expect(PAIR_PREFIX).toBe("ro-applet://pair?");
});

test("a base with a trailing slash is kept as the bare origin; a path is refused with its reason", () => {
  expect(newPairing({ base: "https://mac.tail1.ts.net/", randomBytes: fixed }).base).toBe("https://mac.tail1.ts.net");
  expect(() => newPairing({ base: "https://mac.tail1.ts.net/applet", randomBytes: fixed })).toThrow("base must be an origin with no path");
});

test("bad bases and links are refused", () => {
  const p = newPairing({ base: "https://mac.tail1.ts.net", randomBytes: fixed });
  const link = buildPairLink(p);
  for (const base of ["http://mac.tail1.ts.net", "https://evil.example", "https://u:p@mac.tail1.ts.net", "https://mac.tail1.ts.net/?q=1", "https://mac.tail1.ts.net/?", "https://mac.tail1.ts.net#", "nope", "https://mac.tail1.ts.net/lara", "https://mac.tail1.ts.net/lara/", "https://mac.tail1.ts.net//"]) {
    expect({ base, threw: (() => { try { newPairing({ base, randomBytes: fixed }); return false; } catch (e) { return e instanceof ContractError; } })() }).toEqual({ base, threw: true });
  }
  const badLinks = [
    link.replace("ro-applet", "https"),
    link.replace("v=1", "v=2"),
    link.replace("name=lara", "name=other"),
    link.replace(/device=[^&]+/, "device=abc"),
    link.replace(/secret=[^&]+/, "secret=abc"),
    link + "&extra=1",
  ];
  for (const bad of badLinks) expect(() => parsePairLink(bad)).toThrow(ContractError);
});
