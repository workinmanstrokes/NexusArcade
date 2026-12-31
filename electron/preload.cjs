const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('arcadeDesktop', {
  isElectron: true,
  minimize: () => ipcRenderer.invoke('win:minimize'),
  toggleMaximize: () => ipcRenderer.invoke('win:maximize'),
  closeApp: () => ipcRenderer.invoke('win:close'),
  openFolder: (dirPath) => ipcRenderer.invoke('shell:open-folder', dirPath),
  launchDockedNative: (item, rect, forceGodot) =>
    ipcRenderer.invoke('stage:launch-native', { item, rect, forceGodot }),
  syncStageBounds: (rect) => ipcRenderer.invoke('stage:sync-bounds', rect),
  stopDockedNative: () => ipcRenderer.invoke('stage:stop-native'),
  onDockedExited: (cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on('stage:native-exited', handler);
    return () => ipcRenderer.removeListener('stage:native-exited', handler);
  }
});
