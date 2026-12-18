import {createHash} from 'node:crypto'
import type {Config, Dataset} from '../shared/contracts'
import {configRecordSchema, dataRecordSchema, type ConfigRecord, type DataRecord} from './schemas'

// Installation-isolated Forge KVS persistence. Every write is create-only:
// configuration and demo data are immutable once published.
export type KV = {
  get<T>(key: string): Promise<T | undefined>
  set<T>(key: string, value: T, options?: {keyPolicy?: 'OVERRIDE' | 'FAIL_IF_EXISTS'}): Promise<void>
}

export type StoreErrorCode = 'CONFLICT' | 'STORAGE' | 'INTEGRITY' | 'OVERSIZE'

export class StoreError extends Error {
  readonly code: StoreErrorCode

  constructor(code: StoreErrorCode) {
    super(code)
    this.name = 'StoreError'
    this.code = code
  }
}

export const CONFIG_KEY = 'config:v1'
export const DATA_KEY = 'data:v1'
export const MAX_RECORD_BYTES = 128 * 1024

export type DataSeed = {
  datasetVersion: string
  fixtureVersion: string
  expectedUnits: number
  ranges: {
    register: Dataset['register']
    records: Dataset['records']
    candidates: Dataset['candidates']
    events: Dataset['events']
  }
  sourceVersions: Record<string, string>
}

export type InitResult = {
  state: 'created' | 'existing' | 'resumed'
  config: ConfigRecord
  data: DataRecord
}

// Only compact ranges and source versions are persisted. Source claims and
// any live document content stay out of storage: every field is allowlisted.
export function dataSeed(dataset: Dataset): DataSeed {
  const record = (row: Dataset['records'][number]) => ({
    first: row.first,
    last: row.last,
    id: row.id,
    assemblyId: row.assemblyId,
    supplierId: row.supplierId,
    partId: row.partId,
    lotId: row.lotId,
    position: row.position,
    verification: row.verification,
    ...(row.supersedesId ? {supersedesId: row.supersedesId} : {}),
  })
  return {
    datasetVersion: dataset.version,
    fixtureVersion: dataset.version,
    expectedUnits: dataset.expected,
    ranges: {
      register: dataset.register.map((row) => ({
        first: row.first,
        last: row.last,
        batchId: row.batchId,
        assemblyId: row.assemblyId,
        plant: row.plant,
        partId: row.partId,
        builtAt: row.builtAt,
        requiredPositions: [...row.requiredPositions],
      })),
      records: dataset.records.map(record),
      candidates: dataset.candidates.map(record),
      events: dataset.events.map((row) => ({
        first: row.first,
        last: row.last,
        eventId: row.eventId,
        observedAt: row.observedAt,
        state: row.state,
        destinationId: row.destinationId,
      })),
    },
    sourceVersions: Object.fromEntries(dataset.sources.map((source) => [source.id, source.version])),
  }
}

