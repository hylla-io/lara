# What a native host must pass in

The ink page runs in WKWebView or Safari on iPadOS. Pointer Events give it pressure, tiltX and
tiltY, altitudeAngle and azimuthAngle (Safari 18.2 and later), twist, hover moves with
`buttons` 0, getCoalescedEvents (secure contexts only) and getPredictedEvents (Safari 18.2 and
later). linje reads all of these. The list below is what the page cannot get from the browser.
A host that wraps the page passes each one in, through the existing Pencil bridge event.

Sources checked on 2026-12-18: the W3C Pointer Events draft (twist; pressure 0 with no buttons;
`[SecureContext]` on getCoalescedEvents only; no hover-distance attribute), MDN and its
browser-compat data (Safari versions above), the WebKit blog "WebKit Features in Safari 18.2",
and WebKit bug 296943 (barrel roll is not exposed; twist reads 0 on iPadOS 26.4.1 with a Pencil
Pro; Safari already sends hover events). The UIKit names below are from memory of the iPadOS 17.5
SDK and were not checked again: check each one before use.

## Pass in

- **Double tap.** From `UIPencilInteraction`: the tap, and the user's preferred action
  (`UIPencilInteraction.preferredTapAction`: switch eraser, switch previous, show colour
  palette, show ink attributes, run a shortcut, ignore). The page maps the action through
  `afterPencilTap`. Send `ignore` as well, so the page does nothing.
- **Squeeze (Pencil Pro).** From `UIPencilInteraction`: the squeeze phase (began, changed,
  ended, cancelled) and `preferredSqueezeAction`.
- **The pose during a squeeze.** `UIPencilHoverPose` on the squeeze: location in page
  coordinates, altitude, azimuth, roll angle and z offset. A palette opens where the Pencil hovers.
- **Hover distance.** `UIHoverGestureRecognizer.zOffset` (0 at the glass, 1 at the edge of
  hover range). The browser exposes hover position and angles, but not height.
- **Barrel roll.** The Pencil Pro's `rollAngle` (from `UITouch` and `UIPencilHoverPose`),
  in degrees 0..360, while WebKit reports twist as 0. linje stores it in the sample's `twist`
  channel (stroke format version 2).
- **Haptic feedback on snap.** When linje reports `onSnap`, the page asks the host to tap the
  Pencil Pro: `UICanvasFeedbackGenerator`, alignment feedback at the snap point. Do the same for
  a constrained adjust that lands on a new 15 degree step.
- **Turn off the system's gestures on the writing surface.**
  - Scribble: the system turns handwriting into text in fields. Turn it off over the canvas
    (`UIScribbleInteraction` delegate `scribbleInteraction(_:shouldBeginAt:)` returns false,
    or `UIIndirectScribbleInteraction` is not added).
  - Long press and hold: text selection, the callout, link previews and drag. The page sets
    `touch-action: none`; the host also turns off the web view's long-press, link preview
    (`allowsLinkPreview = false`) and drag interactions over the canvas. Otherwise a held Pencil
    starts a selection when hold-to-clean-up should start.
  - The system's own Pencil gestures: corner swipes for a screenshot or Quick Note. These are the
    user's settings. Report them; do not change them.
- **Low-latency drawing.** Native canvases (PencilKit, or Metal drawn per frame with
  `UIEvent.predictedTouches(for:)`) keep ink closer to the tip than a web view can. For ink that stays under the Pencil tip, the host draws
  the live stroke natively from predicted touches over the web view, and the page draws the
  finished stroke. Predicted points are never stored.
- **Coalesced points over plain http.** getCoalescedEvents needs a secure context. Over plain
  http (Tailscale with no certificate) the page sees one reading per pointermove, fewer than the
  Pencil sends.
  Either serve the page over https, or let the host pass in `UIEvent.coalescedTouches(for:)`.
- **Which Pencil.** The model (first generation, second generation, USB-C, Pro) decides which
  features exist (hover, squeeze, roll, haptics). Pointer Events do not say. The host passes the
  model in, so the page shows only the settings that work.
