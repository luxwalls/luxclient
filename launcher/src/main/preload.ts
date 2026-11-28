// Lux Client — preload: the only bridge between sandboxed renderer and main.
import { contextBridge, ipcRenderer } from 'electron';
import { LUX_IPC } from '../shared/ipc-types';

contextBridge.exposeInMainWorld('lux', {
  invoke: (channel: string, payload: unknown) => {
    if (!LUX_IPC.includes(channel)) {
      return Promise.resolve({ ok: false, error: `Unknown channel: ${channel}` });
    }
    return ipcRenderer.invoke(channel, payload);
  },
  on: (event: string, listener: (payload: unknown) => void) => {
    if (event !== 'lux:push') return;
    const wrapped = (_e: unknown, payload: unknown): void => listener(payload);
    ipcRenderer.on('lux:push', wrapped);
    return () => ipcRenderer.removeListener('lux:push', wrapped);
  }
});
