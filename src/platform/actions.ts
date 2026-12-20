import {randomBytes} from 'node:crypto'
import type {Action, Dataset} from '../shared/contracts'
import {decodeUnitStates, type RevisionSnapshot} from '../engine/snapshot'
import {AppError} from './reply'
import {canonicalJson, digestOf} from './store'

// Server-owned action planning. Every field that reaches Jira is derived from
// the canonical saved revision, never from the browser.

export type AdfBlock = {kind: 'heading' | 'paragraph' | 'bullet'; text: string}
export type AdfDoc = {type: 'doc'; version: 1; content: unknown[]}

export type ActionProject = {id: string; key: string}
export type ActionIssueType = {id: string; name: string}
export type RankingEntry = {gapId: string; impact: number | null; shipped: number | null}

export type ActionImpact = {
  population: number
  shipped: number
  warehouse: number
  unknown: number
  states: {C: number; U: number; X: number}
}

export type ActionPlan = {
  action: Action
  actionIdentity: string
  correlationId: string
  summary: string
  blocks: AdfBlock[]
  description: AdfDoc
  bodyText: string
  labels: string[]
  impact: ActionImpact
  issueTypeId: string
  issueTypeName: string
  projectId: string
  projectKey: string
}

const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/
const MAX_BLOCKS = 200
const MAX_BLOCK_TEXT = 2000
const MAX_DOCUMENT_TEXT = 20000
const ACT = /^ACT-[a-f0-9]{16}$/
const CORRELATION = /^recalliq-[a-f0-9]{16}$/

export function canonicalAction(action: Action): Action {
  return {
    ref: {investigationId: action.ref.investigationId, revision: action.ref.revision},
    subject: {kind: action.subject.kind, id: action.subject.id},
    type: action.type,
    projectKey: action.projectKey,
  }
}

export function sameAction(left: Action, right: Action): boolean {
  return JSON.stringify(canonicalAction(left)) === JSON.stringify(canonicalAction(right))
}

// Deterministic across callers, preview tokens and request ids. The configured
// project identity is part of the tuple so two projects never share a key.
export function actionIdentity(action: Action, project: ActionProject): string {
  return `ACT-${digestOf([
    action.ref.investigationId,
    action.ref.revision,
    action.subject.kind,
    action.subject.id,
    action.type,
    project.id,
    project.key,
  ]).slice(0, 16)}`
}

export function correlationId(identity: string): string {
  if (!ACT.test(identity)) throw new AppError('INTERNAL', 'TraceRivet could not identify this action.')
  return `recalliq-${identity.slice(4)}`
}

// Both components are validated server-side; quoting keeps JQL values exact.
export function correlationJql(projectKey: string, correlation: string): string {
  if (!/^[A-Z][A-Z0-9_]{0,31}$/.test(projectKey)) throw new AppError('INVALID_INPUT', 'Check the configured Jira project.')
  if (!CORRELATION.test(correlation)) throw new AppError('INTERNAL', 'TraceRivet could not identify this action.')
  return `project = "${projectKey}" AND labels = "${correlation}"`
}

export function newPreviewToken(): string {
  return randomBytes(24).toString('hex')
}

export function newClaimId(): string {
  return randomBytes(16).toString('hex')
}

