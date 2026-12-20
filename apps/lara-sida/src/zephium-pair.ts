/**
 * Settings › Lära in ro: one button makes a pairing link for ro on this device (POST /api/pair),
 * and shows it as a tap that opens ro (on iPhone and iPad, where ro registers the link), a copy for
 * its Settings › Applets, and a QR code for another device. (ro was called Zephium; ids keep that.) The link holds a device's secret: it lives
 * only in this module's memory and the shown elements, and is cleared after LINK_SHOWN_MS, on Done,
 * or when the page goes away. It is never put in storage, the address, or the console.
 * Below, closed: the paired devices, each with Remove. Inside ro the section says only that.
 */
import { el, must } from "./dom.ts";
import { qrSvg } from "./qr.ts";
import { inApplet, send } from "./transport.ts";
import {
  ADD_WORDS, API_DEVICES, API_PAIR, cleanLabel, defaultLabel, deviceKind, deviceLine, deviceNames, GONE_WORDS, INSIDE_WORDS, LINK_SHOWN_MS, linkOf, PAIR_HEADER, pairedDevices,
  type PairedDevice, pairFailedWords, QR_LABEL, tapOpensZephium, whereWords,
} from "./zephium-pair-data.ts";

async function call(method: "GET" | "POST", path: string, body?: unknown): Promise<{ status: number | null; body: unknown }> {
  try {
    const res = await send(path, {
      method,
      cache: "no-store",
      ...(method === "POST" ? { headers: { "Content-Type": "application/json", [PAIR_HEADER]: "1" }, body: JSON.stringify(body ?? {}) } : {}),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  } catch {
    return { status: null, body: null };
  }
}

export function mountZephiumPair(): void {
  const inside = must<HTMLElement>("#zephium-inside");
  const browser = must<HTMLElement>("#zephium-browser");
  if (inApplet()) {
    inside.textContent = INSIDE_WORDS;
    inside.hidden = false;
    browser.hidden = true;
    return;
  }
  const add = must<HTMLButtonElement>("#zephium-add");
  const form = must<HTMLFormElement>("#zephium-name-form");
  const name = must<HTMLInputElement>("#zephium-name");
  const make = must<HTMLButtonElement>("#zephium-make");
  const cancel = must<HTMLButtonElement>("#zephium-cancel");
  const made = must<HTMLElement>("#zephium-made");
  const open = must<HTMLAnchorElement>("#zephium-open");
  const copy = must<HTMLButtonElement>("#zephium-copy");
  const copied = must<HTMLInputElement>("#zephium-link-text");
  const copiedBox = must<HTMLElement>("#zephium-link-box");
  const qrToggle = must<HTMLButtonElement>("#zephium-qr-toggle");
  const qr = must<HTMLElement>("#zephium-qr");
  const done = must<HTMLButtonElement>("#zephium-done");
  const said = must<HTMLElement>("#zephium-said");
  const devices = must<HTMLDetailsElement>("#zephium-devices");
  const list = must<HTMLUListElement>("#zephium-list");
  const listSaid = must<HTMLElement>("#zephium-list-said");
  const where = must<HTMLElement>("#zephium-where");

  add.textContent = ADD_WORDS;
  const kind = deviceKind(navigator);
  const taps = tapOpensZephium(kind);
  where.textContent = whereWords(kind);
  let link: string | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  /** Drops the link from memory and from every element that showed it. */
  const clear = (words: string): void => {
    link = null;
    if (timer !== null) clearTimeout(timer);
    timer = null;
    open.removeAttribute("href");
    copied.value = "";
    copiedBox.hidden = true;
    qr.replaceChildren();
    qr.hidden = true;
    qrToggle.setAttribute("aria-expanded", "false");
    made.hidden = true;
    form.hidden = true;
    add.hidden = false;
    said.textContent = words;
  };

  add.addEventListener("click", () => {
    said.textContent = "";
    name.value = defaultLabel(kind);
    add.hidden = true;
    form.hidden = false;
    name.focus();
    name.select();
  });
  cancel.addEventListener("click", () => {
    clear("");
    add.focus();
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const label = cleanLabel(name.value);
    if (label === null) {
      said.textContent = "A name is 1 to 64 characters.";
      name.focus();
      return;
    }
    make.disabled = true;
    said.textContent = "Making the link…";
    const answer = await call("POST", API_PAIR, { label });
    make.disabled = false;
    const got = answer.status === 200 ? linkOf(answer.body) : null;
    if (got === null) {
      said.textContent = pairFailedWords(answer.status, answer.body);
      return;
    }
    link = got;
    form.hidden = true;
    open.hidden = !taps;
    if (taps) open.href = got;
    // One primary action: the tap where it opens ro, else the copy.
    copy.className = taps ? "btn lg" : "btn primary lg";
    made.hidden = false;
    // The buttons are the link; the line under them says what to do once, and the warning says how long it stays.
    said.textContent = "";
    timer = setTimeout(() => clear(GONE_WORDS), LINK_SHOWN_MS);
    (taps ? open : copy).focus();
    if (devices.open) void loadDevices();
  });

  copy.addEventListener("click", async () => {
    if (link === null) return;
    try {
      await navigator.clipboard.writeText(link);
      said.textContent = "Copied.";
    } catch {
      // Without the clipboard, the link is put in a field, selected, for the person to copy.
      copied.value = link;
      copiedBox.hidden = false;
      copied.focus();
      copied.select();
      said.textContent = "Copying did not work here. The link is selected: copy it from the field.";
    }
  });

  qrToggle.addEventListener("click", () => {
    if (link === null) return;
    const show = qr.hidden;
    if (show) qr.innerHTML = qrSvg(link, { label: QR_LABEL });
    else qr.replaceChildren();
    qr.hidden = !show;
    qrToggle.setAttribute("aria-expanded", String(show));
    qrToggle.textContent = show ? "Hide the code" : "Show a code for another device";
  });

  done.addEventListener("click", () => {
    clear("");
    add.focus();
  });
  addEventListener("pagehide", () => clear(""));

  // ---- paired devices ----------------------------------------------------------------------------

  const row = (d: PairedDevice, shown: string): HTMLLIElement => {
    const remove = el("button", { class: "btn", text: "Remove", attrs: { type: "button", "aria-label": "Remove " + shown } });
    const end = el("span", { class: "btns" }, [remove]);
    const li = el("li", { class: "row" }, [el("span", { class: "t" }, [el("b", { text: shown }), el("span", { text: deviceLine(d, Date.now()) })]), end]);
    remove.addEventListener("click", () => {
      const ask = el("span", { class: "small", text: "Remove " + shown + "? ro there stops reaching Lära." });
      const yes = el("button", { class: "btn primary", text: "Remove", attrs: { type: "button" } });
      const no = el("button", { class: "btn quiet", text: "Keep", attrs: { type: "button" } });
      end.replaceChildren(ask, yes, no);
      no.focus();
      no.addEventListener("click", () => {
        end.replaceChildren(remove);
        remove.focus();
      });
      yes.addEventListener("click", async () => {
        yes.disabled = true;
        const answer = await call("POST", API_DEVICES + "/" + encodeURIComponent(d.id) + "/revoke");
        if (answer.status !== 200) {
          yes.disabled = false;
          listSaid.textContent = answer.status === null ? "Lära on your Mac is not answering. Try again." : "That was not removed. Try again.";
          return;
        }
        listSaid.textContent = "Removed " + shown + ".";
        await loadDevices();
        devices.querySelector<HTMLElement>("summary")?.focus();
      });
    });
    return li;
  };

  async function loadDevices(): Promise<void> {
    const answer = await call("GET", API_DEVICES);
    if (answer.status !== 200) {
      list.replaceChildren();
      listSaid.textContent = answer.status === null ? "Lära on your Mac is not answering." : "The list did not load. Close and open it again.";
      return;
    }
    const paired = pairedDevices(answer.body);
    const names = deviceNames(paired);
    list.replaceChildren(...paired.map((d) => row(d, names.get(d.id) ?? d.label)));
    list.hidden = paired.length === 0;
    if (paired.length === 0) listSaid.textContent = "No devices are paired.";
    else if (!listSaid.textContent?.startsWith("Removed")) listSaid.textContent = "";
  }

  devices.addEventListener("toggle", () => {
    if (devices.open) void loadDevices();
    else listSaid.textContent = "";
  });
}
