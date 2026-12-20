/**
 * Converting a marked section on this device, with the Mac off: the picture the page drew (the same
 * one it sends the Mac) is read through the device's reader model with the Mac's prompts, schema and
 * repair round (lara-delat reading.ts), and the outcome is written into the host's log as the same
 * canvas.region.state entries the Mac writes: "converting" with the picture, then "converted" with
 * the result, by "reader" and the model named, or "failed" with plain words. Lean's check is the
 * Mac's: a Lean reading stays "not-run" until the Mac is back, which checks it then (ink-page.ts).
 */
import { BUSY_PROGRESS, deviceResult, type ReaderModel, readRegion, type RegionResult, type Want } from "lara-delat";
import type { Json } from "lara-delat";
import { hostCapSentence } from "./device-settings.ts";

export interface DeviceConvertDeps {
  readonly model: ReaderModel;
  /** One log entry, checked as the Mac checks it (LogBoard.append). */
  readonly append: (kind: string, payload: Json) => Promise<unknown>;
  readonly putBlob: (bytes: Uint8Array) => Promise<{ readonly hash: string; readonly size: number }>;
  readonly signal?: AbortSignal;
}

export interface DeviceConvertJob {
  readonly page: string;
  readonly region: string;
  readonly want: Want;
  readonly png: Uint8Array;
  readonly width: number;
  readonly height: number;
  /** The section's strokes to hide once it is converted, when the person keeps no ink after converting. */
  readonly hideStrokes?: readonly string[];
  /** A text reading in ordinary case for a person who writes in all caps (handstil foldCapsFromInk over the section's ink). */
  readonly foldText?: (text: string) => string;
}

export type DeviceConvertOutcome = { readonly ok: true; readonly result: RegionResult; readonly model: string | null; readonly via?: string; readonly cost?: number } | { readonly ok: false; readonly error: string };

export const TOO_LARGE = "the reader's answer is too large to keep; mark a smaller region";

function base64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** A text reading through the all-caps fold, when there is one; any other kind as it is. */
export function foldedResult(result: RegionResult, fold: ((text: string) => string) | undefined): RegionResult {
  if (fold === undefined || result.kind !== "text" || typeof result.text !== "string") return result;
  try {
    return { ...result, text: fold(result.text) };
  } catch {
    return result;
  }
}

/** Runs one conversion to its end; never throws for the model's sake (a log that refuses an entry does throw). */
export async function convertOnDevice(deps: DeviceConvertDeps, job: DeviceConvertJob): Promise<DeviceConvertOutcome> {
  const blob = await deps.putBlob(job.png);
  const image = { blob: blob.hash, width: job.width, height: job.height };
  const base = { v: 1, page: job.page, region: job.region };
  await deps.append("canvas.region.state", { ...base, state: "converting", want: job.want, image });
  let outcome: DeviceConvertOutcome;
  if (job.want === "image") outcome = { ok: true, result: { kind: "image" }, model: null };
  else {
    // Zephium's fixed sentence for a connection over its daily cap is shown as it is, not in the reader's words.
    let overCap: string | null = null;
    const model: ReaderModel = {
      complete: async (request) => {
        try {
          return await deps.model.complete(request);
        } catch (e) {
          overCap = hostCapSentence(e instanceof Error ? e.message : "") ?? overCap;
          throw e;
        }
      },
    };
    // A busy service is tried again (device-models.ts): the section says so while it waits, once.
    let told = false;
    const onRetry = (): void => {
      if (told) return;
      told = true;
      void deps.append("canvas.region.state", { ...base, state: "converting", want: job.want, image, progress: BUSY_PROGRESS }).catch(() => undefined);
    };
    const read = await readRegion({ model, want: job.want, base64: base64(job.png), onRetry, ...(deps.signal ? { signal: deps.signal } : {}) });
    outcome = read.ok
      ? {
          ok: true,
          result: foldedResult(deviceResult(read.reading), job.foldText),
          model: read.model !== "" ? read.model.slice(0, 200) : null,
          ...(read.provider !== undefined ? { via: read.provider.slice(0, 64) } : {}),
          ...(read.costUsd !== undefined && read.costUsd <= 10 ? { cost: read.costUsd } : {}),
        }
      : { ok: false, error: overCap ?? read.error };
  }
  if (!outcome.ok) {
    await deps.append("canvas.region.state", { ...base, state: "failed", error: outcome.error });
    return outcome;
  }
  try {
    await deps.append("canvas.region.state", { ...base, state: "converted", result: outcome.result as unknown as Json, by: "reader", ...(outcome.model !== null ? { model: outcome.model } : {}), ...(outcome.via !== undefined ? { via: outcome.via } : {}), ...(outcome.cost !== undefined ? { cost: outcome.cost } : {}) });
  } catch {
    // Too large for one entry (256 KB), as the Mac refuses it too.
    await deps.append("canvas.region.state", { ...base, state: "failed", error: TOO_LARGE });
    return { ok: false, error: TOO_LARGE };
  }
  if (job.hideStrokes !== undefined && job.hideStrokes.length > 0) await deps.append("stroke.hide", { v: 1, page: job.page, ids: [...job.hideStrokes] });
  return outcome;
}

/** Where the Lean readings made on this device wait for the Mac's check. */
export const LEAN_WAITING_KEY = "lara.device.leanWaiting";

export interface LeanWaiting {
  readonly page: string;
  readonly region: string;
}

export function readLeanWaiting(text: string | null): LeanWaiting[] {
  try {
    const v = JSON.parse(text ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((w): w is LeanWaiting => typeof w === "object" && w !== null && typeof w.page === "string" && typeof w.region === "string").slice(0, 200) : [];
  } catch {
    return [];
  }
}

export function addLeanWaiting(list: readonly LeanWaiting[], w: LeanWaiting): LeanWaiting[] {
  return [...list.filter((x) => !(x.page === w.page && x.region === w.region)), w].slice(-200);
}