export function planAction(input: {
  dataset: Dataset
  snapshot: RevisionSnapshot
  ranking: readonly RankingEntry[]
  action: Action
  project: ActionProject
  issueType: ActionIssueType
}): ActionPlan {
  const {dataset, snapshot, ranking, action, project, issueType} = input
  if (
    action.ref.investigationId !== snapshot.investigationId ||
    action.ref.revision !== snapshot.revision
  ) {
    throw new AppError('STALE_REVISION', 'Reload the latest revision before retrying.')
  }
  if (action.projectKey !== project.key) {
    throw new AppError('INVALID_INPUT', 'Choose the configured Jira project.')
  }
  const identity = actionIdentity(action, project)
  const correlation = correlationId(identity)
  const units = decodeUnitStates(snapshot.units, {expectedUnits: snapshot.expectedUnits})
  const subjectLine =
    action.subject.kind === 'gap'
      ? `Selected subject: gap ${action.subject.id}`
      : `Selected subject: batch ${action.subject.id}`
  const common: AdfBlock[] = [
    {kind: 'paragraph', text: `Target Jira project: ${project.key} (${project.id})`},
    {kind: 'paragraph', text: `Issue type: ${issueType.name} (${issueType.id})`},
    {kind: 'paragraph', text: `Investigation: ${snapshot.investigationId} revision ${snapshot.revision}`},
    {
      kind: 'paragraph',
      text: `Supplier / part / lot: ${snapshot.lot.supplierId} / ${snapshot.lot.partId} / ${snapshot.lot.lotId}`,
    },
    {kind: 'paragraph', text: subjectLine},
    {
      kind: 'paragraph',
      text: `Synthetic demonstration data: physical manufacturing evidence is fixture dataset ${dataset.version}.`,
    },
    {kind: 'paragraph', text: `Correlation: ${correlation}`},
  ]

  if (action.type === 'evidence') {
    if (action.subject.kind !== 'gap') {
      throw new AppError('INVALID_INPUT', 'An evidence request must address a ranked investigation gap.')
    }
    const gap = snapshot.gaps.find((item) => item.gapId === action.subject.id)
    if (!gap) throw new AppError('INVALID_INPUT', 'Choose a gap from this saved investigation.')
    const selected = gap.unitIds.map((id) => {
      const unit = units.get(id)
      if (!unit || unit.batchId !== gap.batchId) {
        throw new AppError('INTERNAL', 'Stored TraceRivet investigation data is inconsistent. Contact the TraceRivet administrator.')
      }
      return unit
    })
    const impact = summarize(selected)
    const ranked = ranking.find((item) => item.gapId === gap.gapId)
    const modelledImpact = ranked?.impact ?? null
    const modelledShipped = ranked?.shipped ?? null
    if (gap.options.length > 0 && (modelledImpact === null || modelledShipped === null)) {
      throw new AppError('INTERNAL', 'Stored TraceRivet investigation data is inconsistent. Contact the TraceRivet administrator.')
    }
    if (
      modelledImpact !== null &&
      (modelledImpact > selected.length || modelledShipped === null || modelledShipped > impact.shipped)
    ) {
      throw new AppError('INTERNAL', 'Stored TraceRivet investigation data is inconsistent. Contact the TraceRivet administrator.')
    }
    const blocks: AdfBlock[] = [
      // Jira document copy is part of the immutable action contract: existing
      // reservations store this exact text and are reconciled against it.
      {kind: 'heading', text: 'RecallIQ evidence verification request'},
      ...common.slice(0, 5),
      {kind: 'paragraph', text: 'Requested action: evidence verification'},
      {
        kind: 'paragraph',
        text: `Gap population: ${impact.population} units (shipped ${impact.shipped}, warehouse ${impact.warehouse}, unknown ${impact.unknown})`,
      },
      {
        kind: 'paragraph',
        text:
          modelledImpact === null
            ? 'Potentially affected: impact is not modelled for this gap.'
            : `Potentially affected: ${modelledImpact} units, including ${modelledShipped} shipped.`,
      },
      {kind: 'paragraph', text: `Question: ${gap.question}`},
      {kind: 'paragraph', text: `Required evidence: ${gap.required}`},
      {kind: 'paragraph', text: `Responsible team: ${gap.team}`},
      {
        kind: 'paragraph',
        text:
          gap.options.length > 0
            ? `Admissible verified outcomes: ${gap.options.join(', ')}`
            : 'Admissible verified outcomes: none are modelled yet.',
      },
      {
        kind: 'paragraph',
        text:
          'Why this cannot be resolved safely: the saved classification keeps these units potential because physical consumption evidence is provisional, incomplete or disputed. A verified physical record is required.',
      },
      {
        kind: 'paragraph',
        text:
          'An approved deviation or change order is contextual evidence only. It is never proof that the part was installed.',
      },
      ...common.slice(5),
    ]
    const rendered = buildAdf(blocks)
    return {
      action,
      actionIdentity: identity,
      correlationId: correlation,
      summary: boundSummary(`RecallIQ evidence ${snapshot.lot.partId} lot ${snapshot.lot.lotId} ${gap.gapId}`),
      blocks,
      description: rendered.description,
      bodyText: rendered.bodyText,
      labels: labelsFor(correlation, 'evidence'),
      impact,
      issueTypeId: issueType.id,
      issueTypeName: issueType.name,
      projectId: project.id,
      projectKey: project.key,
    }
  }

  if (action.subject.kind !== 'batch') {
    throw new AppError('INVALID_INPUT', 'A containment request must address an exposed batch.')
  }
  const batch = snapshot.batches.find((item) => item.batchId === action.subject.id)
  if (!batch) throw new AppError('INVALID_INPUT', 'Choose a batch from this saved investigation.')
  const states = {
    C: total(batch.counts.C),
    U: total(batch.counts.U),
    X: total(batch.counts.X),
  }
  const impact: ActionImpact = {
    population: states.C + states.U + states.X,
    shipped: batch.counts.C.shipped + batch.counts.U.shipped + batch.counts.X.shipped,
    warehouse: batch.counts.C.warehouse + batch.counts.U.warehouse + batch.counts.X.warehouse,
    unknown: batch.counts.C.unknown + batch.counts.U.unknown + batch.counts.X.unknown,
    states,
  }
  if (states.C + states.U === 0) {
    throw new AppError('INVALID_INPUT', 'This batch has no confirmed or potential exposure to contain.')
  }
  const shown = batch.destinations.slice(0, 12)
  const destinations = [
    ...shown.map(
      (item) =>
        `${item.destinationId} [${item.id}] ${item.state}/${item.location}: ${item.units}`
    ),
    ...(batch.destinations.length > shown.length
      ? [`and ${batch.destinations.length - shown.length} more destination groups`]
      : []),
  ]
  const blocks: AdfBlock[] = [
    {kind: 'heading', text: 'RecallIQ containment review'},
    ...common.slice(0, 5),
    {kind: 'paragraph', text: 'Requested action: containment review'},
    {
      kind: 'paragraph',
      text: `Batch exposure: confirmed ${states.C}, potential ${states.U}, excluded ${states.X} (population ${impact.population}).`,
    },
    {
      kind: 'paragraph',
      text: `Confirmed units: shipped ${batch.counts.C.shipped}, warehouse ${batch.counts.C.warehouse}, unknown ${batch.counts.C.unknown}.`,
    },
    {
      kind: 'paragraph',
      text: `Potential units: shipped ${batch.counts.U.shipped}, warehouse ${batch.counts.U.warehouse}, unknown ${batch.counts.U.unknown}.`,
    },
    {
      kind: 'paragraph',
      text: `Excluded units: shipped ${batch.counts.X.shipped}, warehouse ${batch.counts.X.warehouse}, unknown ${batch.counts.X.unknown}.`,
    },
    {
      kind: 'paragraph',
      text: destinations.length > 0 ? `Destinations: ${destinations.join('; ')}` : 'Destinations: none recorded.',
    },
    {
      kind: 'paragraph',
      text:
        'Recommended human work: verify affected shipments, keep warehouse stock from release until physical provenance is checked, and resolve potential units with verified consumption records.',
    },
    {
      kind: 'paragraph',
      text:
        'This is a containment work item for human review. It is not an inventory hold, product recall or regulatory authorization, and no physical operation has been performed.',
    },
    ...common.slice(5),
  ]
  const rendered = buildAdf(blocks)
  return {
    action,
    actionIdentity: identity,
    correlationId: correlation,
    summary: boundSummary(
      `RecallIQ containment ${snapshot.lot.partId} lot ${snapshot.lot.lotId} ${batch.batchId}`
    ),
    blocks,
    description: rendered.description,
    bodyText: rendered.bodyText,
    labels: labelsFor(correlation, 'containment'),
    impact,
    issueTypeId: issueType.id,
    issueTypeName: issueType.name,
    projectId: project.id,
    projectKey: project.key,
  }
}

