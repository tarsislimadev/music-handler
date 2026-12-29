# Copilot instructions

## Project overview

This is a static, no-build browser application for air drawing. It uses:

- `index.html` for the app shell, control elements, canvas layers, and CDN scripts
- `styles.css` for the responsive toolbar and 4:3 layered viewport
- `index.js` for camera access, MediaPipe/OpenCV initialization, gesture processing, stroke state, canvas rendering, and PNG export
- `PLAN.md` and `PROMPT.md` for the original implementation plan and product requirements

The page has no package manager or application framework. MediaPipe Tasks Vision and OpenCV.js are loaded from CDNs rather than installed as local dependencies.

## Run and validate

Serve the repository over localhost or HTTPS because browser camera access requires a secure context:

```bash
cd /workspaces/music-handler
python3 -m http.server 4173
```

Then open `http://localhost:4173/`.

There is currently no package script, build step, automated test suite, or linter.

For a syntax-only JavaScript check:

```bash
node --check /workspaces/music-handler/index.js
```

Validation is browser-based. Check Start/Stop/Start camera behavior, 0/1/2 hands entering and leaving the frame, pinch and extended-index modes, pen-up mode, mirrored alignment, smoothing, undo/clear, and both PNG exports. Also verify camera-denied and model-loading failures, because these are handled with status text and console errors.

## Architecture and state

- `live-canvas` is the only display canvas for the mirrored webcam frame and MediaPipe hand overlay.
- `ink-canvas` is a persistent transparent 640x480 stroke layer.
- `video` is the hidden source element for `getUserMedia`.
- The main loop is `processFrame(timestamp)`/`requestAnimationFrame`; set `inferenceInFlight` prevents overlapping MediaPipe detections.
- `strokes` is the source of truth for undo and redraw. Each stroke stores `color`, `width`, and an array of points.
- `activeStroke` is the current gesture stroke; `previousPoint` is used for segment drawing and EMA smoothing.
- `previousGesture` separates gesture transitions so switching hover/draw or modes does not connect unrelated strokes.
- Stop/start lifecycle code must stop every `MediaStreamTrack`, cancel the animation frame, clear the live canvas, and reset gesture state.

## Gesture and coordinate conventions

- Canvas dimensions are fixed at 640x480. Keep new geometry and drawing logic aligned to `WIDTH` and `HEIGHT`.
- MediaPipe normalized landmark coordinates are mirrored before use: `x = (1 - landmark.x) * WIDTH`, `y = landmark.y * HEIGHT`.
- Index fingertip landmark `8` is the primary cursor; thumb landmark `4` and index landmark `8` define pinch mode.
- Pinch mode is drawing below 48 pixels of thumb/index distance. The extended-index mode compares the wrist-to-tip and folded index-joint distances.
- If smoothing is enabled, use the existing EMA behavior rather than mutating `previousPoint` in unrelated code paths.
- Reset `previousPoint`, `activeStroke`, and `previousGesture` when tracking is lost or a mode/gesture setting changes. This prevents jump lines across the canvas.
- The first point of a stroke is rendered as a dot by `redrawInk`; subsequent points are drawn as line segments.

## Rendering and media conventions

- Add or alter UI element bindings in `index.html`, then keep their DOM lookups and event wiring in `index.js`.
- Preserve the three visual layers: hidden video source, mirrored live/overlay canvas, and transparent ink canvas.
- Keep `liveCtx.clearRect(...)` before redrawing each mirrored frame and overlay.
- Keep stroke operations independent of the live frame so undo and clear can redraw the persistent ink layer.
- Composite exports combine `live-canvas` plus `ink-canvas`; ink-only exports use `ink-canvas.toDataURL("image/png")`.
- The OpenCV fallback is lighting-sensitive and uses a small 160x120 mirrored buffer. Only treat it as a fallback; MediaPipe remains the primary detector.
- Delete OpenCV `cv.Mat` instances in `try/finally`, following `findFallbackPoint`, to avoid WASM memory leaks.

## CDN and external assets

When changing dependencies, retain the CDN-loaded initialization flow or update all of the following consistently:

- MediaPipe package and WASM paths in `initialize()`
- MediaPipe model asset path
- OpenCV script in `index.html`
- OpenCV readiness handling in `cvReady`

External network access is required for MediaPipe and OpenCV assets, and MediaPipe initialization currently waits for the OpenCV runtime too.
