import {invoke, rovo} from '@forge/bridge'
import {createRoot} from 'react-dom/client'
import {App} from './App'
import {createForgeClient} from './client'
import {createRovoLauncher} from './rovo'
import {ErrorBoundary} from './components/common'
import './styles/tokens.css'
import './styles/app.css'

const root = document.getElementById('root')
if (!root) throw new Error('TraceRivet root element is missing')
createRoot(root).render(
  <ErrorBoundary>
    <App client={createForgeClient(invoke)} rovo={createRovoLauncher(rovo)} />
  </ErrorBoundary>
)
