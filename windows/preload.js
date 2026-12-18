const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('novaNative', {
  platform: 'windows',
  openExternal: url => ipcRenderer.invoke('nova:open-external', url),
  launch: target => ipcRenderer.invoke('nova:launch', target),
  power: action => ipcRenderer.invoke('nova:power', action)
});
