# Air Drawing App Implementation Plan

## Problem and approach

Build the browser app described in `/workspaces/music-handler/PROMPT.md`: a camera-backed hand-tracking experience that recognizes an index-finger draw gesture, renders persistent strokes on a mirrored canvas, and provides basic drawing controls and PNG export.

The repository is currently a minimal static app. It has no package manager, build script, test suite, or existing source structure, so the implementation should remain a no-build vanilla HTML/CSS/JavaScript app.

## 1. Page structure

- Replace `/workspaces/music-handler/index.html` with a responsive app shell.
- Add `/workspaces/music-handler/styles.css` for the camera viewport and controls.
- Keep `/workspaces/music-handler/index.js` as the application entry point.
- Include loading, camera, model, hand, and FPS status.

## 2. Dependencies and initialization

- Load OpenCV.js through a browser script and load MediaPipe Hand Landmarker through a browser module.
- Wait for the hand model and OpenCV runtime before enabling camera start.
- Request a 640x480 webcam stream from a secure origin.
- Release all tracks and reset tracking state on stop.

## 3. Detection and drawing

- Mirror the live preview consistently with coordinate mapping.
- Track landmark `8` for the fingertip and landmarks `4` and `8` for pinch detection.
- Apply EMA smoothing and reset it when tracking or gesture state is lost.
- Support pinch or extended-index draw modes plus pen-up mode.
- Reset the previous point on hand loss or mode changes to prevent teleport lines.

## 4. Stroke tools

- Keep a persistent separate ink canvas.
- Store complete strokes so undo removes the last stroke.
- Support clear, color, thickness, smoothing, pen-up, and PNG export.
- Export the composite live frame plus ink or export transparent ink-only.

## 5. Fallback and safeguards

- Keep MediaPipe primary.
- Provide an explicitly lighting-sensitive OpenCV skin-mask fallback.
- Drop stale inference frames and cap the preview resolution.
- Safely manage media tracks and temporary WASM resources.

## 6. Verification

- Test 0, 1, and 2 hands and transitions into/out of the frame.
- Test Start -> Stop -> Start and camera/model error states.
- Test mirrored alignment and all draw/hover/pen-up transitions.
- Test undo, clear, thickness, smoothing, and both PNG export modes.
