import { tutorial } from "./format.ts";

export default tutorial({
  id: "settings",
  title: "Settings: models, speech, costs",
  summary: "Choose the model for each job, see each price, and what leaves this computer.",
  device: "ipad",
  poster: 3,
  async setup(page, kit) {
    await kit.go("/settings.html");
    await page.locator("h1").waitFor();
  },
  steps: [
    {
      say: "Settings says what Lära uses, and what it spends. Writing costs nothing.",
      do: async (_page, kit) => {
        await kit.see("h1");
        await kit.see("#work-sect");
      },
    },
    {
      say: "Under Models, you choose the model for each job. Each one shows its price, and today's spend.",
      hold: 500,
      do: async (page, kit) => {
        await page.locator("#models-list summary").first().waitFor();
        await page.locator("#models-sect").scrollIntoViewIfNeeded();
        await kit.see(page.locator("#models-list summary").first());
      },
    },
    {
      say: "Open a job to see where it runs. One plain line says what is sent, and where.",
      hold: 900,
      do: async (page, kit) => {
        const r = page.locator("#models-list summary").first();
        await kit.tap(r);
        await kit.see(page.locator("#models-list details[open] .body").first(), "goes");
      },
    },
    {
      say: "Change a choice, and it is saved for all your devices. Only on this device keeps it here.",
      hold: 500,
      do: async (page, kit) => {
        await kit.tap(page.getByRole("button", { name: "Ask Together sooner" }));
        await kit.see("#m-read-said", "Saved for all your devices.");
      },
    },
    {
      say: "Lära sends work only to providers from US and European companies. It refuses any other.",
      hold: 500,
      do: async (page, kit) => {
        await kit.see(page.locator("#models-list details[open] .body").first(), "Wafer");
      },
    },
    {
      say: "Speech has its own list: each way to listen, with its price for a minute.",
      hold: 800,
      do: async (page, kit) => {
        await page.locator("#speech-sect").scrollIntoViewIfNeeded();
        await kit.see("#speech-listeners");
      },
    },
  ],
});
