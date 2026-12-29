A practical web app for hand detection and air-drawing is best built as a **hybrid pipeline**: use a dedicated hand-landmark tracker (such as MediaPipe Hands / Hand Landmarker) for reliable detection and fingertip coordinates, and use **OpenCV.js** for image preprocessing, optional contour/mask experiments, and stroke rendering onto a `<canvas>`. Pure OpenCV.js has no built-in general-purpose hand-pose model, so relying on classical color/skin segmentation alone breaks quickly under lighting changes or cluttered backgrounds.

---

## 1. Architecture & Page Layout

Keep the video capture, landmark tracking, and stroke layer decoupled so strokes stay crisp and don't get wiped every frame:

* **Capture layer (`<video autoplay playsinline muted>`)**: Pulls the mirrored webcam stream via `navigator.mediaDevices.getUserMedia` (HTTPS or `localhost` required).
* **Detection layer (MediaPipe Hand Landmarker)**: Outputs 21 normalized `(x, y, z)` landmarks per hand in real time, notably index tip (`8`), thumb tip (`4`), and wrist (`0`).
* **Processing & overlay layer (OpenCV.js + layered canvases)**:
  * A **live canvas** renders the mirrored video frame, skeleton debug lines, and cursor indicator.
  * A **persistent ink canvas** (or `cv.Mat` stroke buffer) accumulates drawn segments via `cv.line` or Canvas 2D `lineTo` so you can undo, clear, or export PNGs independently.
* **Controls bar**: Start/Stop camera, color/thickness picker, smoothing toggle, **Pen Up / Gesture Mode**, Undo, Clear, and Save PNG.

---

## 2. Phased Development Plan

### Phase 1: Bootstrap & WASM Readiness
* Serve over HTTPS or `http://localhost` with a clean single-page layout (`index.html`, `app.js`, `styles.css`).
* Gate the **Start Camera** button until both `cv.Mat` is initialized (`onRuntimeInitialized`) and the hand tracker model finishes loading.
* Mirror frames horizontally before tracking so left/right motion matches user expectation.

### Phase 2: Hand Detection & Coordinate Mapping
* Run detection inside a `requestAnimationFrame` loop, skipping frames if the previous inference is still in flight (prevents queue buildup).
* Convert normalized landmark coordinates `(lm.x * width, lm.y * height)` into canvas pixels, clamping to bounds.
* Add a **confidence & visibility guard**: reset `prevPoint = null` when no hand is detected or when tracking drops, avoiding stray jump lines across the screen.

### Phase 3: Drawing State Machine & Smoothing
* **Stabilize jitter**: Apply an Exponential Moving Average (EMA) filter to the index fingertip before drawing.
* **Define explicit gestures**:
  * *Draw*: Index finger extended (or pinch distance between thumb tip and index tip below a threshold).
  * *Hover / Move*: Open palm or two fingers up—moves cursor without committing ink.
  * *Erase / Clear*: Optional fist or UI button.
* **Render lines**: Either draw segments directly on the persistent ink canvas or maintain a `cv.Mat` (`CV_8UC4`) and call `cv.line(strokeMat, pt1, pt2, rgba, thickness)`, compositing over the frame with `cv.addWeighted` / `ctx.drawImage`.

### Phase 4: Polish, Memory Safety & Fallback
* **OpenCV.js memory discipline**: Reuse preallocated `cv.Mat` / `cv.Point` instances across frames (or `delete()` inside `try/finally`) to avoid WASM heap leaks.
* **Optional fallback mode**: Expose a toggle for an OpenCV.js HSV/YCrCb skin-mask + contour centroid tracker for offline demos, clearly labeled as lighting-sensitive.
* **Export & UX**: Save composite image (video + ink) or ink-only PNG; show FPS and hand-confidence status.

---

## 3. Core Integration Sketch

```js
// Pseudocode showing the decoupled loop structure
let prevPt = null;
const alpha = 0.35; // EMA smoothing factor

function onFrame(video, landmarks, inkMat, viewCanvas) {
  if (!landmarks || landmarks.length === 0) {
    prevPt = null;
    return;
  }

  const tip = landmarks[8]; // Index fingertip
  const rawX = (1 - tip.x) * viewCanvas.width; // Mirrored X
  const rawY = tip.y * viewCanvas.height;

  const pt = prevPt
    ? { x: prevPt.x + alpha * (rawX - prevPt.x), y: prevPt.y + alpha * (rawY - prevPt.y) }
    : { x: rawX, y: rawY };

  if (isDrawingGesture(landmarks) && prevPt) {
    const p1 = new cv.Point(Math.round(prevPt.x), Math.round(prevPt.y));
    const p2 = new cv.Point(Math.round(pt.x), Math.round(pt.y));
    cv.line(inkMat, p1, p2, [255, 64, 129, 255], 4); // RGBA stroke
    p1.delete();
    p2.delete();
  }

  prevPt = isDrawingGesture(landmarks) ? pt : null;
  compositeFrame(video, inkMat, viewCanvas);
}
```

---

## 4. Key Risks & Mitigations

| Risk | Symptom | Mitigation |
| --- | --- | --- |
| **WASM memory growth** | Tab slows or crashes after minutes | Preallocate `Mat` buffers; avoid `new cv.Mat()` per frame |
| **Teleporting strokes** | Straight lines shoot across canvas | Require consecutive detections; reset `prevPt` on gesture switch |
| **Main-thread stalls** | Choppy video & dropped frames | Cap capture resolution (e.g., `640x480`), drop stale frames |
| **Lighting / skin bias** | Pure OpenCV masks fail indoors | Keep MediaPipe as primary; treat color thresholding as fallback |

### Suggested Verification Checklist
1. Test with 0, 1, and 2 hands entering/leaving frame to confirm no stray segments.
2. Verify Start → Stop → Start camera cleanly releases `MediaStreamTrack`s and resets `inkMat`.
3. Confirm PNG export preserves transparency when exporting ink-only.
