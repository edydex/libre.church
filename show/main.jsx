// libre.show's entry: the Show app on its own (the libre.church app is ../index.html).
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import ShowApp from '../src/show/ShowApp.jsx'
import { applyTheme, readTheme } from '../src/lib/theme.js'
import '../src/styles.css'

applyTheme(readTheme())

createRoot(document.getElementById('root')).render(
  <StrictMode><BrowserRouter><ShowApp /></BrowserRouter></StrictMode>,
)
