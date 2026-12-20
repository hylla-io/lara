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
    await page.locator("#app").waitFor();
  },
  steps: [
    {
      say: "Explainers are short animated lessons. Here is one of the examples.",
      do: async (page, kit) => {
        await kit.go("/paj.html#scene-1");
        await page.locator(".paj-player svg").first().waitFor();
        await kit.see(".paj-player");
      },
    },
    {
      say: "Under the picture, one line offers a voice, with its price. Nothing is paid until you tap.",
      do: async (_page, kit) => {
        await kit.see(".ev-line .ev-add", /Add voice: af_heart, \$0\.\d+/);
      },
    },
    {
      say: "Tap Add voice. The voice is made, and what it cost is said once.",
      hold: 400,
      do: async (_page, kit) => {
        await kit.tap(".ev-line .ev-add");
        await kit.see(".ev-line .ev-say", /Voice made for \$0\.\d+\./);
      },
    },
    {
      say: "Now it is read aloud, and the captions move with the voice.",
      hold: 1500,
      do: async (page, kit) => {
        await kit.until("the narration playing", async () => page.evaluate(() => [...document.querySelectorAll("audio")].some((a) => !a.paused && a.currentTime > 0)));
        await kit.see(".paj-captions [aria-current=true]");
      },
    },
    {
      say: "Tap Pause any time. Change voice lets you hear samples, and pick another.",
      hold: 800,
      do: async (page, kit) => {
        await kit.tap(".paj-play");
        await kit.tap(".ev-line .ev-change");
        await kit.see(page.locator("#voice .ev-pin .voice").first());
      },
    },
  ],
});
