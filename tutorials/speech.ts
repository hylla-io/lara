import { tutorial } from "./format.ts";
import { moreOpen, regionsOn, seedTextSection } from "./seed.ts";
import { FIXED } from "./world.ts";

const PAGE = "speech";
const TEXT = "The Cauchy–Schwarz inequality bounds an inner product by the product of the norms.";
const line = (scope: string) => scope + ' [data-speech="line"] .t';

export default tutorial({
  id: "speech",
  title: "Speech",
  summary: "Talk instead of typing: the words land in the box, names from your page spelled right.",
  device: "ipad",
  tryIt: { href: "/settings.html#speech-sect", label: "Open Speech in Settings" },
  poster: 3,
  async setup(page, kit) {
    await seedTextSection(kit, PAGE, "sec-cs", { x: 140, y: 140, w: 420, h: 110 }, TEXT, [[160, 180], [300, 190], [520, 185]]);
    await kit.go("/?page=" + PAGE);
    await page.locator("#ink").waitFor();
  },
  steps: [
    {
      say: "You can talk instead of typing. Open the menu and tap Agent. It opens on Explain, to ask about your page.",
      do: async (page, kit) => {
        await kit.menu();
        await kit.tap("#agent-open");
        await page.locator("#note-form").waitFor({ state: "visible" });
      },
    },
    {
      say: "Tap the microphone, and speak.",
      do: async (page, kit) => {
        await kit.tap('#note-form [data-speech="mic"]');
        await page.locator('#note-tutor [data-speech="line"][data-phase="listening"]').waitFor();
      },
    },
    {
      say: "While it listens, one line says where your voice goes, and about what it costs.",
      hold: 600,
      do: async (page, kit) => {
        await kit.until("a second of listening", async () => ((await page.textContent(line("#note-tutor"))) ?? "").startsWith("Listening 0:01"));
        await kit.see(line("#note-tutor"), "Listening");
      },
    },
    {
      say: "Tap again to stop. The words land in the box. Names from your page are spelled right.",
      hold: 600,
      do: async (page, kit) => {
        await kit.tap('#note-form [data-speech="mic"]');
        await kit.until("the fixed words in the box", async () => (await page.inputValue("#note-q")) === FIXED);
        await kit.see("#note-q");
      },
    },
    {
      say: "What it cost is said after, in the same line.",
      do: async (_page, kit) => {
        await kit.see(line("#note-tutor"), "Cost");
        await kit.tap('#note-tutor [data-act="close-tutor"]');
      },
    },
    {
      say: "Dictate here, in the menu's More, puts a text box on the page and listens.",
      do: async (page, kit) => {
        await page.locator("#note-tutor").waitFor({ state: "hidden" });
        await moreOpen(kit);
        await kit.tap("#dictate-here");
        await page.locator('.new-text [data-speech="line"][data-phase="listening"]').waitFor();
        await kit.until("a second of listening", async () => ((await page.textContent(line(".new-text"))) ?? "").startsWith("Listening 0:01"));
        await kit.tap('.new-text [data-speech="mic"]');
        await kit.until("the words in the text box", async () => (await page.inputValue("#new-text")) === FIXED);
        await kit.tap('.new-text button[type="submit"]');
        await page.locator("#new-text").waitFor({ state: "hidden" });
        await kit.until("the text block kept on the Mac", async () => (await regionsOn(kit, PAGE)).some((r) => (r as { result?: { text?: string } }).result?.text === FIXED));
        await page.waitForLoadState("networkidle");
      },
    },
    {
      say: "In Settings, Speech lists each way to listen, each with its price. Apple's dictation is free.",
      hold: 800,
      do: async (page, kit) => {
        await kit.go("/settings.html");
        await page.locator("#speech-listeners").waitFor();
        await page.locator("#speech-sect").scrollIntoViewIfNeeded();
        await kit.see("#speech-listeners");
      },
    },
  ],
});
