const video = document.getElementById('camera')
const liveCanvas = document.getElementById('live-canvas')
const liveCtx = liveCanvas.getContext('2d')
const inkCanvas = document.getElementById('ink-canvas')
const inkCtx = inkCanvas.getContext('2d')

const startButton = document.getElementById('start-camera')
const stopButton = document.getElementById('stop-camera')
const penButton = document.getElementById('pen-toggle')
const undoButton = document.getElementById('undo')
const clearButton = document.getElementById('clear')
const saveButton = document.getElementById('save')
const saveInkButton = document.getElementById('save-ink')
const colorInput = document.getElementById('ink-color')
const widthInput = document.getElementById('ink-width')
const smoothingInput = document.getElementById('smoothing')
const gestureModeInput = document.getElementById('gesture-mode')
const fallbackInput = document.getElementById('fallback-mode')
const appStatus = document.getElementById('app-status')
const gestureStatus = document.getElementById('gesture-status')
const fpsStatus = document.getElementById('fps-status')

const WIDTH = liveCanvas.width
const HEIGHT = liveCanvas.height
const strokes = []
let activeStroke = null
let previousPoint = null
let previousGesture = null
let handLandmarker = null
let mediaStream = null
let animationFrame = null
let inferenceInFlight = false
let penUp = false
let lastTimestamp = 0
let fpsTimestamp = performance.now()
let fpsFrames = 0
let fallbackFrame = 0
let cvApi = null
const fallbackCanvas = document.createElement('canvas')
fallbackCanvas.width = 160
fallbackCanvas.height = 120
const fallbackCtx = fallbackCanvas.getContext('2d', { willReadFrequently: true })

const cvReady = new Promise((resolve) => {
  const waitForCv = () => {
    if (window.cv && window.cv.Mat) {
      resolve(window.cv)
      return
    }
    setTimeout(waitForCv, 100)
  }
  waitForCv()
})

cvReady.then((cv) => {
  cvApi = cv
})

async function initialize() {
  appStatus.textContent = 'Loading hand model...'

  try {
    const [{ HandLandmarker, FilesetResolver }] = await Promise.all([
      import('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22/+esm'),
    ])
    const vision = await FilesetResolver.forVisionTasks(
      'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22/wasm'
    )
    handLandmarker = await HandLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath:
          'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
        delegate: 'CPU',
      },
      runningMode: 'VIDEO',
      numHands: 2,
      minHandDetectionConfidence: 0.6,
      minTrackingConfidence: 0.6,
    })

    await cvReady
    appStatus.textContent = 'Ready'
    startButton.disabled = false
  } catch (error) {
    console.error(error)
    appStatus.textContent = 'Initialization failed'
  }
}

startButton.disabled = true
startButton.addEventListener('click', startCamera)
stopButton.addEventListener('click', stopCamera)
penButton.addEventListener('click', () => {
  penUp = !penUp
  penButton.setAttribute('aria-pressed', String(penUp))
  penButton.textContent = penUp ? 'Pen Down' : 'Pen Up'
  resetGesture()
})

undoButton.addEventListener('click', () => {
  strokes.pop()
  redrawInk()
  resetGesture()
})

clearButton.addEventListener('click', () => {
  strokes.length = 0
  activeStroke = null
  redrawInk()
  resetGesture()
})

saveButton.addEventListener('click', saveComposite)
saveInkButton.addEventListener('click', saveInk)
smoothingInput.addEventListener('change', () => resetGesture())
gestureModeInput.addEventListener('change', () => resetGesture())
fallbackInput.addEventListener('change', () => resetGesture())

async function startCamera() {
  if (!handLandmarker) return

  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
      audio: false,
    })
    video.srcObject = mediaStream
    await video.play()

    startButton.disabled = true
    stopButton.disabled = false
    appStatus.textContent = 'Camera active'
    lastTimestamp = performance.now()
    animationFrame = requestAnimationFrame(processFrame)
  } catch (error) {
    console.error(error)
    appStatus.textContent =
      error.name === 'NotAllowedError'
        ? 'Camera permission denied'
        : 'Camera unavailable'
  }
}

function stopCamera() {
  if (animationFrame) cancelAnimationFrame(animationFrame)
  animationFrame = null

  if (mediaStream) {
    mediaStream.getTracks().forEach((track) => track.stop())
  }
  mediaStream = null
  video.srcObject = null

  startButton.disabled = false
  stopButton.disabled = true
  appStatus.textContent = 'Camera stopped'
  gestureStatus.textContent = 'Pen up'
  resetGesture()
  liveCtx.clearRect(0, 0, WIDTH, HEIGHT)
}

