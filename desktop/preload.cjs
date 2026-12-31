// The only things the page can ask of the desktop shell. See secrets.cjs.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('moneyTabsSecrets', {
    get: (name) => ipcRenderer.invoke('secrets:get', name),
    set: (name, value) => ipcRenderer.invoke('secrets:set', name, value),
    remove: (name) => ipcRenderer.invoke('secrets:remove', name),
});
