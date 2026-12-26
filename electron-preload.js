const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('orbitWindow', {
  minimize: () => ipcRenderer.send('orbit-win:minimize'),
  toggleMaximize: () => ipcRenderer.send('orbit-win:toggle-maximize'),
  close: () => ipcRenderer.send('orbit-win:close'),
  isMaximized: () => ipcRenderer.invoke('orbit-win:is-maximized'),
  onMaximizedChange: cb => {
    const handler = (_e, isMax) => cb(Boolean(isMax));
    ipcRenderer.on('orbit-win:maximized', handler);
    return () => ipcRenderer.removeListener('orbit-win:maximized', handler);
  },
});