export function buildAdf(blocks: readonly AdfBlock[]): {description: AdfDoc; bodyText: string} {
  assertBlocks(blocks)
  const content: unknown[] = []
  const lines: string[] = []
  for (let index = 0; index < blocks.length; index++) {
    const block = blocks[index]
    if (block.kind === 'bullet') {
      const items: string[] = []
      while (index < blocks.length && blocks[index].kind === 'bullet') {
        items.push(blocks[index].text)
        index++
      }
      index--
      content.push({
        type: 'bulletList',
        content: items.map((text) => ({
          type: 'listItem',
          content: [{type: 'paragraph', content: [{type: 'text', text}]}],
        })),
      })
      lines.push(...items.map((text) => `- ${text}`))
    } else if (block.kind === 'heading') {
      content.push({type: 'heading', attrs: {level: 2}, content: [{type: 'text', text: block.text}]})
      lines.push(`## ${block.text}`)
    } else {
      content.push({type: 'paragraph', content: [{type: 'text', text: block.text}]})
      lines.push(block.text)
    }
  }
  return {description: {type: 'doc', version: 1, content}, bodyText: lines.join('\n')}
}

export function validateActionDocument(input: {
  action: Action
  project: ActionProject
  actionIdentity: string
  correlationId: string
  summary: string
  labels: readonly string[]
  blocks: readonly AdfBlock[]
  description: unknown
  bodyText: string
}): void {
  const rendered = buildAdf(input.blocks)
  // Stored descriptions round-trip through KVS, which does not preserve key
  // order, so this comparison is canonical rather than raw JSON text.
  if (
    canonicalJson(rendered.description) !== canonicalJson(input.description) ||
    rendered.bodyText !== input.bodyText ||
    input.actionIdentity !== actionIdentity(input.action, input.project) ||
    input.correlationId !== correlationId(input.actionIdentity) ||
    !input.labels.includes(input.correlationId) ||
    input.summary.length === 0 ||
    input.summary.length > 255
  ) {
    throw new AppError('INTERNAL', 'Stored TraceRivet action data is inconsistent. Contact the TraceRivet administrator.')
  }
}

