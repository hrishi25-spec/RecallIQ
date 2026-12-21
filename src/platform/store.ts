import {createHash} from 'node:crypto'
import type {Config, Dataset, Gap, Lot} from '../shared/contracts'
import {EngineError} from '../engine/errors'
import {projectRevisionSnapshot} from '../engine/investigate'
import {validateRevisionSnapshot, type RevisionSnapshot} from '../engine/snapshot'
import {
  actionReservationSchema,
  actionResultSchema,
  configRecordSchema,
  dataRecordSchema,
  previewRecordSchema,
  revisionRecordSchema,
  type ActionReservation,
  type ActionResult,
  type ConfigRecord,
  type DataRecord,
  type PreviewRecord,
} from './schemas'

// Installation-isolated Forge KVS persistence. Every write is create-only:
// configuration and demo data are immutable once published.
export type KVTtl = {value: number; unit: 'SECONDS' | 'MINUTES' | 'HOURS' | 'DAYS'}
export type KV = {
  get<T>(key: string): Promise<T | undefined>
  set<T>(
    key: string,
    value: T,
    options?: {keyPolicy?: 'OVERRIDE' | 'FAIL_IF_EXISTS'; ttl?: KVTtl}
  ): Promise<void>
}

export type StoreErrorCode = 'CONFLICT' | 'STORAGE' | 'INTEGRITY' | 'OVERSIZE' | 'UNCERTAIN'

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
// The two-revision MVP reads consecutive keys directly. The bound is a safety
// limit for discovery, not an invitation to keep unlimited mutable history.
export const MAX_REVISIONS = 8

export type RevisionRankingEntry = {gapId: string; impact: number | null; shipped: number | null}

export type StoredRevision = {
  schemaVersion: 1
  kind: 'revision'
  installationId: string
  datasetDigest: string
  investigationId: string
  revision: number
  ranking: RevisionRankingEntry[]
  snapshot: RevisionSnapshot
  integrity: string
}

const INVESTIGATION_ID = /^INV-[a-f0-9]{16}$/
const ACTION_ID = /^ACT-[a-f0-9]{16}$/
const PREVIEW_TOKEN = /^[a-f0-9]{48}$/

export function previewKey(token: string): string {
  if (!PREVIEW_TOKEN.test(token)) throw new StoreError('INTEGRITY')
  return `preview:${token}`
}

export function actionKey(identity: string): string {
  if (!ACTION_ID.test(identity)) throw new StoreError('INTEGRITY')
  return `action:${identity}`
}

export function resultKey(identity: string): string {
  if (!ACTION_ID.test(identity)) throw new StoreError('INTEGRITY')
  return `result:${identity}`
}

export function investigationId(lot: Lot): string {
  const canonical = [lot.supplierId, lot.partId, lot.lotId.trim(), lot.datasetVersion]
  return `INV-${digestOf(canonical).slice(0, 16)}`
}

export function revisionKey(investigation: string, revision: number): string {
  if (!INVESTIGATION_ID.test(investigation)) throw new StoreError('INTEGRITY')
  if (!Number.isSafeInteger(revision) || revision < 1) throw new StoreError('INTEGRITY')
  return `rev:${investigation}:${revision}`
}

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

// Order-insensitive JSON text. KVS does not preserve object key order, so any
// structural equality or digest over stored records must use this form.
export function canonicalJson(value: unknown): string {
  if (value === undefined) return 'null'
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    const entries = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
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
  return createHash('sha256').update(canonicalJson(value)).digest('hex')
}

export type ReviewerPolicy = 'allowlist' | 'jira-admin'

// Absence is the legacy allowlist policy. Only the exact server-written marker
// enables the Jira administrator path.
export function reviewerPolicyOf(config: Pick<ConfigRecord, 'reviewerPolicy'>): ReviewerPolicy {
  return config.reviewerPolicy === 'jira-admin' ? 'jira-admin' : 'allowlist'
}

