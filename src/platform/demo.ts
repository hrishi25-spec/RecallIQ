import type {DataSeed} from './store'

// Compact projection of engine fixture v1. This keeps the Forge backend graph
// free of the engine's Node-style .ts imports; test/platform.test.mjs fails if
// it ever drifts from dataSeed(fixture()).
export type DocumentaryExpectation = {
  kind: 'defect' | 'sop' | 'deviation' | 'change'
  partId: string
  supplierId: string | null
  lotId: string | null
  assemblyId: string | null
  batchId: string | null
}

export const DEMO_SEED: DataSeed = {
  datasetVersion: 'v1',
  fixtureVersion: 'v1',
  expectedUnits: 2400,
  ranges: {
    register: [
      {
        first: 1,
        last: 840,
        batchId: 'B-201',
        assemblyId: 'A-102',
        plant: 'P1',
        partId: 'BC-BOLT',
        builtAt: '2026-12-17T09:00:00Z',
        requiredPositions: ['bolt'],
      },
      {
        first: 841,
        last: 1000,
        batchId: 'B-202',
        assemblyId: 'A-103',
        plant: 'P1',
        partId: 'BC-BOLT',
        builtAt: '2026-12-17T09:00:00Z',
        requiredPositions: ['bolt'],
      },
      {
        first: 1001,
        last: 2400,
        batchId: 'B-203',
        assemblyId: 'A-104',
        plant: 'P1',
        partId: 'BC-BOLT',
        builtAt: '2026-12-17T09:00:00Z',
        requiredPositions: ['bolt'],
      },
    ],
    records: [
      {
        first: 1,
        last: 840,
        id: 'PR-102',
        assemblyId: 'A-102',
        supplierId: 'S1',
        partId: 'BC-BOLT',
        lotId: '4471',
        position: 'bolt',
        verification: 'verified',
      },
      {
        first: 841,
        last: 1000,
        id: 'PR-103',
        assemblyId: 'A-103',
        supplierId: 'S1',
        partId: 'BC-BOLT',
        lotId: '4471',
        position: 'bolt',
        verification: 'provisional',
      },
      {
        first: 1001,
        last: 2400,
        id: 'PR-104',
        assemblyId: 'A-104',
        supplierId: 'S1',
        partId: 'BC-BOLT',
        lotId: '4472',
        position: 'bolt',
        verification: 'verified',
      },
    ],
    candidates: [
      {
        first: 841,
        last: 1000,
        id: 'REC-103-A',
        assemblyId: 'A-103',
        supplierId: 'S1',
        partId: 'BC-BOLT',
        lotId: '4471',
        position: 'bolt',
        verification: 'verified',
        supersedesId: 'PR-103',
      },
      {
        first: 841,
        last: 1000,
        id: 'REC-103-B',
        assemblyId: 'A-103',
        supplierId: 'S1',
        partId: 'BC-BOLT',
        lotId: '4472',
        position: 'bolt',
        verification: 'verified',
        supersedesId: 'PR-103',
      },
    ],
    events: [
      {
        first: 1,
        last: 520,
        eventId: 'SH-301',
        observedAt: '2026-12-17T11:00:00Z',
        state: 'shipped',
        destinationId: 'Dealer A',
      },
      {
        first: 521,
        last: 840,
        eventId: 'LOC-2',
        observedAt: '2026-12-17T11:00:00Z',
        state: 'warehouse',
        destinationId: 'WH-02',
      },
      {
        first: 841,
        last: 900,
        eventId: 'SH-302',
        observedAt: '2026-12-17T11:00:00Z',
        state: 'shipped',
        destinationId: 'Dealer B',
      },
      {
        first: 901,
        last: 1000,
        eventId: 'LOC-3',
        observedAt: '2026-12-17T11:00:00Z',
        state: 'warehouse',
        destinationId: 'WH-02',
      },
      {
        first: 1001,
        last: 1900,
        eventId: 'SH-303',
        observedAt: '2026-12-17T11:00:00Z',
        state: 'shipped',
        destinationId: 'Dealer C',
      },
      {
        first: 1901,
        last: 2400,
        eventId: 'LOC-4',
        observedAt: '2026-12-17T11:00:00Z',
        state: 'warehouse',
        destinationId: 'WH-02',
      },
    ],
  },
  sourceVersions: {
    'DEF-01': '1',
    'SOP-01': '1',
    'NEG-01': '1',
    'DEV-042': '1',
    'CO-017': '1',
    'PR-102': '1',
    'PR-103': '1',
    'PR-104': '1',
    'REC-103-A': '1',
    'REC-103-B': '1',
  },
}

// Logical documentary identities for fixture v1. The manufacturing context is
// derived from the fixture projection: the provisional consumption record
// anchors the investigated lot and assembly, the alternate-lot candidate
// anchors the approvals, and the register supplies part, supplier and batch.
// Site-specific Jira keys and Confluence page IDs never appear here.
export function documentaryExpectations(seed: DataSeed = DEMO_SEED): ReadonlyMap<string, DocumentaryExpectation> {
  const provisional = seed.ranges.records.find((record) => record.verification === 'provisional')
  if (!provisional) throw new Error('fixture v1 has no provisional consumption record')
  const register = seed.ranges.register.find((row) => row.assemblyId === provisional.assemblyId)
  if (!register) throw new Error('fixture v1 has no register entry for the provisional assembly')
  const alternate = seed.ranges.candidates.find(
    (row) => row.assemblyId === provisional.assemblyId && row.lotId !== provisional.lotId
  )
  if (!alternate) throw new Error('fixture v1 has no alternate-lot candidate')
  const alternateContext = {
    partId: register.partId,
    supplierId: provisional.supplierId,
    lotId: alternate.lotId,
    assemblyId: provisional.assemblyId,
    batchId: register.batchId,
  }
  return new Map([
    [
      'DEF-01',
      {
        kind: 'defect',
        partId: register.partId,
        supplierId: provisional.supplierId,
        lotId: provisional.lotId,
        assemblyId: null,
        batchId: null,
      },
    ],
    [
      'SOP-01',
      {kind: 'sop', partId: register.partId, supplierId: null, lotId: null, assemblyId: null, batchId: null},
    ],
    ['DEV-042', {kind: 'deviation', ...alternateContext}],
    ['CO-017', {kind: 'change', ...alternateContext}],
  ])
}