// Links are built from the trusted invocation site and a validated issue key,
// never from an upstream or client-supplied URL.
export function issueUrl(siteUrl: string | undefined, issueKey: string): string {
  if (!/^[A-Z][A-Z0-9_]{0,31}-\d{1,10}$/.test(issueKey)) {
    throw new AppError('INTERNAL', 'TraceRivet could not verify the Jira issue identity.')
  }
  if (siteUrl) {
    try {
      const url = new URL(siteUrl)
      if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password) {
        return `${url.origin}/browse/${issueKey}`
      }
    } catch {
      // Fall through to the relative, trusted-key path.
    }
  }
  return `/browse/${issueKey}`
}

function labelsFor(correlation: string, type: Action['type']): string[] {
  return ['recalliq', correlation, `recalliq-${type}`]
}

function boundSummary(value: string): string {
  const summary = value.replace(CONTROL, ' ').trim()
  return summary.length <= 255 ? summary : summary.slice(0, 255)
}

function assertBlocks(blocks: readonly AdfBlock[]): void {
  if (!Array.isArray(blocks) || blocks.length === 0 || blocks.length > MAX_BLOCKS) {
    throw new Error('invalid action document')
  }
  let total = 0
  for (const block of blocks) {
    if (
      !block ||
      (block.kind !== 'heading' && block.kind !== 'paragraph' && block.kind !== 'bullet') ||
      typeof block.text !== 'string' ||
      block.text.trim().length === 0 ||
      block.text.length > MAX_BLOCK_TEXT ||
      CONTROL.test(block.text)
    ) {
      throw new Error('invalid action document')
    }
    total += block.text.length
  }
  if (total > MAX_DOCUMENT_TEXT) throw new Error('invalid action document')
}

function summarize(units: readonly {state: 'C' | 'U' | 'X'; location: 'shipped' | 'warehouse' | 'unknown'}[]): ActionImpact {
  const states = {C: 0, U: 0, X: 0}
  const impact: ActionImpact = {population: units.length, shipped: 0, warehouse: 0, unknown: 0, states}
  for (const unit of units) {
    states[unit.state]++
    impact[unit.location]++
  }
  return impact
}

function total(counts: {shipped: number; warehouse: number; unknown: number}): number {
  return counts.shipped + counts.warehouse + counts.unknown
}