async function processFrame(timestamp) {
  if (!mediaStream) return

  drawMirroredVideo()

  if (!inferenceInFlight && handLandmarker) {
    inferenceInFlight = true
    try {
      const result = await handLandmarker.detectForVideo(video, timestamp)
      const hand = result.landmarks?.[0]
      if (hand) {
        handleHand(hand)
      } else {
        if (fallbackInput.checked) {
          handleFallback()
        } else {
          resetGesture()
        }
      }
    } catch (error) {
      console.error(error)
      resetGesture()
    } finally {
      inferenceInFlight = false
    }
  }

  updateFps(timestamp)
  animationFrame = requestAnimationFrame(processFrame)
}

function drawMirroredVideo() {
  liveCtx.save()
  liveCtx.clearRect(0, 0, WIDTH, HEIGHT)
  liveCtx.translate(WIDTH, 0)
  liveCtx.scale(-1, 1)
  liveCtx.drawImage(video, 0, 0, WIDTH, HEIGHT)
  liveCtx.restore()
}

function handleHand(landmarks) {
  const indexTip = landmarks[8]
  const rawX = (1 - indexTip.x) * WIDTH
  const rawY = indexTip.y * HEIGHT
  const rawPoint = {
    x: Math.max(0, Math.min(WIDTH, rawX)),
    y: Math.max(0, Math.min(HEIGHT, rawY)),
  }

  const smoothedPoint = smoothingInput.checked
    ? smoothPoint(rawPoint)
    : rawPoint

  const gesture = getGesture(landmarks)
  drawHandOverlay(landmarks)
  processGesture(gesture, smoothedPoint)
}

function getGesture(landmarks) {
  if (penUp) return 'hover'

  if (gestureModeInput.value === 'pinch') {
    const thumb = landmarks[4]
    const index = landmarks[8]
    const distance = Math.hypot(
      (thumb.x - index.x) * WIDTH,
      (thumb.y - index.y) * HEIGHT
    )
    return distance < 48 ? 'draw' : 'hover'
  }

  const wrist = landmarks[0]
  const indexMcp = landmarks[5]
  const indexPip = landmarks[6]
  const indexTip = landmarks[8]
  const indexLength = distance3d(wrist, indexTip)
  const indexFold = distance3d(indexMcp, indexPip) + distance3d(indexPip, indexTip)
  return indexLength > indexFold * 0.82 ? 'draw' : 'hover'
}

