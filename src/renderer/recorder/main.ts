// The hidden page that records a timelapse (see src/shared/timelapse.ts).
//
// It keeps one slow stream of the chosen window open, instead of taking a
// screenshot each time: a screenshot (desktopCapturer) pictures every open
// window at full size, which took about a second and a whole processor core;
// a picture from the stream takes about 40 ms. This page is its own process,
// so neither the app's window nor the drawing app waits for it.

import { Mp4OutputFormat, Output, Quality, StreamTarget, VideoSample, VideoSampleSource, type StreamTargetChunk } from 'mediabunny'
import { boxToCrop, canvasInPicture, findCut, pointInPicture } from '@shared/canvas'
import { cropRect, flatColour, type Crop } from '@shared/capture'
import {
  cropInVideo,
  placeIn,
  streamRate,
  TIMELAPSE_FPS,
  videoSize,
  whatChanged,
  type RecorderBridge,
  type TimelapseOptions,
  type TimelapsePicture,
  type TimelapseResult
} from '@shared/timelapse'

declare global {
  interface Window {
    recorder: RecorderBridge
  }
}
const bridge = window.recorder

/** A picture the video can start again from at least this often, so a crash loses no more than this. */
const SAFE_MS = 15_000
const RETRY_MS = 5_000

// --- the window's stream -------------------------------------------------

let live: { id: string; rate: number; track: MediaStreamTrack } | null = null
let latest: VideoFrame | null = null
/** `latest` hasn't been looked at yet. */
let fresh = false
/** Where the pointer was when it came. */
let mouse: { x: number; y: number } | null = null

function closeStream(): void {
  live?.track.stop()
  live = null
  latest?.close()
  latest = null
  fresh = false
}

async function openStream(rate: number): Promise<string | null> {
  const source = await bridge.source()
  if ('error' in source) {
    closeStream()
    return source.error
  }
  if (live?.id === source.id && live.rate === rate && live.track.readyState === 'live') return null
  closeStream()
  const constraints = {
    audio: false,
    video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: source.id, maxWidth: 3840, maxHeight: 2160, maxFrameRate: rate } }
  }
  const stream = await navigator.mediaDevices.getUserMedia(constraints as unknown as MediaStreamConstraints)
  const track = stream.getVideoTracks()[0]
  live = { id: source.id, rate, track }
  void readFrames(track)
  return null
}

/** Keep only the newest picture of the window. */
async function readFrames(track: MediaStreamTrack): Promise<void> {
  const reader = new MediaStreamTrackProcessor({ track: track as MediaStreamVideoTrack }).readable.getReader()
  for (;;) {
    const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true }))
    if (done || !value) break
    const at = await bridge.mouse().catch(() => null)
    if (live?.track !== track) {
      value.close()
      break
    }
    latest?.close()
    latest = value
    mouse = at
    fresh = true
  }
  // The window was closed: `keepStream` looks for it again.
  if (live?.track === track) closeStream()
}

// --- a recording ---------------------------------------------------------

interface Recording {
  options: TimelapseOptions
  follow: boolean
  crop?: Crop
  /** Drawing time before the current stretch, and when that started (none = paused). */
  carried: number
  since?: number
  pictures: number
  lastKey: number
  lastLook: number
  video?: { width: number; height: number; output: Output; source: VideoSampleSource; canvas: OffscreenCanvas }
  before?: { px: Uint8ClampedArray; width: number; height: number }
  error?: string
  timer?: ReturnType<typeof setTimeout>
}

let rec: Recording | null = null
const drawn = (r: Recording) => r.carried + (r.since === undefined ? 0 : performance.now() - r.since)

const look = new OffscreenCanvas(2, 2)
const lookContext = look.getContext('2d', { willReadFrequently: true })!

/** Everything that touches the recording runs one after another. */
let queue: Promise<unknown> = Promise.resolve()
function inTurn<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue.then(fn, fn)
  queue = next.catch(() => {})
  return next
}

function trouble(r: Recording, message: string): void {
  if (r.error === message) return
  r.error = message
  bridge.problem(message)
}

async function startVideo(r: Recording, width: number, height: number): Promise<NonNullable<Recording['video']>> {
  const wanted = videoSize(width, height, r.options.size)
  const config = (size: { width: number; height: number }, hardwareAcceleration: HardwareAcceleration): VideoEncoderConfig => ({
    codec: 'avc1.640033',
    ...size,
    bitrate: 12_000_000,
    framerate: TIMELAPSE_FPS,
    hardwareAcceleration,
    avc: { format: 'avc' }
  })
  // The processor first: the graphics card is the drawing app's.
  const smaller = videoSize(width, height, '1080p')
  let choice: { size: { width: number; height: number }; hw: HardwareAcceleration } | undefined
  for (const [size, hw] of [[wanted, 'prefer-software'], [wanted, 'no-preference'], [smaller, 'prefer-software'], [smaller, 'no-preference']] as const) {
    if ((await VideoEncoder.isConfigSupported(config(size, hw)).catch(() => null))?.supported) {
      choice = { size, hw }
      break
    }
  }
  if (!choice) throw new Error('This computer can’t write the video.')
  const { size, hw } = choice
  const target = new StreamTarget(new WritableStream<StreamTargetChunk>({ write: (c) => bridge.writeVideo(c.data, c.position) }))
  // Fragments: every part already written can be played, whatever happens next.
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'fragmented', minimumFragmentDuration: 0 }), target })
  const source = new VideoSampleSource({
    codec: 'avc',
    fullCodecString: 'avc1.640033',
    quality: new Quality({ bitrate: 12_000_000 }),
    keyFrameInterval: 3600,
    latencyMode: 'quality',
    hardwareAcceleration: hw
  })
  output.addVideoTrack(source, { frameRate: TIMELAPSE_FPS })
  await output.start()
  await bridge.writeLine({ v: 1, ...size, fps: TIMELAPSE_FPS, every: r.options.every, scale: size.width / width, startedAt: Date.now() })
  return { ...size, output, source, canvas: new OffscreenCanvas(size.width, size.height) }
}

