import { tutorial } from "./format.ts";
import { handwrittenText } from "./handwriting.ts";
import { madePage, regionsOn, seedTextSection } from "./seed.ts";
import { FIXED } from "./world.ts";

/** The page this tutorial shows (made in setup). */
let PAGE = "";
const TEXT = "The Cauchy–Schwarz inequality bounds an inner product by the product of the norms.";
const line = (scope: string) => scope + ' [data-speech="line"] .t';

export default tutorial({
  id: "speech",
  title: "Speech",
  summary: "Talk instead of typing: the words land in the box, names from your page spelled right.",
  device: "ipad",
  tryIt: { href: "/settings.html#speech-sect", label: "Open Speech in Settings" },
  poster: 4,
  async setup(page, kit) {
    PAGE = await madePage(kit, "Inner products");
    await seedTextSection(kit, PAGE, "sec-cs", { x: 140, y: 140, w: 480, h: 110 }, TEXT, handwrittenText("Cauchy-Schwarz: |u.v| <= |u| |v|", { x: 160, baseline: 200 }, 18).strokes);
    await kit.go("/?page=" + PAGE);
    await page.locator("#ink").waitFor();
  },
  steps: [
    {
      beats: [
        { say: "You can talk instead of typing." },
        {
          say: "Open the menu and tap Agent.",
          do: async (page, kit) => {
            await kit.menu();
            await kit.tap("#agent-open");
            await page.locator("#note-form").waitFor({ state: "visible" });
          },
        },
        {
          say: "It opens on Explain, to ask about your page.",
          do: async (_page, kit) => {
            await kit.see("#note-form");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Tap the microphone, and speak.",
          do: async (page, kit) => {
            await kit.tap('#note-form [data-speech="mic"]');
            await page.locator('#note-tutor [data-speech="line"][data-phase="listening"]').waitFor();
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "While it listens, one line says where your voice goes, and about what it costs.",
          hold: 600,
          do: async (page, kit) => {
            await kit.until("a second of listening", async () => ((await page.textContent(line("#note-tutor"))) ?? "").startsWith("Listening 0:01"));
            // The part that says where the voice goes and what it costs.
            await kit.see('#note-tutor [data-speech="where"]', "to Together");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Tap again to stop.",
          do: async (page, kit) => {
            await kit.tap('#note-form [data-speech="mic"]');
            await kit.until("the fixed words in the box", async () => (await page.inputValue("#note-q")) === FIXED);
          },
        },
        {
          say: "The words land in the box.",
          do: async (_page, kit) => {
            await kit.see("#note-q");
          },
        },
        { say: "Names from your page are spelled right.", hold: 600 },
      ],
    },
    {
      beats: [
        {
          say: "What it cost is said after, in the same line.",
          hold: 300,
          do: async (_page, kit) => {
            await kit.see(line("#note-tutor"), "cent");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "Text, on the tools, puts a text box on the page, and its mic listens.",
          do: async (page, kit) => {
            await kit.tap('#note-tutor [data-act="close-tutor"]');
            await page.locator("#note-tutor").waitFor({ state: "hidden" });
            await kit.tap("#pill-text");
            await page.locator("#new-text").waitFor({ state: "visible" });
            await kit.tap('.new-text [data-speech="mic"]');
            await page.locator('.new-text [data-speech="line"][data-phase="listening"]').waitFor();
            await kit.until("a second of listening", async () => ((await page.textContent(line(".new-text"))) ?? "").startsWith("Listening 0:01"));
          },
        },
        {
          say: "Stop it, and Save keeps the text on the page.",
          hold: 300,
          do: async (page, kit) => {
            await kit.tap('.new-text [data-speech="mic"]');
            await kit.until("the words in the text box", async () => (await page.inputValue("#new-text")) === FIXED);
            await kit.tap('.new-text button[type="submit"]');
            await page.locator("#new-text").waitFor({ state: "hidden" });
            await kit.until("the text block kept on the Mac", async () => (await regionsOn(kit, PAGE)).some((r) => (r as { result?: { text?: string } }).result?.text === FIXED));
            await page.waitForLoadState("networkidle");
          },
        },
      ],
    },
    {
      beats: [
        {
          say: "In Settings, Speech lists each way to listen, each with its price.",
          do: async (page, kit) => {
            await kit.go("/settings.html");
            await page.locator("#speech-listeners").waitFor();
            await page.locator("#speech-sect").evaluate((e) => e.scrollIntoView({ block: "start" }));
            await kit.see("#speech-listeners");
          },
        },
        {
          say: "Apple's dictation is free.",
          hold: 800,
          do: async (page, kit) => {
            await kit.see(page.locator("#speech-listeners").getByText("Apple dictation", { exact: true }));
          },
        },
      ],
    },
  ],
});
