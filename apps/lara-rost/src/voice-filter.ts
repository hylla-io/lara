/**
 * The voice list both pages share: one compact row per voice, the filter chips over it, and the plain-script
 * functions that hide rows, count them and pin the chosen voice above the list. The functions are plain script (no
 * imports, nothing typed inside their bodies), so the chooser's page script carries their source as text and the make
 * page's bundle imports them.
 *
 * Each voice is in the page once. The pinned voice (the person's own) sits above the list and is never hidden; the
 * list below holds every other voice, and a chip shows one group of it. The page opens on the recommended voices.
 */

export type FilterKey = "rec" | "en-us" | "en-gb" | "other" | "mac" | "all";

/** The chips, in order; the first is on when the page opens. Australian, Irish and other English accents sit under "other". */
export const FILTERS: readonly { readonly key: FilterKey; readonly label: string; readonly more?: string }[] = [
  { key: "rec", label: "Recommended" },
  { key: "en-us", label: "US English" },
  { key: "en-gb", label: "UK English" },
  { key: "other", label: "Other", more: " accents and languages" },
  { key: "mac", label: "This Mac" },
  { key: "all", label: "All" },
];

export const FIRST_FILTER: FilterKey = "rec";

/** At most this many recommended voices are shown on open. */
export const MAX_RECOMMENDED = 9;

/** The chips a voice answers to besides All, as the space-separated value of its row's data-filter. */
export function filterKeys(provider: string, language: string, recommended = false): string {
  const lang = language.toLowerCase().replace("-", "_");
  const keys: string[] = [lang === "en" || lang === "en_us" ? "en-us" : lang === "en_gb" ? "en-gb" : "other"];
  if (provider === "mac") keys.push("mac");
  if (recommended) keys.push("rec");
  return keys.join(" ");
}

/** True when a row with this data-filter value is shown under the chip. */
export function rowShown(filter: string, key: string): boolean {
  return key === "all" || (" " + filter + " ").indexOf(" " + key + " ") >= 0;
}

/** How many voices each chip shows, from the rows' data-filter values. */
export function filterCounts(values: readonly string[]): Record<FilterKey, number> {
  const counts = {} as Record<FilterKey, number>;
  for (const f of FILTERS) counts[f.key] = values.filter((v) => rowShown(v, f.key)).length;
  return counts;
}

/**
 * Shows the list's rows the chip names and hides the rest. Touches nothing else: not the scroll position, not the
 * player, not focus. Called on the list only, so the pinned voice above it is never hidden.
 */
export function applyVoiceFilter(list: ParentNode, key: string): void {
  var rows = list.querySelectorAll(".v-row");
  for (var i = 0; i < rows.length; i += 1) {
    var row = rows[i] as HTMLElement;
    var f = " " + (row.getAttribute("data-filter") || "") + " ";
    row.hidden = !(key === "all" || f.indexOf(" " + key + " ") >= 0);
  }
}

/** Writes each chip's count (its span[data-count]) from the rows now in the list, so a count is always what it shows. */
export function showCounts(chips: ParentNode, list: ParentNode): void {
  var rows = list.querySelectorAll(".v-row");
  var spans = chips.querySelectorAll("[data-count]");
  for (var i = 0; i < spans.length; i += 1) {
    var key = spans[i]!.getAttribute("data-count") || "";
    var n = 0;
    for (var j = 0; j < rows.length; j += 1) {
      var f = " " + (rows[j]!.getAttribute("data-filter") || "") + " ";
      if (key === "all" || f.indexOf(" " + key + " ") >= 0) n += 1;
    }
    spans[i]!.textContent = String(n);
    // A chip that would show nothing is not offered (with the Mac's own voices off, "This Mac" is empty).
    var chip = typeof spans[i]!.closest === "function" ? spans[i]!.closest("button") : null;
    if (chip) (chip as HTMLElement).hidden = n === 0;
  }
}

/**
 * Pins one voice above the list: the row now pinned goes back into the list at its place (data-order), and the
 * voice's row moves from the list to the pin. Each voice stays in the page once. Returns the pinned row, or null.
 */
export function pinVoice(pin: Element, list: Element, voice: string): Element | null {
  var old = pin.querySelectorAll(".v-row");
  for (var i = 0; i < old.length; i += 1) {
    var back = old[i]!;
    var order = Number(back.getAttribute("data-order"));
    var rows = list.querySelectorAll(".v-row");
    var before = null;
    for (var j = 0; j < rows.length; j += 1) {
      if (Number(rows[j]!.getAttribute("data-order")) > order) {
        before = rows[j]!;
        break;
      }
    }
    if (before) list.insertBefore(back, before);
    else list.appendChild(back);
  }
  var all = list.querySelectorAll(".v-row");
  var row = null;
  for (var k = 0; k < all.length; k += 1) if (all[k]!.getAttribute("data-voice") === voice) row = all[k]!;
  if (row) {
    (row as HTMLElement).hidden = false;
    pin.appendChild(row);
  }
  return row;
}

/** The chip row's markup; the page's script wires the buttons. Counts are filled in by the page when known. */
export function filterChips(counts: Record<FilterKey, number> | null): string {
  const chips = FILTERS.map(
    (f) =>
      `<button type="button" class="h-chip" data-filter-key="${f.key}"${counts !== null && counts[f.key] === 0 ? " hidden" : ""} aria-pressed="${f.key === FIRST_FILTER ? "true" : "false"}">${f.label}${f.more === undefined ? "" : `<span class="h-sr">${f.more}</span>`}<span class="h-chip-n" data-count="${f.key}">${counts === null ? "" : counts[f.key]}</span></button>`,
  ).join("");
  return `<div class="h-chips filters" role="group" aria-label="Show voices">${chips}</div>`;
}

/** The voice list's styles: one compact row per voice at every width, name and details left, price and buttons right. */
export const VOICE_LIST_CSS = `
.v-list { margin-top: 12px; }
.v-pin { border-top: 0; }
.v-row { flex-wrap: nowrap; gap: 10px; min-height: 56px; max-height: 64px; padding: 6px 4px 6px 8px; }
.v-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; }
.v-name, .v-meta { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.v-name { font-weight: 650; }
.v-meta { font-size: 13px; line-height: 1.3; color: var(--ink-3); }
.v-price { flex: none; font-size: 14px; color: var(--ink-2); font-variant-numeric: tabular-nums; text-align: right; }
.v-act { flex: none; display: flex; gap: 6px; }
.v-act .h-btn { padding: 0 12px; }
.filters { margin-top: 12px; }
@media (max-width: 599px) {
  .v-row { gap: 8px; padding-left: 4px; }
  .v-act .h-btn { padding: 0 10px; }
  .v-act { gap: 4px; }
  .v-meta, .v-price { font-size: 13px; }
  .filters .h-chip { padding: 0 12px; }
}
`;
