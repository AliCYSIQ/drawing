// Reads timelapse videos, and draws and exports them in a look. Loaded only
// when a timelapse is opened (it brings the video library along).

import { BlobSource, Input, MP4, Mp4OutputFormat, Output, Quality, StreamTarget, VideoSample, VideoSampleSink, VideoSampleSource, type StreamTargetChunk } from 'mediabunny'
import { imageUrl, videoUrl } from '@shared/api'
import { TIMELAPSE_FPS } from '@shared/timelapse'
import { canvasIn, contain, MOVIE_FPS, sameCrop, shotAt, type Drawing, type LookLayout, type MoviePlan, type Recording, type Shot } from './lib/movie'

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

interface Source {
  recording: Recording
  input: Input
  sink: VideoSampleSink
}

const BACKGROUND = '#1b1b1b'
/** Around the pointer's tip, in pixels of the window: enough for a pointer, and for one that moved a little since. */
const POINTER = { before: 40, after: 56 }
/** Going back: start this many pictures earlier, so the pointer can be painted out there too. */
const RUN_UP = 8

/** A reference to draw: from the file (or its kept copy), not bigger than a video needs. */
async function loadReference(ref: NonNullable<Drawing['reference']>): Promise<ImageBitmap | null> {
  try {
    const res = await fetch(imageUrl(ref.path, ref.fallback))
    if (!res.ok) return null
    const image = await createImageBitmap(await res.blob())
    const k = 1600 / Math.max(image.width, image.height)
    if (k >= 1) return image
    const smaller = await createImageBitmap(image, { resizeWidth: Math.round(image.width * k), resizeHeight: Math.round(image.height * k), resizeQuality: 'high' })
    image.close()
    return smaller
  } catch {
    return null
  }
}

export class Movie {
  private constructor(
    private sources: Source[],
    private drawings: Drawing[],
    /** By drawing; null when there is none (any more). */
    private references: (ImageBitmap | null)[]
  ) {}
  private reading: { source: number; picture: number; end: boolean; samples: AsyncGenerator<VideoSample, void, unknown> } | null = null
  private turn: Promise<unknown> = Promise.resolve()
  private closed = false
  /** The window as it was in the picture reached last, and a spare for the next one. */
  private window = new OffscreenCanvas(2, 2)
  private spare = new OffscreenCanvas(2, 2)

  /** Open the recordings of some drawings; ones whose file is gone or empty are left out. */
  static async open(drawings: Drawing[]): Promise<Movie> {
    const sources: Source[] = []
    for (const [drawing, { videos }] of drawings.entries()) {
      for (const video of videos) {
        const written = await window.api.readTimelapse(video)
        if (!written) continue
        const res = await fetch(videoUrl(video))
        if (!res.ok) continue
        const input = new Input({ source: new BlobSource(await res.blob()), formats: [MP4] })
        const track = await input.getPrimaryVideoTrack().catch(() => null)
        if (!track) {
          input.dispose()
          continue
        }
        if (!(await track.canDecode())) throw new Error('This computer can’t play the video.')
        // After a crash the notes can be ahead of the video.
        const pictures = written.pictures.slice(0, Math.round((await track.computeDuration()) * TIMELAPSE_FPS))
        if (pictures.length) sources.push({ recording: { video, head: written.head, pictures, drawing }, input, sink: new VideoSampleSink(track) })
        else input.dispose()
      }
    }
    const used = new Set(sources.map((s) => s.recording.drawing))
    const references = await Promise.all(drawings.map((d, i) => (used.has(i) && d.reference ? loadReference(d.reference) : null)))
    return new Movie(sources, drawings, references)
  }

  get recordings(): Recording[] {
    return this.sources.map((s) => s.recording)
  }

  /** The sizes of the references there are. */
  get referenceSizes(): { width: number; height: number }[] {
    return this.references.flatMap((r) => (r ? [{ width: r.width, height: r.height }] : []))
  }

  /** Draw a shot. One at a time: a call waits for the one before it. */
  draw(to: Context, shot: Shot, layout: LookLayout): Promise<void> {
    const next = this.turn.then(async () => {
      if (this.closed) return
      await this.reach(shot.recording, shot.picture, !!shot.end)
      if (!this.closed) this.paint(to, shot, layout)
    })
    this.turn = next.catch(() => {})
    return next
  }

  /** Decode up to a picture. Going on is cheap; going back or far ahead starts shortly before it. */
  private async reach(source: number, picture: number, end: boolean): Promise<void> {
    const s = this.sources[source]
    const r = this.reading
    if (r?.source === source && r.picture === picture && r.end === end) return
    if (!r || r.source !== source || picture <= r.picture || picture - r.picture > 90) {
      await r?.samples.return()
      const from = Math.max(0, picture - RUN_UP)
      this.reading = { source, picture: from - 1, end: false, samples: s.sink.samples(from / TIMELAPSE_FPS) }
      const { width, height } = s.recording.head
      if (this.window.width !== width || this.window.height !== height) {
        this.window = new OffscreenCanvas(width, height)
        this.spare = new OffscreenCanvas(width, height)
      }
    }
    const now = this.reading!
    let first = !r || now !== r
    while (now.picture < picture) {
      const { value, done } = await now.samples.next()
      if (done || !value) throw new Error('The video ends early.')
      now.picture = Math.round(value.timestamp * TIMELAPSE_FPS)
      now.end = end && now.picture === picture
      const { width, height } = this.spare
      const c = this.spare.getContext('2d')!
      value.draw(c, 0, 0, width, height)
      value.close()
      // The finished drawing is shown as it is: a pointer on it is better than a missing last stroke.
      if (!first && !now.end) this.hidePointer(c, s.recording, now.picture)
      ;[this.window, this.spare] = [this.spare, this.window]
      first = false
    }
  }

