import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App.jsx'
import { applyTheme, readTheme } from './lib/theme.js'
import { handoffRequest, rememberHandoff } from './lib/handoff.js'
import './styles.css'

applyTheme(readTheme())
// libre.show asked for the sign-in: remember it while the person chooses their church or signs in.
if (window.location.pathname === '/handoff') { const request = handoffRequest(); if (request) rememberHandoff(request) }

createRoot(document.getElementById('root')).render(
  <StrictMode><BrowserRouter><App /></BrowserRouter></StrictMode>,
)
