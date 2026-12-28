// The practice church as a Mac app: a window for the sandbox, which this starts and stops, and which
// it keeps up to date. The app in Applications (main.cjs) opens the one of the version in use.
// Everything it runs and keeps is in ~/.libre.church-sandbox.
const { app, BrowserWindow, dialog, ipcMain, Menu, shell } = require('electron')
const { spawn } = require('node:child_process')
const { createWriteStream, existsSync } = require('node:fs')
const { createServer } = require('node:net')
const { homedir } = require('node:os')
const { join } = require('node:path')
const versions = require('./versions.cjs')

const NAME = 'libre.church sandbox', HOME = process.env.SANDBOX_HOME || join(homedir(), '.libre.church-sandbox')
const VERSION = join(__dirname, '..', '..', '..'), NODE = join(HOME, 'node', 'bin', 'node')
const page = name => join(__dirname, name)
// Pages see an ordinary Chrome.
app.userAgentFallback = app.userAgentFallback.replace(/(like Gecko\)).*(Chrome\/\S+).*/, '$1 $2 Safari/537.36')

let window = null, sandbox = null, address = null, said = 'Starting…', failed = null, quitting = false, again = false
const log = createWriteStream(join(HOME, 'app.log'), { flags: 'w' })

const inside = url => { try { const { protocol, hostname } = new URL(url); return protocol === 'http:' && (hostname === 'localhost' || hostname.endsWith('.localhost')) } catch { return false } }
const outside = url => { if (/^(https?|mailto|tel):/.test(url)) shell.openExternal(url) }

const free = port => new Promise(done => { const server = createServer().once('error', () => done(false)).once('listening', () => server.close(() => done(true))); server.listen(port, '127.0.0.1') })
/** The first seven free ports in a row: a sandbox started in Terminal may have the usual ones. */
async function freePorts() {
  for (let first = 4400; first < 9400; first += 100) if ((await Promise.all([0, 1, 2, 3, 4, 5, 6].map(next => free(first + next)))).every(Boolean)) return first
  throw new Error('No free ports were found.')
}

function tell(text, error = false) {
  said = text; failed = error ? text : null
  if (window && !address) window.webContents.executeJavaScript(`typeof say === 'function' && say(${JSON.stringify(text)}, ${error})`).catch(() => {})
}

async function start() {
  try {
    const port = await freePorts()
    if (quitting) return
    const started = spawn(NODE, [join(VERSION, 'source', 'sandbox', 'start.mjs'), '--no-open', `--port=${port}`],
      { cwd: join(VERSION, 'source'), env: { ...process.env, SANDBOX_DATA: join(HOME, 'data'), SANDBOX_BUILDS: join(VERSION, 'build') }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] })
    sandbox = started
    started.stdout.pipe(log, { end: false }); started.stderr.pipe(log, { end: false })
    let reason = null
    started.on('message', message => {
      if (message.type === 'say') tell(message.text)
      if (message.type === 'failed') reason = message.text
      if (message.type === 'open') { address = message.address; window?.loadURL(address); settled() }
    })
    started.once('error', error => { sandbox = null; tell(error.message, true) })
    started.once('exit', () => {
      sandbox = null
      if (quitting) return
      // A new version that does not start makes way for the one before it.
      if (!address && versions.read(HOME).tries && versions.back(HOME).note) { log.write(`${reason || 'It stopped.'}\n`); restart(); return }
      address = null
      tell(reason || 'The practice church stopped.', true)
      if (window) window.loadFile(page('opening.html'))
    })
  } catch (error) { tell(error.message, true) }
}

/*
 * Updates: a new version is prepared next to this one while the practice church stays open, and is
 * used the next time the app opens. It never restarts by itself: someone may be showing this to people.
 */
const EVERY = 4 * 60 * 60_000, SOON = process.env.SANDBOX_GITHUB ? 2000 : 30_000
let updater = null, stage = null, asked = false, notice = null, announced = null

function settled() {
  versions.confirm(HOME)
  const { note } = versions.read(HOME)
  if (note) { versions.write(HOME, { note: null }); show({ text: note }) }
  versions.tidy(HOME).catch(() => {}).then(() => { setTimeout(look, SOON); setInterval(look, EVERY) })
}
function look() {
  if (updater || quitting) return
  // Behind everything else this Mac is doing.
  const words = [NODE, page('update.mjs'), `--home=${HOME}`], [program, ...args] = existsSync('/usr/sbin/taskpolicy') ? ['/usr/sbin/taskpolicy', '-c', 'utility', ...words] : words
  let result = { type: 'failed' }
  updater = spawn(program, args, { stdio: ['ignore', 'pipe', 'pipe', 'ipc'], detached: true })
  updater.stdout.pipe(log, { end: false }); updater.stderr.pipe(log, { end: false })
  updater.on('message', message => {
    result = message
    if (message.type !== 'getting') return
    stage = 'getting'; menu()
    if (asked) say('A new version was found. It is being prepared in the background, and you will see a note when it is ready.')
  })
  updater.once('error', () => { updater = null })
  updater.once('exit', () => {
    updater = null
    if (quitting) return
    stage = result.type === 'ready' ? 'ready' : null; menu()
    const { next } = versions.read(HOME)
    if (stage && (asked || announced !== next)) { announced = next; asked = false; show({ text: 'A new version is ready. It will be used the next time you open the app.', button: 'Restart now' }) }
    else if (asked) say({ none: 'This is the newest version.', offline: 'GitHub could not be reached. Try again later.', space: 'There is a new version, but it needs 3 GB of free space.' }[result.type] ?? 'The new version could not be prepared. This one keeps working.')
  })
}
function say(message) { asked = false; dialog.showMessageBox(...[window, { message, buttons: ['OK'] }].filter(Boolean)) }
/** A small note in the corner of the window (drawn by preload.cjs). */
function show(next) { notice = next; if (window && address) window.webContents.send('sandbox:notice', notice) }
ipcMain.on('sandbox:notice', (_event, answer) => { notice = null; if (answer === 'restart') restart() })
function restart() { again = true; app.quit() }