function distance3d(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function smoothPoint(point) {
  if (!previousPoint) return point
  const alpha = 0.35
  return {
    x: previousPoint.x + alpha * (point.x - previousPoint.x),
    y: previousPoint.y + alpha * (point.y - previousPoint.y),
  }
}

function processGesture(gesture, point) {
  gestureStatus.textContent = gesture === 'draw' ? 'Drawing' : 'Hover'

  if (gesture !== previousGesture) {
    previousPoint = null
    activeStroke = null
  }

  if (gesture === 'draw') {
    if (!activeStroke) {
      activeStroke = {
        color: colorInput.value,
        width: Number(widthInput.value),
        points: [point],
      }
      strokes.push(activeStroke)
    } else if (previousPoint) {
      const segmentDistance = Math.hypot(
        point.x - previousPoint.x,
        point.y - previousPoint.y
      )
      if (segmentDistance < 0.5) return
      activeStroke.points.push(point)
      drawSegment(previousPoint, point, activeStroke)
    }
  } else {
    activeStroke = null
  }

  previousPoint = gesture === 'draw' ? point : null
  previousGesture = gesture
}

function drawSegment(from, to, stroke) {
  inkCtx.save()
  inkCtx.strokeStyle = stroke.color
  inkCtx.fillStyle = stroke.color
  inkCtx.lineWidth = stroke.width
  inkCtx.lineCap = 'round'
  inkCtx.lineJoin = 'round'
  inkCtx.beginPath()
  inkCtx.moveTo(from.x, from.y)
  inkCtx.lineTo(to.x, to.y)
  inkCtx.stroke()
  inkCtx.restore()
}

function redrawInk() {
  inkCtx.clearRect(0, 0, WIDTH, HEIGHT)
  for (const stroke of strokes) {
    if (stroke.points.length === 1) {
      const point = stroke.points[0]
      inkCtx.save()
      inkCtx.fillStyle = stroke.color
      inkCtx.beginPath()
      inkCtx.arc(point.x, point.y, stroke.width / 2, 0, Math.PI * 2)
      inkCtx.fill()
      inkCtx.restore()
      continue
    }

    inkCtx.save()
    inkCtx.strokeStyle = stroke.color
    inkCtx.lineWidth = stroke.width
    inkCtx.lineCap = 'round'
    inkCtx.lineJoin = 'round'
    inkCtx.beginPath()
    inkCtx.moveTo(stroke.points[0].x, stroke.points[0].y)
    for (let i = 1; i < stroke.points.length; i++) {
      inkCtx.lineTo(stroke.points[i].x, stroke.points[i].y)
    }
    inkCtx.stroke()
    inkCtx.restore()
  }
}

function drawHandOverlay(landmarks) {
  const pairs = [
    [0, 1], [1, 2], [2, 3], [3, 4],
    [0, 5], [5, 6], [6, 7], [7, 8],
    [5, 9], [9, 10], [10, 11], [11, 12],
    [9, 13], [13, 14], [14, 15], [15, 16],
    [13, 17], [17, 18], [18, 19], [19, 20],
    [0, 17],
  ]

  liveCtx.save()
  liveCtx.strokeStyle = '#66d9ef'
  liveCtx.fillStyle = '#ff4d8d'
  liveCtx.lineWidth = 2

  for (const [a, b] of pairs) {
    const pointA = toMirroredPoint(landmarks[a])
    const pointB = toMirroredPoint(landmarks[b])
    liveCtx.beginPath()
    liveCtx.moveTo(pointA.x, pointA.y)
    liveCtx.lineTo(pointB.x, pointB.y)
    liveCtx.stroke()
  }

  for (const landmark of landmarks) {
    const point = toMirroredPoint(landmark)
    liveCtx.beginPath()
    liveCtx.arc(point.x, point.y, 3, 0, Math.PI * 2)
    liveCtx.fill()
  }
  liveCtx.restore()
}

function toMirroredPoint(landmark) {
  return {
    x: (1 - landmark.x) * WIDTH,
    y: landmark.y * HEIGHT,
  }
}

function handleFallback() {
  if (penUp) {
    gestureStatus.textContent = 'Pen up'
    resetGesture()
    return
  }

  fallbackFrame++
  if (fallbackFrame % 3 !== 0) return

  fallbackCtx.save()
  fallbackCtx.translate(fallbackCanvas.width, 0)
  fallbackCtx.scale(-1, 1)
  fallbackCtx.drawImage(video, 0, 0, fallbackCanvas.width, fallbackCanvas.height)
  fallbackCtx.restore()

  const point = findFallbackPoint()
  if (!point) {
    resetGesture()
    return
  }

  processGesture('draw', smoothingInput.checked ? smoothPoint(point) : point)
  gestureStatus.textContent = 'Fallback drawing'
}

function findFallbackPoint() {
  if (!cvApi) return null

  let src
  let rgb
  let hsv
  let mask
  let low
  let high

  try {
    src = cvApi.imread(fallbackCanvas)
    rgb = new cvApi.Mat()
    hsv = new cvApi.Mat()
    mask = new cvApi.Mat()
    low = new cvApi.Mat(1, 1, cvApi.CV_8UC3, new cvApi.Scalar(0, 48, 80, 0))
    high = new cvApi.Mat(1, 1, cvApi.CV_8UC3, new cvApi.Scalar(25, 255, 255, 0))

    cvApi.cvtColor(src, rgb, cvApi.COLOR_RGBA2RGB)
    cvApi.cvtColor(rgb, hsv, cvApi.COLOR_RGB2HSV)
    cvApi.inRange(hsv, low, high, mask)

    const moments = cvApi.moments(mask)
    if (moments.m00 < 100) return null

    return {
      x: (moments.m10 / moments.m00 / fallbackCanvas.width) * WIDTH,
      y: (moments.m01 / moments.m00 / fallbackCanvas.height) * HEIGHT,
    }
  } catch (error) {
    console.error(error)
    return null
  } finally {
    for (const mat of [src, rgb, hsv, mask, low, high]) {
      if (mat) mat.delete()
    }
  }
}

function resetGesture() {
  previousPoint = null
  activeStroke = null
  previousGesture = null
  if (penUp) gestureStatus.textContent = 'Pen up'
  else if (!mediaStream) gestureStatus.textContent = 'Pen up'
  else gestureStatus.textContent = 'Hover'
}

function updateFps(timestamp) {
  fpsFrames++
  if (timestamp - fpsTimestamp >= 1000) {
    const fps = Math.round((fpsFrames * 1000) / (timestamp - fpsTimestamp))
    fpsStatus.textContent = `${fps} FPS`
    fpsFrames = 0
    fpsTimestamp = timestamp
  }
}

function saveComposite() {
  const composite = document.createElement('canvas')
  composite.width = WIDTH
  composite.height = HEIGHT
  const compositeCtx = composite.getContext('2d')
  compositeCtx.drawImage(liveCanvas, 0, 0)
  compositeCtx.drawImage(inkCanvas, 0, 0)

  const link = document.createElement('a')
  link.download = 'air-drawing.png'
  link.href = composite.toDataURL('image/png')
  link.click()
}

function saveInk() {
  const link = document.createElement('a')
  link.download = 'air-drawing-ink.png'
  link.href = inkCanvas.toDataURL('image/png')
  link.click()
}

initialize()
