// Reads timelapse videos and draws their pictures. Loaded only when a
// timelapse is opened (it brings the video library along).

import { BlobSource, Input, MP4, VideoSampleSink, type VideoSample } from 'mediabunny'
import { videoUrl } from '@shared/api'
import { TIMELAPSE_FPS } from '@shared/timelapse'
import { canvasIn, canvasSize, contain, type Recording, type Shot } from './lib/movie'

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

interface Source {
  recording: Recording
  input: Input
  sink: VideoSampleSink
}

export class Movie {
  private constructor(private sources: Source[]) {}
  private reading: { source: number; picture: number; samples: AsyncGenerator<VideoSample, void, unknown> } | null = null
  private turn: Promise<unknown> = Promise.resolve()
  private closed = false
  /** The window as it was in the picture reached last. */
  private window = new OffscreenCanvas(2, 2)

  /** Open the recordings of some drawings; ones whose file is gone or empty are left out. */
  static async open(drawings: string[][]): Promise<Movie> {
    const sources: Source[] = []
    for (const [drawing, videos] of drawings.entries()) {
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
    return new Movie(sources)
  }

  get recordings(): Recording[] {
    return this.sources.map((s) => s.recording)
  }

  get size(): { width: number; height: number } {
    const { width, height } = canvasSize(this.recordings)
    const even = (n: number) => Math.max(2, Math.round(n / 2) * 2)
    return { width: even(width), height: even(height) }
  }

  /** Draw a shot. One at a time: a call waits for the one before it. */
  draw(to: Context, shot: Shot): Promise<void> {
    const next = this.turn.then(async () => {
      if (this.closed) return
      await this.reach(shot.recording, shot.picture)
      if (!this.closed) this.paint(to, shot)
    })
    this.turn = next.catch(() => {})
    return next
  }

  /** Decode up to a picture. Going on is cheap; going back or far ahead starts from there. */
  private async reach(source: number, picture: number): Promise<void> {
    const s = this.sources[source]
    const r = this.reading
    if (r?.source === source && r.picture === picture) return
    if (!r || r.source !== source || picture < r.picture || picture - r.picture > 90) {
      await r?.samples.return()
      this.reading = { source, picture: picture - 1, samples: s.sink.samples(Math.max(0, picture / TIMELAPSE_FPS)) }
      const { width, height } = s.recording.head
      if (this.window.width !== width || this.window.height !== height) this.window = new OffscreenCanvas(width, height)
    }
    const now = this.reading!
    while (now.picture < picture) {
      const { value, done } = await now.samples.next()
      if (done || !value) throw new Error('The video ends early.')
      now.picture = Math.round(value.timestamp * TIMELAPSE_FPS)
      value.draw(this.window.getContext('2d')!, 0, 0, this.window.width, this.window.height)
      value.close()
    }
  }

  private paint(to: Context, shot: Shot): void {
    const { width, height } = to.canvas
    const { recording } = this.sources[shot.recording]
    to.imageSmoothingQuality = 'high'
    to.fillStyle = '#1b1b1b'
    to.fillRect(0, 0, width, height)
    const from = canvasIn(recording, shot.picture)
    const at = contain(from, { x: 0, y: 0, width, height })
    to.drawImage(this.window, from.x, from.y, from.width, from.height, at.x, at.y, at.width, at.height)
  }

  close(): void {
    this.closed = true
    void this.turn.then(async () => {
      await this.reading?.samples.return()
      for (const s of this.sources) s.input.dispose()
    })
  }
}
