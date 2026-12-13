import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { App } from './App'
import { AccountPage } from './sections/Account'
import { AuthPage } from './sections/Auth'
import { CalculatorPage } from './sections/Calculator'
import './styles.css'

// No router: the Worker serves the app shell for every path, and the page picks
// itself from the path. Every other path is the landing page.
const path = window.location.pathname.replace(/\/+$/, '')
const page = (() => {
  switch (path) {
    case '/calculator':
      return <CalculatorPage />
    case '/signin':
      return <AuthPage mode="signin" />
    case '/signup':
      return <AuthPage mode="signup" />
    case '/account':
      return <AccountPage />
    default:
      return <App />
  }
})()

createRoot(document.getElementById('root')!).render(<StrictMode>{page}</StrictMode>)