function open() {
  if (window) { window.show(); window.focus(); return }
  window = new BrowserWindow({ width: 1480, height: 940, minWidth: 420, minHeight: 500, title: NAME, backgroundColor: '#f4f5f3', webPreferences: { preload: page('preload.cjs'), nodeIntegrationInSubFrames: true } })
  window.on('closed', () => { window = null })
  window.webContents.on('did-finish-load', () => { if (!address) tell(said, Boolean(failed)); else if (notice) show(notice) })
  if (address) window.loadURL(address); else window.loadFile(page('opening.html'))
}

app.on('web-contents-created', (_event, contents) => {
  contents.setWindowOpenHandler(({ url }) => {
    if (inside(url) || url === 'about:blank') return { action: 'allow', overrideBrowserWindowOptions: { width: 1180, height: 860, webPreferences: { preload: page('preload.cjs'), nodeIntegrationInSubFrames: true } } }
    outside(url)
    return { action: 'deny' }
  })
  // Only whole windows stay in the sandbox: a video inside a page may come from elsewhere.
  contents.on('will-navigate', event => { if (event.isMainFrame !== false && !inside(event.url)) { event.preventDefault(); outside(event.url) } })
  // Without this, a page with unsaved changes would silently keep its window from closing.
  contents.on('will-prevent-unload', event => {
    const answer = quitting ? 0 : dialog.showMessageBoxSync({ type: 'question', message: 'Leave this page?', detail: 'Changes you made may not be saved.', buttons: ['Leave', 'Stay'], defaultId: 0, cancelId: 1 })
    if (answer === 0) event.preventDefault()
  })
})

/** Pages ask with prompt(), which these windows do not have; the page waits for the answer. */
ipcMain.on('sandbox:prompt', (event, message, value) => {
  const parent = BrowserWindow.fromWebContents(event.sender), box = new BrowserWindow({ parent, modal: true, width: 460, height: 210, resizable: false, minimizable: false, maximizable: false, title: NAME, show: false, backgroundColor: '#ffffff' })
  let answered = false
  const answer = text => { if (answered) return; answered = true; event.returnValue = text; if (!box.isDestroyed()) box.destroy() }
  box.setMenu(null)
  box.on('closed', () => answer(null))
  box.loadFile(page('prompt.html')).then(() => { box.show(); return box.webContents.executeJavaScript(`ask(${JSON.stringify(String(message ?? ''))}, ${JSON.stringify(String(value ?? ''))})`, true) }).then(answer, () => answer(null))
})

function menu() {
  const update = stage === 'ready' ? { label: 'Restart to Update', click: restart } : stage ? { label: 'Preparing a New Version…', enabled: false } : { label: 'Check for Updates…', click: () => { asked = true; look() } }
  const start = { label: 'Back to the Tabs', accelerator: 'CmdOrCtrl+Shift+H', click: () => { open(); if (address) window.loadURL(address) } }
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ label: NAME, submenu: [{ role: 'about' }, update, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] }]
      : [{ label: 'File', submenu: [update, { role: 'quit' }] }]),
    { role: 'editMenu' },
    { label: 'View', submenu: [start, { role: 'reload' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
    { role: 'windowMenu' },
    { role: 'help', submenu: [{ label: 'Show the App’s Files', click: () => shell.openPath(HOME) }] },
  ]))
}

async function close() {
  const stopping = sandbox
  if (!stopping) return
  await new Promise(done => {
    const force = setTimeout(() => stopping.kill('SIGKILL'), 20_000)
    stopping.once('exit', () => { clearTimeout(force); done() })
    stopping.kill('SIGTERM')
  })
}

app.on('second-instance', open)
app.on('activate', open)
// As Mac apps do, it stays open without a window. Quit stops the practice church.
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
app.on('before-quit', event => {
  event.preventDefault()
  if (quitting) return
  quitting = true
  // An update that is not finished starts over the next time.
  if (updater?.pid) try { process.kill(-updater.pid, 'SIGKILL') } catch { /* it just finished */ }
  for (const item of BrowserWindow.getAllWindows()) item.hide()
  close().finally(() => { if (again) app.relaunch(); app.exit(0) })
})
app.whenReady().then(() => {
  const version = versions.about(HOME, versions.read(HOME).current)
  if (version) app.setAboutPanelOptions({ applicationName: NAME, applicationVersion: new Date(version.at).toLocaleDateString('en-US', { dateStyle: 'long' }), version: version.commit.slice(0, 7) })
  menu(); open(); start()
})