function reviewerPolicyDigest(installationId: string, mappingDigest: string, policy: 'jira-admin'): string {
  return digestOf({installationId, mappingDigest, reviewerPolicy: policy})
}

export function datasetDigestOf(
  record: Pick<DataRecord, 'datasetVersion' | 'fixtureVersion' | 'expectedUnits' | 'ranges' | 'sourceVersions'>
): string {
  return digestOf({
    datasetVersion: record.datasetVersion,
    fixtureVersion: record.fixtureVersion,
    expectedUnits: record.expectedUnits,
    ranges: record.ranges,
    sourceVersions: record.sourceVersions,
  })
}

function withoutIntegrity<T extends {integrity: string}>(record: T): Omit<T, 'integrity'> {
  const {integrity, ...rest} = record
  void integrity
  return rest
}

function revisionIntegrity(record: Omit<StoredRevision, 'integrity'>): string {
  return digestOf({
    installationId: record.installationId,
    datasetDigest: record.datasetDigest,
    investigationId: record.investigationId,
    revision: record.revision,
    ranking: record.ranking,
    snapshot: record.snapshot,
  })
}

// The stored ranking is server-computed, but it is still validated through the
// engine's canonical gap projection: every saved gap exactly once, options and
// scope unchanged, and impact/shipped consistent with the recorded units.
export function gapsWithRanking(
  snapshot: RevisionSnapshot,
  ranking: readonly RevisionRankingEntry[]
): Gap[] {
  const saved = new Map(snapshot.gaps.map((gap) => [gap.gapId, gap] as const))
  return ranking.map((entry) => {
    const gap = saved.get(entry.gapId)
    if (!gap) throw new EngineError('INVALID_INPUT')
    // The engine tolerates null for a modelled gap as a generic projection.
    // Persisted rankings are stricter: an unresolved gap with admissible
    // outcomes always has a computed impact, and null is reserved for
    // unmodelled gaps, never silently shown as zero.
    if (gap.options.length > 0 && entry.impact === null) throw new EngineError('INVALID_INPUT')
    if (gap.options.length === 0 && entry.impact !== null) throw new EngineError('INVALID_INPUT')
    return {...gap, impact: entry.impact, shipped: entry.shipped}
  })
}

