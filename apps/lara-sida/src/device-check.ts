/**
 * The reader's self-check with the Mac off: "Test" in Settings › When the Mac is off reads the built-in picture
 * ("2+2=4", none of the person's writing) through this device's reader (device-models.ts: the chosen connection,
 * the providers in order, thinking off, asked again when out of room), and lists each call (reader-check-view.ts).
 */
import { type CheckCall, runReaderCheck } from "lara-delat";
import { appletParts } from "./applet-boot.ts";
import { type DeviceHost, deviceModel, deviceState } from "./device-models.ts";
import type { CheckView } from "./reader-check-data.ts";
import { parseCheck } from "./reader-check-data.ts";
import { readCheckBox } from "./reader-check-view.ts";

/** Runs the check on this device; plain words when it cannot run. */
export async function deviceReadCheck(host: DeviceHost, events: Parameters<typeof deviceModel>[1]["events"]): Promise<CheckView | string> {
  const state = await deviceState(host);
  if (state.kind !== "ready") return "Choose a connection first; nothing was tested.";
  const calls: CheckCall[] = [];
  const model = deviceModel("read", { host, events, connection: state.connection, settings: state.settings, onCall: (s) => calls.push(s) });
  const result = await runReaderCheck({ model, calls });
  return parseCheck(result) ?? "The test did not finish. Try again.";
}

/** Mounts the Test box into its place; it does nothing outside ro. */
export function mountDeviceCheck(place: HTMLElement): void {
  place.replaceChildren(
    readCheckBox("away-read", async () => {
      const applet = appletParts();
      if (applet === null) return "This works inside ro only.";
      return deviceReadCheck(applet.host as unknown as DeviceHost, globalThis as unknown as Parameters<typeof deviceModel>[1]["events"]);
    }),
  );
}
