// The Android app: sign-in links reach it as church.libre.app://callback?…, handed over by the
// libre.church web page. The web app works the same without any of this.
import { App } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'

export const isNativeApp = () => Capacitor.isNativePlatform()
export const APP_SCHEME = 'church.libre.app'

/** church.libre.app://callback?server=…&token=… → /callback?server=…&token=… */
export function appRoute(url) {
  try {
    const link = new URL(url)
    if (link.protocol !== `${APP_SCHEME}:` || link.host !== 'callback') return null
    return `/callback${link.search}`
  } catch { return null }
}

/** The same sign-in link, for the app (used by the web page on a phone). */
export function appLink(search) { return `${APP_SCHEME}://callback${search}` }

export function listenForAppLinks(navigate) {
  if (!isNativeApp()) return () => {}
  let handle
  App.getLaunchUrl().then(result => { const route = result?.url && appRoute(result.url); if (route) navigate(route) }).catch(() => {})
  App.addListener('appUrlOpen', event => { const route = appRoute(event.url); if (route) navigate(route) }).then(value => { handle = value })
  return () => { void handle?.remove() }
}
