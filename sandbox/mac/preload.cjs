// Gives pages prompt(), which Electron leaves out, and draws the app's own notes in the corner.
const { contextBridge, ipcRenderer } = require('electron')
contextBridge.executeInMainWorld({ func: ask => { window.prompt = (message = '', value = '') => ask(String(message), String(value)) }, args: [(message, value) => ipcRenderer.sendSync('sandbox:prompt', message, value)] })

let shown = null
if (window === window.top) ipcRenderer.on('sandbox:notice', (_event, { text, button }) => {
  shown?.remove()
  shown = document.createElement('div'); shown.id = 'sandbox-notice'
  shown.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647'
  const box = document.createElement('div'), words = document.createElement('span')
  box.setAttribute('role', 'status'); words.textContent = text
  box.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;max-width:380px;padding:12px 14px;border:1px solid #c9d0cb;border-radius:8px;background:#fff;color:#1d2320;font:14px/1.4 system-ui,sans-serif;box-shadow:0 2px 10px rgba(0,0,0,.12)'
  words.style.cssText = 'flex:1 1 220px'
  const add = (label, answer) => {
    const item = document.createElement('button')
    item.type = 'button'; item.textContent = label; item.style.cssText = 'padding:6px 10px;border:1px solid #9aa59e;border-radius:6px;background:#fff;color:inherit;font:inherit;cursor:pointer'
    item.addEventListener('click', () => { shown.remove(); ipcRenderer.send('sandbox:notice', answer) })
    return item
  }
  box.append(words, ...(button ? [add(button, 'restart')] : []), add(button ? 'Later' : 'OK', 'later'))
  // The page's own styles do not reach it here.
  shown.attachShadow({ mode: 'open' }).append(box)
  document.body.append(shown)
})
