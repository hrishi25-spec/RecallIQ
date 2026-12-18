import type {Dataset, Lot, Source, Span} from '../shared/contracts.ts'
import {EngineError} from './errors.ts'
import type {Unit, UnitId} from './types.ts'
import {linkedPhysicalSources, resolveActiveRows} from './validate.ts'

export type NodeKind = 'lot' | 'assembly' | 'unit'
export type NodeId = string

export type GraphEdge = {
  from: NodeId
  to: NodeId
  kind: 'consumption' | 'assembly'
  recordId: string | null
  sourceIds: readonly string[]
  position: string | null
  span: Span
  disputed: boolean
}

export type PhysicalGraph = {
  forward: ReadonlyMap<NodeId, readonly GraphEdge[]>
  backward: ReadonlyMap<NodeId, readonly GraphEdge[]>
  info: ReadonlyMap<NodeId, {kinds: ReadonlySet<NodeKind>}>
}

export type TraceOptions = {unit?: Unit; maxNodes?: number}

export type Trace = {
  start: NodeId
  direction: 'forward' | 'backward'
  visited: readonly NodeId[]
  paths: readonly {nodes: readonly NodeId[]; edges: readonly GraphEdge[]; applicable: boolean}[]
  cycles: readonly {at: NodeId; stack: readonly NodeId[]}[]
  truncated: boolean
  complete: boolean
}

// Namespaced and JSON-encoded components make identities collision-safe across
// kinds and across identifiers that contain the same delimiter characters.
export function lotNode(lot: Pick<Lot, 'supplierId' | 'partId' | 'lotId'>): NodeId {
  return `lot:${JSON.stringify([lot.supplierId, lot.partId, lot.lotId.trim()])}`
}

export function assemblyNode(assemblyId: string): NodeId {
  return `assembly:${JSON.stringify(assemblyId)}`
}

export function unitNode(unit: UnitId): NodeId {
  return `unit:${JSON.stringify(unit)}`
}

function unitNumber(id: UnitId): number {
  const value = Number(id.slice(1))
  if (!Number.isSafeInteger(value)) throw new EngineError('INCOMPLETE_SCOPE')
  return value
}

function covers(span: Span, n: number): boolean {
  return span.first <= n && n <= span.last
}

function addNode(
  info: Map<NodeId, {kinds: Set<NodeKind>}>,
  id: NodeId,
  kind: NodeKind
): void {
  const entry = info.get(id) ?? {kinds: new Set<NodeKind>()}
  entry.kinds.add(kind)
  info.set(id, entry)
}

function addEdge(
  forward: Map<NodeId, GraphEdge[]>,
  backward: Map<NodeId, GraphEdge[]>,
  seen: Set<string>,
  edge: GraphEdge
): void {
  const key = [
    edge.from,
    edge.to,
    edge.kind,
    edge.recordId ?? '',
    edge.position ?? '',
    edge.span.first,
    edge.span.last,
    edge.sourceIds.join(','),
    edge.disputed ? '1' : '0',
  ].join('\u0000')
  if (seen.has(key)) return
  seen.add(key)
  const out = forward.get(edge.from) ?? []
  out.push(edge)
  forward.set(edge.from, out)
  const incoming = backward.get(edge.to) ?? []
  incoming.push(edge)
  backward.set(edge.to, incoming)
}

export function buildGraph(
  dataset: Dataset,
  population: ReadonlyMap<UnitId, Unit>,
  options: {activeRecordIds?: readonly string[]} = {}
): PhysicalGraph {
  const active = new Set(options.activeRecordIds ?? [])
  const rows = [...dataset.records, ...dataset.candidates.filter((row) => active.has(row.id))]
  const forward = new Map<NodeId, GraphEdge[]>()
  const backward = new Map<NodeId, GraphEdge[]>()
  const info = new Map<NodeId, {kinds: Set<NodeKind>}>()
  const seen = new Set<string>()

  for (const unit of population.values()) {
    const n = unitNumber(unit.unitId)
    const unitKey = unitNode(unit.unitId)
    const assemblyKey = assemblyNode(unit.assemblyId)
    addNode(info, unitKey, 'unit')
    addNode(info, assemblyKey, 'assembly')
    addEdge(forward, backward, seen, {
      from: assemblyKey,
      to: unitKey,
      kind: 'assembly',
      recordId: null,
      sourceIds: [],
      position: null,
      span: {first: n, last: n},
      disputed: false,
    })

    const local = rows.filter(
      (row) =>
        row.assemblyId === unit.assemblyId &&
        row.partId === unit.partId &&
        unit.requiredPositions.includes(row.position) &&
        covers(row, n)
    )
    for (const row of local) {
      const lotKey = lotNode(row)
      addNode(info, lotKey, 'lot')
      const disputed = local.some(
        (other) =>
          other.id !== row.id &&
          other.position === row.position &&
          (other.supplierId !== row.supplierId ||
            other.partId !== row.partId ||
            other.lotId.trim() !== row.lotId.trim())
      )
      addEdge(forward, backward, seen, {
        from: lotKey,
        to: unitKey,
        kind: 'consumption',
        recordId: row.id,
        sourceIds: linkedPhysicalSources(dataset, row)
          .map((source) => source.id)
          .sort(),
        position: row.position,
        span: {first: n, last: n},
        disputed,
      })
    }
  }

  return {forward, backward, info}
}

