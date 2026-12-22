import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { RenderApi } from './api'

// All a render window can do: it has no document, core, files or account.
const api: RenderApi = {
  renderJob: () => ipcRenderer.invoke('render:job'),
  onRenderJob: (handler) => {
    const listener = () => handler()
    ipcRenderer.on('render:job', listener)
    return () => ipcRenderer.removeListener('render:job', listener)
  },
  saveImage: (image) => ipcRenderer.invoke('render:save', image) as Promise<string | null>,
  copyImage: (image) => ipcRenderer.invoke('render:copy', image) as Promise<void>,
  onMenu: (handler) => {
    const listener = (_e: IpcRendererEvent, command: string) => handler(command)
    ipcRenderer.on('menu', listener)
    return () => ipcRenderer.removeListener('menu', listener)
  },
}

contextBridge.exposeInMainWorld('openforgeRender', api)