  /**
   * Windows puts the mouse pointer in the pictures. Where it was, the
   * picture before is shown instead: at most the newest bit of a stroke
   * comes a moment later, once the pointer has moved on.
   */
  private hidePointer(c: OffscreenCanvasRenderingContext2D, r: Recording, picture: number): void {
    const { mouse, crop } = r.pictures[picture] ?? {}
    // Only where the picture before shows the same place.
    if (!mouse || !sameCrop(crop, r.pictures[picture - 1]?.crop)) return
    const { width, height } = c.canvas
    const k = r.head.scale ?? 1
    const x = Math.max(0, Math.floor(mouse[0] * width - POINTER.before * k))
    const y = Math.max(0, Math.floor(mouse[1] * height - POINTER.before * k))
    const w = Math.min(width, Math.ceil(mouse[0] * width + POINTER.after * k)) - x
    const h = Math.min(height, Math.ceil(mouse[1] * height + POINTER.after * k)) - y
    if (w > 0 && h > 0) c.drawImage(this.window, x, y, w, h, x, y, w, h)
  }

  private paint(to: Context, shot: Shot, layout: LookLayout): void {
    const { width, height } = to.canvas
    const { recording } = this.sources[shot.recording]
    to.imageSmoothingQuality = 'high'
    to.fillStyle = BACKGROUND
    to.fillRect(0, 0, width, height)
    const from = layout.whole ? { x: 0, y: 0, width: recording.head.width, height: recording.head.height } : canvasIn(recording, shot.picture)
    const at = contain(from, layout.canvas)
    to.drawImage(this.window, from.x, from.y, from.width, from.height, at.x, at.y, at.width, at.height)

    const reference = this.references[recording.drawing]
    // Drawn from memory: the reference shows with the finished drawing, not before.
    if (!reference || !layout.reference || (this.drawings[recording.drawing].reveal && !shot.end)) return
    const box = contain(reference, layout.reference)
    if (layout.framed) {
      // In a corner, against the side it belongs to, with a line around it.
      const { corner, reference: area } = layout
      if (corner) {
        box.x = corner.endsWith('left') ? area.x : area.x + area.width - box.width
        box.y = corner.startsWith('top') ? area.y : area.y + area.height - box.height
      }
      const line = Math.max(2, Math.round(Math.min(width, height) * 0.004))
      to.fillStyle = BACKGROUND
      to.fillRect(box.x - line, box.y - line, box.width + line * 2, box.height + line * 2)
    }
    to.drawImage(reference, box.x, box.y, box.width, box.height)
  }

  /** Make the video file: the same pictures as on screen, 30 a second. Null when cancelled. */
  async export(plan: MoviePlan, layout: LookLayout, name: string, progress: (done: number) => void, signal: AbortSignal): Promise<string | null> {
    const path = await window.api.startVideo(name)
    let kept = false
    let output: Output | null = null
    try {
      const canvas = new OffscreenCanvas(layout.width, layout.height)
      const context = canvas.getContext('2d')!
      const target = new StreamTarget(new WritableStream<StreamTargetChunk>({ write: (c) => window.api.writeVideo(c.data, c.position) }), { chunked: true, chunkSize: 4 * 1024 * 1024 })
      output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target })
      const bitrate = Math.round(Math.min(12e6, Math.max(2.5e6, layout.width * layout.height * 4)))
      const source = new VideoSampleSource({ codec: 'avc', quality: new Quality({ bitrate }), keyFrameInterval: 2 })
      output.addVideoTrack(source, { frameRate: MOVIE_FPS })
      await output.start()
      const frames = Math.max(1, Math.round(plan.seconds * MOVIE_FPS))
      let on = -1
      for (let f = 0; f < frames; f++) {
        if (signal.aborted) return null
        const i = shotAt(plan, (f + 0.5) / MOVIE_FPS)
        if (i !== on) await this.draw(context, plan.shots[i], layout)
        on = i
        const sample = new VideoSample(canvas, { timestamp: f / MOVIE_FPS, duration: 1 / MOVIE_FPS })
        await source.add(sample)
        sample.close()
        if (f % 10 === 0) progress(f / frames)
      }
      await output.finalize()
      kept = true
      return path
    } finally {
      if (!kept) await output?.cancel().catch(() => {})
      await window.api.endVideo(kept)
    }
  }

  close(): void {
    this.closed = true
    void this.turn.then(async () => {
      await this.reading?.samples.return()
      for (const s of this.sources) s.input.dispose()
      for (const r of this.references) r?.close()
    })
  }
}