function canonical(value: unknown): string {
  if (value === undefined) return 'null'
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    const entries = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`)
    return `{${entries.join(',')}}`
  }
  return JSON.stringify(value)
}

// These SHA-256 values are integrity checksums, not cryptographic signatures:
// they detect accidental corruption, partial writes and version mismatches,
// but anyone able to write a record can recompute them. Installation
// isolation comes from the KVS namespace plus the embedded installationId
// check, never from the digest alone.
export function digestOf(value: unknown): string {
  return createHash('sha256').update(canonical(value)).digest('hex')
}

function dataDigest(record: Pick<DataRecord, 'datasetVersion' | 'fixtureVersion' | 'expectedUnits' | 'ranges' | 'sourceVersions'>): string {
  return digestOf({
    datasetVersion: record.datasetVersion,
    fixtureVersion: record.fixtureVersion,
    expectedUnits: record.expectedUnits,
    ranges: record.ranges,
    sourceVersions: record.sourceVersions,
  })
}

function normalizeMapping(mapping: Config): Config {
  const pageRefs: Config['pageRefs'] = {}
  if (mapping.pageRefs.sop) pageRefs.sop = mapping.pageRefs.sop
  if (mapping.pageRefs.deviation) pageRefs.deviation = mapping.pageRefs.deviation
  if (mapping.pageRefs.change) pageRefs.change = mapping.pageRefs.change
  return {
    projectKey: mapping.projectKey,
    issueTypeId: mapping.issueTypeId,
    defectKey: mapping.defectKey,
    pageRefs,
    datasetVersion: mapping.datasetVersion,
  }
}

function assertConsistent(config: ConfigRecord, data: DataRecord): void {
  if (config.mapping.datasetVersion !== data.datasetVersion) throw new StoreError('INTEGRITY')
}

export class PlatformStore {
  private readonly kv: KV
  private readonly installationId: string
  private readonly now: () => string

  constructor(kv: KV, installationId: string, now: () => string = () => new Date().toISOString()) {
    this.kv = kv
    this.installationId = installationId
    this.now = now
  }

  async readConfig(): Promise<ConfigRecord | null> {
    const raw = await this.read(CONFIG_KEY)
    if (raw === undefined) return null
    const parsed = configRecordSchema.safeParse(raw)
    if (!parsed.success || parsed.data.installationId !== this.installationId) {
      throw new StoreError('INTEGRITY')
    }
    if (digestOf(normalizeMapping(parsed.data.mapping)) !== parsed.data.mappingDigest) {
      throw new StoreError('INTEGRITY')
    }
    return parsed.data
  }

  async readData(): Promise<DataRecord | null> {
    const raw = await this.read(DATA_KEY)
    if (raw === undefined) return null
    const parsed = dataRecordSchema.safeParse(raw)
    if (!parsed.success || parsed.data.installationId !== this.installationId) {
      throw new StoreError('INTEGRITY')
    }
    if (parsed.data.fixtureVersion !== parsed.data.datasetVersion) throw new StoreError('INTEGRITY')
    if (dataDigest(parsed.data) !== parsed.data.datasetDigest) throw new StoreError('INTEGRITY')
    return parsed.data
  }

  async initialize(mapping: Config, seed: DataSeed): Promise<InitResult> {
    const normalized = normalizeMapping(mapping)
    const mappingDigest = digestOf(normalized)
    const datasetDigest = digestOf(seed)
    const at = this.now()
    const configCandidate = this.configRecord(normalized, mappingDigest, at)
    const dataCandidate = this.dataRecord(seed, datasetDigest, at)

    const existingConfig = await this.readConfig()
    const existingData = await this.readData()

    if (existingConfig) {
      if (existingConfig.mappingDigest !== mappingDigest) throw new StoreError('CONFLICT')
      if (!existingData) throw new StoreError('INTEGRITY')
      if (existingData.datasetDigest !== datasetDigest) throw new StoreError('CONFLICT')
      assertConsistent(existingConfig, existingData)
      return {state: 'existing', config: existingConfig, data: existingData}
    }

    let state: InitResult['state'] = 'created'
    let data = existingData
    if (data) {
      if (data.datasetDigest !== datasetDigest) throw new StoreError('CONFLICT')
      state = 'resumed'
    } else {
      const written = await this.createOnly(DATA_KEY, dataCandidate)
      if (written === 'exists') {
        data = await this.readData()
        if (!data || data.datasetDigest !== datasetDigest) throw new StoreError('CONFLICT')
        state = 'resumed'
      } else {
        data = dataCandidate
      }
    }

    const configWritten = await this.createOnly(CONFIG_KEY, configCandidate)
    if (configWritten === 'exists') {
      const config = await this.readConfig()
      if (!config || config.mappingDigest !== mappingDigest) throw new StoreError('CONFLICT')
      const finalData = await this.readData()
      if (!finalData) throw new StoreError('INTEGRITY')
      assertConsistent(config, finalData)
      return {state: 'existing', config, data: finalData}
    }

    assertConsistent(configCandidate, data)
    return {state, config: configCandidate, data}
  }

  private configRecord(mapping: Config, mappingDigest: string, at: string): ConfigRecord {
    const parsed = configRecordSchema.safeParse({
      schemaVersion: 1,
      kind: 'config',
      installationId: this.installationId,
      createdAt: at,
      mapping,
      mappingDigest,
    })
    if (!parsed.success) throw new StoreError('INTEGRITY')
    return parsed.data
  }

  private dataRecord(seed: DataSeed, datasetDigest: string, at: string): DataRecord {
    const parsed = dataRecordSchema.safeParse({
      schemaVersion: 1,
      kind: 'data',
      installationId: this.installationId,
      createdAt: at,
      datasetVersion: seed.datasetVersion,
      fixtureVersion: seed.fixtureVersion,
      sourceMode: 'fixture',
      expectedUnits: seed.expectedUnits,
      datasetDigest,
      ranges: seed.ranges,
      sourceVersions: seed.sourceVersions,
    })
    if (!parsed.success) throw new StoreError('INTEGRITY')
    return parsed.data
  }

  private async read(key: string): Promise<unknown> {
    try {
      return await this.kv.get(key)
    } catch {
      throw new StoreError('STORAGE')
    }
  }

  private async createOnly(key: string, value: unknown): Promise<'created' | 'exists'> {
    const bytes = new TextEncoder().encode(JSON.stringify(value)).length
    if (bytes > MAX_RECORD_BYTES) throw new StoreError('OVERSIZE')
    try {
      await this.kv.set(key, value, {keyPolicy: 'FAIL_IF_EXISTS'})
      return 'created'
    } catch {
      const current = await this.read(key)
      if (current !== undefined) return 'exists'
      throw new StoreError('STORAGE')
    }
  }
}
