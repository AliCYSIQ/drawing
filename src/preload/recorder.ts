// The bridge of the hidden timelapse page: only what recording needs.
import { contextBridge, ipcRenderer } from 'electron'
import type { RecorderBridge, RecorderCommand } from '@shared/timelapse'

const bridge: RecorderBridge = {
  onCommand: (cb) => {
    ipcRenderer.on('recorder:command', (_e, n: number, command: RecorderCommand) => {
      cb(command).then(
        (value) => ipcRenderer.send('recorder:done', n, value),
        (err: unknown) => ipcRenderer.send('recorder:done', n, { pictures: 0, error: err instanceof Error ? err.message : String(err) })
      )
    })
    ipcRenderer.send('recorder:ready')
  },
  source: () => ipcRenderer.invoke('recorder:source'),
  canvas: (id) => ipcRenderer.invoke('recorder:canvas', id),
  mouse: () => ipcRenderer.invoke('recorder:mouse'),
  writeVideo: (data, position) => ipcRenderer.invoke('recorder:video', data, position),
  writeLine: (line) => ipcRenderer.invoke('recorder:line', line),
  problem: (message) => ipcRenderer.send('recorder:problem', message)
}

contextBridge.exposeInMainWorld('recorder', bridge)
