// Gives pages prompt(), which Electron leaves out.
const { contextBridge, ipcRenderer } = require('electron')
contextBridge.executeInMainWorld({ func: ask => { window.prompt = (message = '', value = '') => ask(String(message), String(value)) }, args: [(message, value) => ipcRenderer.sendSync('sandbox:prompt', message, value)] })
