import {Modal} from './common'
import mark from '../assets/brand/iris-bevel-mark.svg'

export function RovoDialog({onClose}: {onClose: () => void}) {
  return (
    <Modal title="TraceRivet Analyst" onClose={onClose}>
      <div className="tr-rovo">
        <img src={mark} alt="" width={44} height={44} />
        <div>
          <span className="tr-badge tr-badge--u">Rovo integration pending</span>
          <p>
            The TraceRivet Analyst agent is not connected in Phase 7A. No agent response is
            generated or imitated here.
          </p>
          <p className="tr-muted">
            Phase 7B will wire the documented Rovo mechanism and verify it against the same
            read-only engine explanations used by this dashboard.
          </p>
        </div>
      </div>
    </Modal>
  )
}