/** Add the window's newest picture to the video, unless nothing changed. */
async function take(r: Recording): Promise<void> {
  if (!latest || !fresh || !live) return
  fresh = false
  const pointer = mouse
  const { displayWidth: width, displayHeight: height } = latest
  const t = Math.round(drawn(r))
  if (look.width !== width || look.height !== height) {
    look.width = width
    look.height = height
  }
  lookContext.drawImage(latest, 0, 0, width, height)
  const px = lookContext.getImageData(0, 0, width, height).data
  const flat = flatColour(px as unknown as Uint8Array, width, height)
  // Black: minimized, or hidden by Windows.
  if (flat.flat && flat.dark) return

  const picture: TimelapsePicture = { t }
  let box = cropRect(r.crop, width, height)
  const info = await bridge.canvas(live.id).catch(() => null)
  if (r.follow) {
    // The colours are in another order than in a capture (RGBA, not BGRA); looking for greys and paper doesn't mind.
    const cut = findCut(px as unknown as Uint8Array, width, height, info ? canvasInPicture(info, width, height, { width, height }) : null)
    box = cut.box
    picture.how = cut.how
    if (cut.offScreen) picture.off = true
  }
  const b = r.before
  if (b && b.width === width && b.height === height) {
    const change = whatChanged(b.px, px, width, height, box)
    if (change === 'nothing') return
    if (change === 'outside') picture.still = true
  }

  const v = (r.video ??= await startVideo(r, width, height))
  const place = placeIn(width, height, v)
  const c = v.canvas.getContext('2d')!
  c.imageSmoothingQuality = 'high'
  c.fillStyle = '#1b1b1b'
  c.fillRect(0, 0, v.width, v.height)
  c.drawImage(look, place.x, place.y, place.width, place.height)
  if (box.width < width || box.height < height || place.width < v.width || place.height < v.height) {
    picture.crop = cropInVideo(boxToCrop(box, width, height), place, v)
  }
  const at = pointer && info && pointInPicture(pointer, info, width, height)
  if (at) {
    const m = cropInVideo({ ...at, width: 0, height: 0 }, place, v)
    picture.mouse = [m.x, m.y]
  }
  const keyFrame = r.pictures === 0 || t - r.lastKey >= SAFE_MS
  const sample = new VideoSample(v.canvas, { timestamp: r.pictures / TIMELAPSE_FPS, duration: 1 / TIMELAPSE_FPS })
  try {
    await v.source.add(sample, { keyFrame })
  } finally {
    sample.close()
  }
  await bridge.writeLine(picture)
  r.pictures++
  if (keyFrame) r.lastKey = t
  r.before = { px, width, height }
}

/** The window may be closed and opened again while recording. */
async function keepStream(r: Recording): Promise<void> {
  if (live || performance.now() - r.lastLook < RETRY_MS) return
  r.lastLook = performance.now()
  const error = await openStream(streamRate(r.options.every))
  if (error) trouble(r, error)
  else r.error = undefined
}

function schedule(r: Recording, due: number): void {
  r.timer = setTimeout(() => {
    void inTurn(async () => {
      if (rec !== r) return
      if (r.since === undefined) return
      await keepStream(r)
      await take(r)
    })
      .catch((err: Error) => trouble(r, err.message))
      .then(() => {
        if (rec !== r || r.since === undefined) return
        const next = due + r.options.every * 1000
        // Behind (a very slow moment): go on from now instead of catching up.
        schedule(r, Math.max(next, performance.now()))
      })
  }, Math.max(0, due - performance.now()))
}

async function begin(options: TimelapseOptions, follow: boolean, crop?: Crop): Promise<void> {
  const r: Recording = { options, follow, ...(crop ? { crop } : {}), carried: 0, since: performance.now(), pictures: 0, lastKey: 0, lastLook: performance.now() }
  rec = r
  // Every recording starts with a picture, also when nothing moved since the last one.
  const error = await openStream(streamRate(options.every))
  if (latest) fresh = true
  if (error) trouble(r, error)
  schedule(r, performance.now() + (latest ? 0 : 300))
}

async function pause(paused: boolean): Promise<void> {
  const r = rec
  if (!r || paused === (r.since === undefined)) return
  clearTimeout(r.timer)
  if (paused) {
    // The strokes since the last picture; the session may end from this pause.
    await take(r).catch((err: Error) => trouble(r, err.message))
    r.carried = drawn(r)
    r.since = undefined
  } else {
    r.since = performance.now()
    schedule(r, performance.now())
  }
}

async function end(): Promise<TimelapseResult> {
  const r = rec
  if (!r) return { pictures: 0 }
  clearTimeout(r.timer)
  try {
    // The finished drawing is the last picture.
    if (r.since !== undefined) await take(r)
  } catch (err) {
    r.error = (err as Error).message
  }
  rec = null
  await r.video?.output.finalize()
  return { pictures: r.pictures, ...(r.error ? { error: r.error } : {}) }
}

bridge.onCommand((c) =>
  inTurn(async () => {
    if (c.do === 'begin') return begin(c.options, c.follow, c.crop)
    if (c.do === 'pause') return pause(c.paused)
    return end()
  })
)