function lotKey(lot: Lot): string {
  return JSON.stringify([lot.supplierId, lot.partId, lot.lotId.trim(), lot.datasetVersion])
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
    const policy = parsed.data.reviewerPolicy
    const policyDigest = parsed.data.reviewerPolicyDigest
    if ((policy === undefined) !== (policyDigest === undefined)) throw new StoreError('INTEGRITY')
    if (
      policy !== undefined &&
      policyDigest !== reviewerPolicyDigest(this.installationId, parsed.data.mappingDigest, policy)
    ) {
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
    if (datasetDigestOf(parsed.data) !== parsed.data.datasetDigest) throw new StoreError('INTEGRITY')
    return parsed.data
  }

  async initialize(
    mapping: Config,
    seed: DataSeed,
    reviewerPolicy: ReviewerPolicy = 'allowlist'
  ): Promise<InitResult> {
    const normalized = normalizeMapping(mapping)
    const mappingDigest = digestOf(normalized)
    const datasetDigest = digestOf(seed)
    const at = this.now()
    const configCandidate = this.configRecord(normalized, mappingDigest, at, reviewerPolicy)
    const dataCandidate = this.dataRecord(seed, datasetDigest, at)

    const existingConfig = await this.readConfig()
    const existingData = await this.readData()

    if (existingConfig) {
      if (existingConfig.mappingDigest !== mappingDigest) throw new StoreError('CONFLICT')
      if (reviewerPolicyOf(existingConfig) !== reviewerPolicy) throw new StoreError('CONFLICT')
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
      if (reviewerPolicyOf(config) !== reviewerPolicy) throw new StoreError('CONFLICT')
      const finalData = await this.readData()
      if (!finalData) throw new StoreError('INTEGRITY')
      assertConsistent(config, finalData)
      return {state: 'existing', config, data: finalData}
    }

    assertConsistent(configCandidate, data)
    return {state, config: configCandidate, data}
  }

  // Bounded consecutive-key discovery. A missing key normally ends history,
  // but one probe past it detects a hole or overflow rather than presenting a
  // shorter, fabricated history.
  async readRevisions(investigation: string): Promise<StoredRevision[]> {
    const revisions: StoredRevision[] = []
    for (let n = 1; n <= MAX_REVISIONS; n++) {
      const raw = await this.read(revisionKey(investigation, n))
      if (raw === undefined) {
        // A hole is only visible by scanning the remaining bounded keys: an
        // earlier missing key must never truncate a longer saved history.
        for (let probe = n + 1; probe <= MAX_REVISIONS + 1; probe++) {
          if ((await this.read(revisionKey(investigation, probe))) !== undefined) {
            throw new StoreError('INTEGRITY')
          }
        }
        break
      }
      const record = this.parseRevision(raw)
      if (record.revision !== n || record.investigationId !== investigation) {
        throw new StoreError('INTEGRITY')
      }
      if (n === 1 ? record.snapshot.parent !== null : record.snapshot.parent !== n - 1) {
        throw new StoreError('INTEGRITY')
      }
      const first = revisions[0]
      if (first) {
        if (
          record.snapshot.investigationId !== first.snapshot.investigationId ||
          record.snapshot.datasetVersion !== first.snapshot.datasetVersion ||
          record.snapshot.expectedUnits !== first.snapshot.expectedUnits ||
          record.snapshot.ruleVersion !== first.snapshot.ruleVersion ||
          lotKey(record.snapshot.lot) !== lotKey(first.snapshot.lot) ||
          record.datasetDigest !== first.datasetDigest
        ) {
          throw new StoreError('INTEGRITY')
        }
      }
      revisions.push(record)
    }
    if (revisions.length === MAX_REVISIONS) {
      if ((await this.read(revisionKey(investigation, MAX_REVISIONS + 1))) !== undefined) {
        throw new StoreError('INTEGRITY')
      }
    }
    return revisions
  }

  async readRevision(investigation: string, revision: number): Promise<StoredRevision | null> {
    if (!Number.isSafeInteger(revision) || revision < 1 || revision > MAX_REVISIONS) return null
    const revisions = await this.readRevisions(investigation)
    return revisions.find((record) => record.revision === revision) ?? null
  }

  // Complete snapshot in one create-only operation. A failed response is
  // reconciled by reading the exact attempted key: the same record means the
  // write happened, a different one means another writer won, and an unreadable
  // outcome stays uncertain instead of being retried blindly.
  async createRevision(
    snapshot: RevisionSnapshot,
    ranking: readonly RevisionRankingEntry[],
    datasetDigest: string
  ): Promise<'created' | 'exists' | 'reconciled'> {
    if (!Number.isSafeInteger(snapshot.revision) || snapshot.revision < 1 || snapshot.revision > MAX_REVISIONS) {
      throw new StoreError('INTEGRITY')
    }
    const base = {
      schemaVersion: 1 as const,
      kind: 'revision' as const,
      installationId: this.installationId,
      datasetDigest,
      investigationId: snapshot.investigationId,
      revision: snapshot.revision,
      ranking: ranking.map((entry) => ({...entry})),
      snapshot,
    }
    const record: StoredRevision = {...base, integrity: revisionIntegrity(base)}
    this.parseRevision(record)
    const bytes = new TextEncoder().encode(JSON.stringify(record)).length
    if (bytes > MAX_RECORD_BYTES) throw new StoreError('OVERSIZE')
    const key = revisionKey(snapshot.investigationId, snapshot.revision)
    try {
      await this.kv.set(key, record, {keyPolicy: 'FAIL_IF_EXISTS'})
      return 'created'
    } catch {
      let current: unknown
      try {
        current = await this.kv.get(key)
      } catch {
        throw new StoreError('UNCERTAIN')
      }
      if (current === undefined) throw new StoreError('STORAGE')
      let existing: StoredRevision
      try {
        existing = this.parseRevision(current)
      } catch {
        throw new StoreError('INTEGRITY')
      }
      return existing.integrity === record.integrity ? 'reconciled' : 'exists'
    }
  }

  private parseRevision(raw: unknown): StoredRevision {
    const parsed = revisionRecordSchema.safeParse(raw)
    if (!parsed.success) throw new StoreError('INTEGRITY')
    const record = parsed.data
    if (record.installationId !== this.installationId) throw new StoreError('INTEGRITY')
    const snapshot = record.snapshot as RevisionSnapshot
    if (!snapshot || typeof snapshot !== 'object') throw new StoreError('INTEGRITY')
    if (record.investigationId !== snapshot.investigationId || record.revision !== snapshot.revision) {
      throw new StoreError('INTEGRITY')
    }
    if (record.integrity !== revisionIntegrity({...record, snapshot})) throw new StoreError('INTEGRITY')
    try {
      validateRevisionSnapshot(snapshot)
      projectRevisionSnapshot(snapshot, gapsWithRanking(snapshot, record.ranking))
    } catch (error) {
      if (error instanceof EngineError) throw new StoreError('INTEGRITY')
      throw error
    }
    return {...record, snapshot}
  }

  async readPreview(token: string): Promise<PreviewRecord | null> {
    if (!PREVIEW_TOKEN.test(token)) return null
    const raw = await this.read(previewKey(token))
    return raw === undefined ? null : this.parsePreview(raw, token)
  }

  async createPreview(record: Omit<PreviewRecord, 'integrity'>): Promise<'created' | 'reconciled'> {
    const full = {...record, integrity: digestOf(record)} as PreviewRecord
    this.parsePreview(full, record.token)
    // Previews are worthless after their five-minute validity (plus a grace
    // window for concurrent confirmation), so the KVS entry expires. The
    // reservation and result records never expire.
    const outcome = await this.createImmutable(
      previewKey(record.token),
      full,
      (raw) => this.parsePreview(raw, record.token),
      {value: 10, unit: 'MINUTES'}
    )
    // A random token collision means stored data is inconsistent; it is never
    // resolved by overwriting the existing preview.
    if (outcome === 'exists') throw new StoreError('INTEGRITY')
    return outcome
  }

  async readActionReservation(identity: string): Promise<ActionReservation | null> {
    if (!ACTION_ID.test(identity)) return null
    const raw = await this.read(actionKey(identity))
    return raw === undefined ? null : this.parseReservation(raw, identity)
  }

  async reserveAction(
    record: Omit<ActionReservation, 'integrity'>
  ): Promise<{state: 'created' | 'reconciled' | 'exists'; record: ActionReservation}> {
    const full = {...record, integrity: digestOf(record)} as ActionReservation
    this.parseReservation(full, record.actionIdentity)
    const outcome = await this.createImmutable(actionKey(record.actionIdentity), full, (raw) =>
      this.parseReservation(raw, record.actionIdentity)
    )
    if (outcome === 'exists') {
      const existing = await this.readActionReservation(record.actionIdentity)
      if (!existing) throw new StoreError('INTEGRITY')
      return {state: 'exists', record: existing}
    }
    return {state: outcome, record: full}
  }

  async readActionResult(identity: string): Promise<ActionResult | null> {
    if (!ACTION_ID.test(identity)) return null
    const raw = await this.read(resultKey(identity))
    return raw === undefined ? null : this.parseResult(raw, identity)
  }

  async createActionResult(
    record: Omit<ActionResult, 'integrity'>
  ): Promise<{state: 'created' | 'reconciled' | 'exists'; record: ActionResult}> {
    const full = {...record, integrity: digestOf(record)} as ActionResult
    this.parseResult(full, record.actionIdentity)
    const outcome = await this.createImmutable(resultKey(record.actionIdentity), full, (raw) =>
      this.parseResult(raw, record.actionIdentity)
    )
    if (outcome === 'exists') {
      const existing = await this.readActionResult(record.actionIdentity)
      if (!existing) throw new StoreError('INTEGRITY')
      return {state: 'exists', record: existing}
    }
    return {state: outcome, record: full}
  }

  private parsePreview(raw: unknown, token: string): PreviewRecord {
    const parsed = previewRecordSchema.safeParse(raw)
    if (!parsed.success) throw new StoreError('INTEGRITY')
    const record = parsed.data
    if (record.installationId !== this.installationId || record.token !== token) {
      throw new StoreError('INTEGRITY')
    }
    if (record.integrity !== digestOf(withoutIntegrity(record))) throw new StoreError('INTEGRITY')
    if (
      record.action.ref.investigationId !== record.investigationId ||
      record.action.ref.revision !== record.revision ||
      Date.parse(record.expiresAt) <= Date.parse(record.createdAt)
    ) {
      throw new StoreError('INTEGRITY')
    }
    return record
  }

  private parseReservation(raw: unknown, identity: string): ActionReservation {
    const parsed = actionReservationSchema.safeParse(raw)
    if (!parsed.success) throw new StoreError('INTEGRITY')
    const record = parsed.data
    if (
      record.installationId !== this.installationId ||
      record.actionIdentity !== identity ||
      record.integrity !== digestOf(withoutIntegrity(record)) ||
      record.action.ref.investigationId !== record.investigationId ||
      record.action.ref.revision !== record.revision ||
      !record.labels.includes(record.correlationId)
    ) {
      throw new StoreError('INTEGRITY')
    }
    return record
  }

  private parseResult(raw: unknown, identity: string): ActionResult {
    const parsed = actionResultSchema.safeParse(raw)
    if (!parsed.success) throw new StoreError('INTEGRITY')
    const record = parsed.data
    if (
      record.installationId !== this.installationId ||
      record.actionIdentity !== identity ||
      record.integrity !== digestOf(withoutIntegrity(record)) ||
      !record.labels.includes(record.correlationId)
    ) {
      throw new StoreError('INTEGRITY')
    }
    return record
  }

  private async createImmutable<T extends {integrity: string}>(
    key: string,
    value: T,
    parse: (raw: unknown) => T,
    ttl?: KVTtl
  ): Promise<'created' | 'reconciled' | 'exists'> {
    const bytes = new TextEncoder().encode(JSON.stringify(value)).length
    if (bytes > MAX_RECORD_BYTES) throw new StoreError('OVERSIZE')
    try {
      await this.kv.set(key, value, {keyPolicy: 'FAIL_IF_EXISTS', ...(ttl ? {ttl} : {})})
      return 'created'
    } catch {
      let current: unknown
      try {
        current = await this.kv.get(key)
      } catch {
        throw new StoreError('UNCERTAIN')
      }
      if (current === undefined) throw new StoreError('STORAGE')
      const existing = parse(current)
      return existing.integrity === value.integrity ? 'reconciled' : 'exists'
    }
  }

  private configRecord(
    mapping: Config,
    mappingDigest: string,
    at: string,
    reviewerPolicy: ReviewerPolicy
  ): ConfigRecord {
    const parsed = configRecordSchema.safeParse({
      schemaVersion: 1,
      kind: 'config',
      installationId: this.installationId,
      createdAt: at,
      mapping,
      mappingDigest,
      ...(reviewerPolicy === 'jira-admin'
        ? {
            reviewerPolicy,
            reviewerPolicyDigest: reviewerPolicyDigest(this.installationId, mappingDigest, reviewerPolicy),
          }
        : {}),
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
