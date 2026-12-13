import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { injectAppearanceStylesheet } from '@/theme/appearance'
import './index.css'
import App from './App'

injectAppearanceStylesheet()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
