import { describe, expect, test } from "bun:test";
import { addedWords, cleanLabel, defaultLabel, deviceKind, linkOf, pairedDevices, pairFailedWords, seenWords, tapOpensZephium } from "./zephium-pair-data.ts";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.2 Mobile/15E148 Safari/604.1";
const IPAD_DESKTOP = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.2 Safari/605.1.15";
const IPAD_OLD = "Mozilla/5.0 (iPad; CPU OS 15_0 like Mac OS X) AppleWebKit/605.1.15";

describe("Settings › Zephium, as data", () => {
  test("the device kind, its name, and whether a tap opens Zephium", () => {
    const cases = [
      [IPHONE, 5, "iPhone", true],
      [IPAD_DESKTOP, 5, "iPad", true],
      [IPAD_OLD, 5, "iPad", true],
      [IPAD_DESKTOP, 0, "Mac", false],
      ["Mozilla/5.0 (X11; Linux x86_64)", 0, null, false],
    ] as const;
    for (const [userAgent, maxTouchPoints, kind, taps] of cases) {
      const k = deviceKind({ userAgent, maxTouchPoints });
      expect([k, tapOpensZephium(k)]).toEqual([kind, taps]);
    }
    expect([defaultLabel("iPad"), defaultLabel(null)]).toEqual(["iPad", "My device"]);
  });

  test("a name is trimmed, 1 to 64 characters, no control characters", () => {
    expect([cleanLabel("  iPad  "), cleanLabel(""), cleanLabel("   "), cleanLabel("x".repeat(65)), cleanLabel("a\tb"), cleanLabel("x".repeat(64))]).toEqual(["iPad", null, null, null, null, "x".repeat(64)]);
  });

  test("only devices still paired are listed, newest first", () => {
    const body = [
      { id: "a", label: "iPad", pairedAt: 1, revoked: false },
      { id: "b", label: "Old", pairedAt: 2, revoked: true },
      { id: "c", label: "iPhone", pairedAt: 3, revoked: false, lastSeen: 9 },
      { id: 4, label: "bad" },
      null,
    ];
    expect(pairedDevices(body)).toEqual([
      { id: "c", label: "iPhone", pairedAt: 3, lastSeen: 9 },
      { id: "a", label: "iPad", pairedAt: 1, lastSeen: null },
    ]);
    expect(pairedDevices({ devices: [] })).toEqual([]);
  });

  test("times in plain words", () => {
    const now = Date.UTC(2026, 11, 19, 12, 0, 0);
    expect(addedWords(Date.UTC(2026, 11, 3, 12))).toBe("Added 3 Dec 2026");
    expect([null, now - 10_000, now - 60_000, now - 5 * 60_000, now - 60 * 60_000, now - 3 * 3600_000, now - 3 * 86400_000].map((t) => seenWords(t, now))).toEqual([
      "Not seen yet",
      "Last seen just now",
      "Last seen 1 minute ago",
      "Last seen 5 minutes ago",
      "Last seen 1 hour ago",
      "Last seen 3 hours ago",
      "Last seen 16 Dec 2026",
    ]);
  });

  test("a refusal is said in the server's words when they are for a person, else plainly", () => {
    expect(pairFailedWords(409, { message: "No https name." })).toBe("No https name.");
    expect(pairFailedWords(429, { message: "Wait a minute." })).toBe("Wait a minute.");
    expect(pairFailedWords(403, { message: "this Host is not allowed" })).toBe("The link was not made. Try again.");
    expect(pairFailedWords(null, null)).toBe("Lära on your Mac is not answering. Try again in a moment.");
  });

  test("only a pairing link is taken from the answer", () => {
    expect(linkOf({ link: "ro-applet://pair?v=1" })).toBe("ro-applet://pair?v=1");
    // A server from before the rename still answers the old form; the page shows it as it came.
    expect(linkOf({ link: "zephium-applet://pair?v=1" })).toBe("zephium-applet://pair?v=1");
    expect(linkOf({ link: "https://pair?v=1" })).toBeNull();
    expect([linkOf({ link: "javascript:alert(1)" }), linkOf(null), linkOf({})]).toEqual([null, null, null]);
  });
});
