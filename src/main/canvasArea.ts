// Asks Windows where the canvas is inside a drawing app's window, through
// its accessibility interface (UI Automation, what screen readers use). It
// only reads positions; it never clicks, types or changes anything.
//
// Electron has no API for this, so a small hidden PowerShell process (part of
// Windows) does the asking. Starting it takes about half a second, so it
// stays open between captures: then an answer takes a few milliseconds. It
// ends with the app, or after a while without captures. Whenever it can't
// answer, the capture finds the paper in the picture instead.

import { app } from 'electron'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { join } from 'node:path'
import { CANVAS_APPS, type Box, type CanvasInfo } from '@shared/canvas'
import { log } from './log'

const ANSWER_MS = 4000
const IDLE_MS = 15 * 60_000

/** Tests add their stand-in apps ("electron=view"). */
function knownApps(): Record<string, string> {
  const extra = process.env.DRAWING_CANVAS_APPS?.split(',').map((x) => x.split('=') as [string, string]) ?? []
  return { ...CANVAS_APPS, ...Object.fromEntries(extra) }
}

/** Names come from our own table, but keep them to plain characters anyway: they go into a script. */
const plain = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, '')

function script(): string {
  const apps = Object.entries(knownApps())
    .map(([name, id]) => `'${plain(name)}' = '${plain(id)}'`)
    .join('; ')
  return `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class Win {
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, Rt, B; }
  [StructLayout(LayoutKind.Sequential)] public struct P { public int X, Y; }
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr c);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out R r);
  [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref P p);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out R r, int size);
  static double[] Box(R r) { return new double[] { r.L, r.T, r.Rt - r.L, r.B - r.T }; }
  public static double[] Whole(IntPtr h) { R r; GetWindowRect(h, out r); return Box(r); }
  public static double[] Frame(IntPtr h) { R r; if (DwmGetWindowAttribute(h, 9, out r, 16) != 0) return Whole(h); return Box(r); }
  public static double[] Client(IntPtr h) { R r; GetClientRect(h, out r); P p = new P(); ClientToScreen(h, ref p); return new double[] { p.X, p.Y, r.Rt, r.B }; }
}
'@
$null = [Win]::SetProcessDpiAwarenessContext([IntPtr](-4))
$apps = @{ ${apps} }
$A = [System.Windows.Automation.AutomationElement]
function Get-Canvas($root, $id) {
  if ($id) { $cond = New-Object System.Windows.Automation.PropertyCondition($A::AutomationIdProperty, $id) }
  else { $cond = New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, [System.Windows.Automation.ControlType]::Pane) }
  $best = $null; $size = 0
  foreach ($e in $root.FindAll('Descendants', $cond)) {
    $b = $e.Current.BoundingRectangle
    if ($b.IsEmpty -or $b.Width -lt 100 -or $b.Height -lt 100) { continue }
    if ($b.Width * $b.Height -gt $size) { $size = $b.Width * $b.Height; $best = @($b.X, $b.Y, $b.Width, $b.Height) }
  }
  return $best
}
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $n, $h = $line.Trim().Split(' ')
  $out = @{}
  try {
    $hwnd = [IntPtr][int64]$h
    $root = $A::FromHandle($hwnd)
    $out.app = (Get-Process -Id $root.Current.ProcessId).ProcessName.ToLower()
    $out.window = [Win]::Whole($hwnd); $out.frame = [Win]::Frame($hwnd); $out.client = [Win]::Client($hwnd)
    if ($apps.ContainsKey($out.app)) {
      # An app built on Chromium (Moko) only lists its parts once it is asked, a moment later.
      for ($i = 0; $i -lt 12; $i++) {
        $c = Get-Canvas $root $apps[$out.app]
        if ($c) { $out.canvas = $c; break }
        Start-Sleep -Milliseconds 150
      }
    }
  } catch { $out.error = $_.Exception.Message }
  [Console]::Out.WriteLine($n + ' ' + (ConvertTo-Json $out -Compress))
}
`
}

let helper: ChildProcessWithoutNullStreams | null = null
let failures = 0
let next = 1
let idle: NodeJS.Timeout | undefined
const waiting = new Map<number, (answer: string | null) => void>()

function stop(): void {
  clearTimeout(idle)
  const h = helper
  helper = null
  h?.kill()
  for (const done of [...waiting.values()]) done(null)
}

/** Whether Windows can be asked at all (not after it failed twice). */
export function canAskWindows(): boolean {
  return process.platform === 'win32' && failures < 2
}

function start(): ChildProcessWithoutNullStreams | null {
  if (helper) return helper
  // It didn't work twice (blocked by a policy, say): don't try at every pose.
  if (!canAskWindows()) return null
  const exe = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const h = spawn(exe, ['-NoProfile', '-NonInteractive', '-Command', script()], { windowsHide: true })
  helper = h
  let text = ''
  let errors = ''
  h.stdout.setEncoding('utf8')
  h.stdout.on('data', (d: string) => {
    text += d
    const lines = text.split(/\r?\n/)
    text = lines.pop() ?? ''
    for (const line of lines) {
      const at = line.indexOf(' ')
      waiting.get(Number(line.slice(0, at)))?.(line.slice(at + 1))
    }
  })
  h.stderr.on('data', (d: Buffer) => (errors = (errors + d.toString()).slice(-500)))
  // Writing to a helper that just ended must not crash the app.
  h.stdin.on('error', () => {})
  const ended = (why: string) => {
    if (helper !== h) return
    failures++
    log('warn', `Canvas lookup ended: ${why} ${errors}`.trim())
    stop()
  }
  h.on('error', (err) => ended(err.message))
  h.on('exit', (code) => ended(`exit code ${code}`))
  return h
}

app.on('will-quit', stop)

const toBox = (v: unknown): Box | undefined =>
  Array.isArray(v) && v.length === 4 && v.every((n) => Number.isFinite(n)) ? { x: v[0], y: v[1], width: v[2], height: v[3] } : undefined

/** What Windows says about a window (Electron's source id, "window:<handle>:0"); null when it can't be asked. */
export async function canvasInfo(sourceId: string): Promise<CanvasInfo | null> {
  const handle = /^window:(\d+):/.exec(sourceId)?.[1]
  const h = handle ? start() : null
  if (!h) return null
  clearTimeout(idle)
  idle = setTimeout(stop, IDLE_MS)
  idle.unref()
  const n = next++
  const answer = await new Promise<string | null>((resolve) => {
    const timer = setTimeout(() => {
      log('warn', 'Canvas lookup took too long; it starts again next time')
      failures++
      stop()
    }, ANSWER_MS)
    waiting.set(n, (a) => {
      clearTimeout(timer)
      waiting.delete(n)
      resolve(a)
    })
    h.stdin.write(`${n} ${handle}\r\n`)
  })
  if (!answer) return null
  try {
    const a = JSON.parse(answer) as Record<string, unknown>
    if (a.error) log('info', `Canvas lookup: ${String(a.error)}`)
    const [window, frame, client] = [toBox(a.window), toBox(a.frame), toBox(a.client)]
    if (!window || !frame || !client) return null
    failures = 0
    const canvas = toBox(a.canvas)
    return { window, frame, client, ...(canvas ? { canvas } : {}) }
  } catch {
    return null
  }
}
