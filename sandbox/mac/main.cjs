// The app itself, as install.sh puts it in Applications. All it does is open the version of the
// sandbox in use (see versions.cjs): everything else, the window too, comes with each version, so
// the app stays the same when the sandbox updates.
const { app, dialog } = require('electron')
const { mkdirSync } = require('node:fs')
const { homedir } = require('node:os')
const { join } = require('node:path')
const versions = require('./versions.cjs')

const NAME = 'libre.church sandbox', HOME = process.env.SANDBOX_HOME || join(homedir(), '.libre.church-sandbox')
mkdirSync(HOME, { recursive: true })
app.setName(NAME)
app.setPath('userData', join(HOME, 'window'))

function open() {
  const name = versions.begin(HOME)
  if (!name) throw new Error('No version of the sandbox was found.')
  try { require(join(versions.folder(HOME, name), 'source', 'sandbox', 'mac', 'window.cjs')) } catch (error) {
    if (versions.back(HOME).current === name) throw error
    app.relaunch(); app.exit(0)
  }
}

if (!app.requestSingleInstanceLock()) app.quit()
else try { open() } catch (error) {
  app.whenReady().then(() => { dialog.showErrorBox('The sandbox could not open', `${error.message}\n\nInstall it again to repair it. Your practice church is kept.`); app.exit(1) })
}
