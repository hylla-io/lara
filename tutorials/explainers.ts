import { tutorial } from "./format.ts";

export default tutorial({
  id: "explainers",
  title: "Explainers and listening",
  summary: "Watch an explainer, add a voice at its price, and choose the voice.",
  device: "ipad",
  tryIt: { href: "/paj.html", label: "Open Explainers" },
  poster: 2,
  async setup(page, kit) {
    await kit.go("/paj.html");
    await page.locator("#list-view:not([hidden])").waitFor();
  },
  steps: [
    {
      beats: [
        {
          say: "Explainers are short animated lessons.",
          do: async (_page, kit) => {
            await kit.see("#list-lede");
          },
        },
        {
          say: "Here is one of the examples.",
          do: async (page, kit) => {
            // Opened as a person opens it, by a tap: the player then takes the focus without a keyboard's focus ring.
            if (!(await page.locator("#examples").evaluate((d) => (d as HTMLDetailsElement).open))) await kit.tap("#examples > summary");
            await kit.tap(page.locator("#explainer-list a").first());
            await page.locator(".paj-player svg").first().waitFor();
            await kit.see(".paj-player");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Under the picture, one line offers a voice, with its price.",
          do: async (_page, kit) => {
            await kit.see(".ev-line .ev-add", /Add voice: [A-Z][a-z]+, (under a cent|\$\d+\.\d\d)/);
          },
        },
        { say: "Nothing is paid until you tap.", hold: 300 },
      ],
    },
    {
      beats: [
        {
          say: "Tap Add voice.",
          do: async (_page, kit) => {
            await kit.tap(".ev-line .ev-add");
          },
        },
        {
          say: "The voice is made, and it reads the explainer aloud.",
          do: async (page, kit) => {
            await kit.until("the narration playing", async () => page.evaluate(() => [...document.querySelectorAll("audio")].some((a) => !a.paused && a.currentTime > 0)));
          },
        },
        {
          say: "The captions move with the voice.",
          do: async (page, kit) => {
            // The line said now is marked; the line itself is ringed (its marked part changes as the voice goes on).
            await page.locator(".paj-captions [aria-current=true]").waitFor({ state: "attached" });
            await kit.see(".paj-captions p");
          },
        },
        {
          say: "Tap Pause any time.",
          do: async (page, kit) => {
            // While it still plays: the explainer is short, and Pause is only there until it ends.
            kit.check((await page.getAttribute(".paj-play", "aria-label")) === "Pause", "the explainer stopped before Pause was tapped");
            await kit.tap(".paj-play");
            await kit.until("paused", async () => (await page.getAttribute(".paj-play", "aria-label")) === "Play");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "What it cost is said once, in the same line.",
          hold: 300,
          do: async (_page, kit) => {
            await kit.see(".ev-line .ev-say", /Voice made for (under a cent|\$\d+\.\d\d)\./);
          },
        },
        {
          say: "Under More, Change voice lets you hear samples, and pick another.",
          hold: 800,
          do: async (page, kit) => {
            await kit.tap(".ev-line .ev-more > summary");
            await kit.tap(".ev-line .ev-change");
            // The samples: the current voice first, then another to hear (the list comes from the Mac a moment later).
            const other = page.locator("#voice .ev-list li:not([hidden]) .voice").first();
            await other.waitFor();
            await other.evaluate((e) => e.scrollIntoView({ block: "center" }));
            await kit.see(other);
          },
        },
      ],
    },
  ],
});
