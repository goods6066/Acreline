import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { App } from './App'
import { CalculatorPage } from './sections/Calculator'
import './styles.css'

// No router: the Worker serves the app shell for /calculator, and the page
// picks itself from the path. Every other path is the landing page.
const path = window.location.pathname.replace(/\/+$/, '')
const page = path === '/calculator' ? <CalculatorPage /> : <App />

createRoot(document.getElementById('root')!).render(<StrictMode>{page}</StrictMode>)
