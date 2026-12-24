// Helpers for the timelapse tests: a stand-in paint window that can draw, and
// a look into a finished video.
import type { ElectronApplication } from '@playwright/test'
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Panels, and a paper (red left edge, green right edge) in a canvas area Windows can find ("view"). */
const PAINT = `<body style="margin:0;background:#1a1b1a;overflow:hidden">
<div id="panel" style="position:fixed;left:0;top:0;bottom:0;width:200px;background:#1f2020"></div>
<div id="view" role="img" aria-label="Painting canvas" style="position:fixed;left:200px;top:40px;right:100px;bottom:20px;background:#262629;overflow:hidden">
<div id="paper" style="position:absolute;left:30px;top:40px;width:360px;height:300px;background:#fefefe">
<div style="position:absolute;left:0;top:50px;width:20px;height:200px;background:#f00"></div>
<div style="position:absolute;right:0;top:50px;width:20px;height:200px;background:#0c0"></div>
</div></div></body>`

export async function openPaint(paint: ElectronApplication, title: string, x = 60): Promise<void> {
  await paint.evaluate(
    async ({ BrowserWindow }, [t, html, left]) => {
      const w = new BrowserWindow({ x: left, y: 60, width: 900, height: 560, title: t, webPreferences: { backgroundThrottling: false } })
      await w.loadURL(`data:text/html,<title>${t}</title>${encodeURIComponent(html)}`)
    },
    [title, PAINT, x] as const
  )
}

export const inPaint = (paint: ElectronApplication, title: string, js: string) =>
  paint.evaluate(
    ({ BrowserWindow }, [t, code]) =>
      BrowserWindow.getAllWindows()
        .find((w) => w.getTitle() === t)!
        .webContents.executeJavaScript(`${code};0`),
    [title, js] as const
  )

/** A new stroke on the paper every 300 ms. */
export const DRAW = `window.n=window.n||0;window.drawing=setInterval(()=>{const s=document.createElement('div');s.style.cssText='position:absolute;width:3px;height:40px;background:#111;left:'+(40+(n*9)%270)+'px;top:'+(20+50*(Math.floor(n/30)%5))+'px';paper.append(s);n++},300)`
export const STOP = 'clearInterval(window.drawing)'

/** Play a video in a throwaway window: its size, length, and colours at points (0–1) of its last picture (or of picture `frame`). */
export async function lookAt(app: ElectronApplication, video: string, points: [number, number][], frame?: number) {
  const dir = mkdtempSync(join(tmpdir(), 'drawing-video-'))
  copyFileSync(video, join(dir, 'v.mp4'))
  writeFileSync(join(dir, 'v.html'), '<video id="v" src="v.mp4" muted preload="auto"></video>')
  return app.evaluate(
    async ({ BrowserWindow }, [file, at, n]) => {
      const w = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } })
      try {
        await w.loadFile(file)
        return (await w.webContents.executeJavaScript(`(async () => {
          const v = document.getElementById('v')
          const until = (e) => new Promise((ok, no) => { v.addEventListener(e, ok, { once: true }); setTimeout(() => no(new Error('no ' + e + ' ' + (v.error && v.error.message))), 8000) })
          if (v.readyState < 2) await until('loadeddata')
          if (!Number.isFinite(v.duration)) { const p = until('durationchange'); v.currentTime = 1e6; await p }
          const seconds = v.duration
          const p = until('seeked'); v.currentTime = ${n === undefined ? 'Math.max(0, seconds - 0.01)' : (n + 0.5) / 30}; await p
          const c = new OffscreenCanvas(v.videoWidth, v.videoHeight), x = c.getContext('2d')
          x.drawImage(v, 0, 0)
          const name = ([r, g, b]) => r > 200 && g > 200 && b > 200 ? 'white' : r > 170 && g < 90 ? 'red' : g > 140 && r < 120 ? 'green' : b > 170 && r < 90 ? 'blue' : 'dark'
          return { width: v.videoWidth, height: v.videoHeight, frames: Math.round(seconds * 30),
            colours: ${JSON.stringify(at)}.map(([px, py]) => name(x.getImageData(Math.floor(px * c.width), Math.floor(py * c.height), 1, 1).data)) }
        })()`)) as { width: number; height: number; frames: number; colours: string[] }
      } finally {
        w.destroy()
      }
    },
    [join(dir, 'v.html'), points, frame] as const
  ).finally(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
}
