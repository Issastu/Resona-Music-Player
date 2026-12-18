import { createRoot } from 'react-dom/client'
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import './styles/tokens.css'
import './styles/base.css'
import './styles/controls.css'
import './styles/layout.css'
import './styles/views.css'
import { App } from './App'

// No StrictMode: its double-mount would create (and tear down) a second audio graph on startup.
createRoot(document.getElementById('root')!).render(<App />)
