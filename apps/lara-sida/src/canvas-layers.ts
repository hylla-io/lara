/**
 * The canvas's layers as plain data. The committed ink is a bitmap drawn at one view; while the
 * view moves, the bitmap is moved by a CSS transform at once, and redrawn sharp when the hand
 * rests. This is that transform, and the live pieces as path text.
 */
import type { LivePiece } from "linje";
import type { View } from "lara-yta";

/** The CSS transform (origin 0 0) that shows a bitmap drawn at `from` as if drawn at `to`. */
export function layerTransform(from: View, to: View): { k: number; tx: number; ty: number } {
  const k = to.scale / from.scale;
  return { k, tx: (from.x - to.x) * to.scale, ty: (from.y - to.y) * to.scale };
}

export function transformCss(t: { k: number; tx: number; ty: number }): string {
  return t.k === 1 && t.tx === 0 && t.ty === 0 ? "" : "translate(" + t.tx.toFixed(2) + "px," + t.ty.toFixed(2) + "px) scale(" + t.k.toFixed(5) + ")";
}

/**
 * Whether a moved bitmap would leave too much of the screen blank or blurred to wait for the rest:
 * moved by more than a quarter of the screen, or scaled by more than a quarter either way.
 */
export function transformFarOff(t: { k: number; tx: number; ty: number }, size: { readonly width: number; readonly height: number }): boolean {
  return Math.abs(t.tx) > size.width / 4 || Math.abs(t.ty) > size.height / 4 || t.k > 1.25 || t.k < 0.8;
}

/** Whether a piece holds any ink to fill. */
export function pieceEmpty(p: LivePiece): boolean {
  return p.discs.length === 0 && p.quads.length === 0;
}
