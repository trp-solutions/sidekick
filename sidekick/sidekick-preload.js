const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sidekick', {
    openExternal: url => ipcRenderer.invoke('sidekick:openExternal', url),
});
