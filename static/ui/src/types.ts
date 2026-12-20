import type {
  API,
  Batch,
  Counts,
  Diff,
  Failure,
  Gap,
  RecordRow,
  Reply,
  Snapshot,
  Source,
  Status,
} from '../../../src/shared/contracts'

export type View = 'overview' | 'trace' | 'scope' | 'history'

export type Client = {
  call<K extends keyof API>(name: K, input: API[K][0]): Promise<Reply<API[K][1]>>
}

export type RevisionRef = {investigationId: string; revision: number}

export type Simulation = {
  gapId: string
  outcomeId: string
  diff: Diff & {simulation: true}
  ref: RevisionRef
}

export type Notice = {
  kind: 'error' | 'info' | 'success'
  text: string
  code?: Failure | string
  requestId?: string
  recovery?: string
}

export type ExposureFilter = 'all' | 'C' | 'U' | 'X'
export type LocationFilter = 'all' | 'shipped' | 'warehouse' | 'unknown'

export type BatchFilter = {
  exposure: ExposureFilter
  location: LocationFilter
  query: string
}

export type ActionDraft = {
  kind: 'gap' | 'batch'
  id: string
  type: 'evidence' | 'containment'
}

export type SetupFormValue = {
  projectKey: string
  issueTypeId: string
  defectKey: string
  datasetVersion: string
  pageRefs: {sop: string; deviation: string; change: string}
}

export type TraceResult = {
  edges: {from: string; to: string; sourceId: string; disputed: boolean}[]
  sources: Source[]
  reasons: string[]
  candidates: RecordRow[]
}

export type StatusValue = Status
export type SnapshotValue = Snapshot
export type CountsValue = Counts
export type BatchValue = Batch
export type GapValue = Gap