function edgeApplicable(edge: GraphEdge, unit: Unit | undefined): boolean {
  if (!unit) return true
  if (!covers(edge.span, unitNumber(unit.unitId))) return false
  return edge.position === null || unit.requiredPositions.includes(edge.position)
}

function compareEdges(left: GraphEdge, right: GraphEdge): number {
  return (
    left.span.first - right.span.first ||
    left.span.last - right.span.last ||
    (left.position ?? '').localeCompare(right.position ?? '') ||
    (left.recordId ?? '').localeCompare(right.recordId ?? '') ||
    left.from.localeCompare(right.from) ||
    left.to.localeCompare(right.to) ||
    left.sourceIds.join(',').localeCompare(right.sourceIds.join(','))
  )
}

export function trace(
  graph: PhysicalGraph,
  start: NodeId,
  direction: 'forward' | 'backward',
  options: TraceOptions = {}
): Trace {
  const maxNodes = options.maxNodes ?? 100_000
  if (!Number.isSafeInteger(maxNodes) || maxNodes < 1) throw new EngineError('INVALID_INPUT')

  const adjacency = direction === 'forward' ? graph.forward : graph.backward
  const visited = new Set<NodeId>([start])
  const paths: {nodes: NodeId[]; edges: GraphEdge[]; applicable: boolean}[] = []
  const cycles: {at: NodeId; stack: NodeId[]}[] = []
  const active: NodeId[] = []
  let truncated = false

  const walk = (node: NodeId, nodes: NodeId[], edges: GraphEdge[]): void => {
    if (truncated) return
    active.push(node)
    const outgoing = [...(adjacency.get(node) ?? [])].sort(compareEdges)
    for (const edge of outgoing) {
      if (!edgeApplicable(edge, options.unit)) continue
      const next = direction === 'forward' ? edge.to : edge.from
      if (active.includes(next)) {
        cycles.push({at: next, stack: [...active, next]})
        continue
      }
      const known = visited.has(next)
      if (!known) {
        if (visited.size >= maxNodes) {
          truncated = true
          break
        }
        visited.add(next)
      }
      // Every distinct parallel edge is evidence, even when its target node
      // was already visited through another record.
      const nextNodes = [...nodes, next]
      const nextEdges = [...edges, edge]
      paths.push({
        nodes: nextNodes,
        edges: nextEdges,
        applicable: nextEdges.every((item) => edgeApplicable(item, options.unit)),
      })
      if (!known) walk(next, nextNodes, nextEdges)
    }
    active.pop()
  }

  walk(start, [start], [])
  return {
    start,
    direction,
    visited: [...visited],
    paths,
    cycles,
    truncated,
    complete: !truncated,
  }
}

export type UnitExplanation = {
  backward: Trace
  sources: readonly Source[]
  activeRecordIds: readonly string[]
  supersededRecordIds: readonly string[]
  activeSourceIds: readonly string[]
  historicalSourceIds: readonly string[]
}

export function explainUnit(
  graph: PhysicalGraph,
  dataset: Dataset,
  unit: Unit,
  options: {activeRecordIds?: readonly string[]} = {}
): UnitExplanation {
  const active = new Set(options.activeRecordIds ?? [])
  const activeCandidates = dataset.candidates.filter((candidate) => active.has(candidate.id))
  const allById = new Map(
    [...dataset.records, ...dataset.candidates].map((row) => [row.id, row] as const)
  )
  const activeRecords = new Set<string>()
  const supersededRecords = new Set<string>()
  for (const position of unit.requiredPositions) {
    const resolved = resolveActiveRows(dataset, allById, activeCandidates, unit, position)
    for (const row of resolved.active) activeRecords.add(row.id)
    for (const id of resolved.superseded) supersededRecords.add(id)
  }

  const backward = trace(graph, unitNode(unit.unitId), 'backward', {unit})
  const sourceIds = new Set<string>()
  for (const path of backward.paths) {
    for (const edge of path.edges) for (const id of edge.sourceIds) sourceIds.add(id)
  }
  const allRows = [...dataset.records, ...dataset.candidates]
  const sourcesFor = (records: ReadonlySet<string>): Set<string> =>
    new Set(
      allRows
        .filter((row) => records.has(row.id))
        .flatMap((row) => linkedPhysicalSources(dataset, row).map((source) => source.id))
    )
  const activeSourceSet = sourcesFor(activeRecords)
  const historicalSourceSet = sourcesFor(supersededRecords)
  const sortedSources = [...sourceIds].sort()

  return {
    backward,
    sources: dataset.sources
      .filter((source) => sourceIds.has(source.id))
      .sort((left, right) => left.id.localeCompare(right.id)),
    activeRecordIds: [...activeRecords].sort(),
    supersededRecordIds: [...supersededRecords].sort(),
    activeSourceIds: sortedSources.filter((id) => activeSourceSet.has(id)),
    historicalSourceIds: sortedSources.filter((id) => historicalSourceSet.has(id)),
  }
}
