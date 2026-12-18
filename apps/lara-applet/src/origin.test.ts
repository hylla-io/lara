import { expect, test } from "bun:test";
import { bareOrigin } from "./origin.ts";

test("a bare https .ts.net origin is accepted and given back plain", () => {
  expect(bareOrigin("https://mac.tail1.ts.net")).toEqual({ ok: true, origin: "https://mac.tail1.ts.net" });
  expect(bareOrigin("https://mac.tail1.ts.net:8443")).toEqual({ ok: true, origin: "https://mac.tail1.ts.net:8443" });
  expect(bareOrigin("https://mac.tail1.ts.net/")).toEqual({ ok: true, origin: "https://mac.tail1.ts.net" });
  expect(bareOrigin("https://MAC.tail1.ts.net:443")).toEqual({ ok: true, origin: "https://mac.tail1.ts.net" });
});

test("everything else is refused with a reason that names the fault", () => {
  const cases: [string, RegExp][] = [
    ["http://mac.tail1.ts.net", /https/],
    ["mac.tail1.ts.net", /not an address/],
    ["https://mac.example.com", /\.ts\.net/],
    ["https://.ts.net", /\.ts\.net|not an address/],
    ["https://mac.tail1.ts.net/api", /no path; drop \/api/],
    ["https://mac.tail1.ts.net//", /no path/],
    ["https://mac.tail1.ts.net?x=1", /query/],
    ["https://mac.tail1.ts.net/?", /query/],
    ["https://mac.tail1.ts.net#a", /fragment/],
    ["https://u:p@mac.tail1.ts.net", /user name or password/],
    [" https://mac.tail1.ts.net", /spaces/],
    ["https://mac.tail1.ts.net.evil.com", /\.ts\.net/],
  ];
  for (const [text, why] of cases) {
    const r = bareOrigin(text);
    expect({ text, ok: r.ok }).toEqual({ text, ok: false });
    if (!r.ok) expect(r.reason).toMatch(why);
  }
});
