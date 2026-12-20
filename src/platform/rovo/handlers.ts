import {randomUUID} from 'node:crypto'
import type {API, Diff, Failure, Reply} from '../../shared/contracts'
import {isConsentRequired} from '../http'
import type {ResolverHandler} from '../resolvers'
import {resolverContext} from './context'
import {
  projectBatchTrace,
  projectOutcomes,
  projectScope,
  type SourceCoverage,
} from './projections'
import {compareOutcomesInput, explainBatchInput, explainScopeInput} from './schemas'

export type RovoActionSuccess = {
  ok: true
  action: string
  data: unknown
  warnings: string[]
}

export type RovoActionFailure = {
  ok: false
  code: Failure
  recovery: string
  requestId?: string
}

export type RovoActionResult = RovoActionSuccess | RovoActionFailure

export type RovoActionHandler = (payload: unknown, context: unknown) => Promise<RovoActionResult>

export type RovoActionSet = {
  explainScope: RovoActionHandler
  explainBatch: RovoActionHandler
  compareOutcomes: RovoActionHandler
}

export type RovoActionDeps = {resolvers: Record<string, ResolverHandler>}

export function createRovoActions(deps: RovoActionDeps): RovoActionSet {
  // Delegating to the production resolver handlers keeps authorization,
  // revision validation, source redaction and projections identical to the
  // dashboard. Nothing here re-implements manufacturing classification.
  async function invoke<K extends keyof API>(
    name: K,
    payload: API[K][0],
    context: unknown
  ): Promise<Reply<API[K][1]>> {
    const handler = deps.resolvers[name]
    if (!handler) {
      return {
        requestId: randomUUID(),
        warnings: [],
        ok: false,
        code: 'INTERNAL',
        recovery: 'The requested TraceRivet action is unavailable.',
      }
    }
    try {
      const reply = await handler({payload, context: resolverContext(context)})
      return reply as Reply<API[K][1]>
    } catch (error) {
      if (isConsentRequired(error)) {
        return {
          requestId: randomUUID(),
          warnings: [],
          ok: false,
          code: 'SOURCE_UNAVAILABLE',
          recovery: 'Authorize TraceRivet to access Jira and Confluence, then retry.',
        }
      }
      return {
        requestId: randomUUID(),
        warnings: [],
        ok: false,
        code: 'INTERNAL',
        recovery: 'TraceRivet could not complete this action.',
      }
    }
  }

  function failure(reply: Reply<unknown>): RovoActionFailure {
    if (reply.ok) {
      return {ok: false, code: 'INTERNAL', recovery: 'TraceRivet could not complete this action.'}
    }
    return {ok: false, code: reply.code, recovery: reply.recovery, requestId: reply.requestId}
  }

  function invalid(fields: string): RovoActionFailure {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      recovery: `Correct the action input: ${fields}.`,
    }
  }

  async function explainScope(payload: unknown, context: unknown): Promise<RovoActionResult> {
    const parsed = explainScopeInput.safeParse(payload)
    if (!parsed.success) return invalid('investigationId, revision')
    const history = await invoke(
      'history',
      {investigationId: parsed.data.investigationId},
      context
    )
    if (!history.ok) {
      if (history.code === 'INVALID_INPUT' && parsed.data.revision === undefined) {
        return {
          ok: false,
          code: 'INVALID_INPUT',
          recovery:
            'No saved investigation was found. Open TraceRivet and investigate the relevant supplier lot first.',
        }
      }
      return failure(history)
    }
    const revisions = history.data.revisions
    const head = revisions[0]
    if (!head) {
      return {
        ok: false,
        code: 'INVALID_INPUT',
        recovery: 'No saved investigation was found. Open TraceRivet and investigate the supplier lot first.',
      }
    }
    const selected =
      parsed.data.revision === undefined
        ? head
        : revisions.find((item) => item.revision === parsed.data.revision)
    if (!selected) {
      return {
        ok: false,
        code: 'INVALID_INPUT',
        recovery: 'Choose a saved revision from this investigation.',
      }
    }
    const status = await invoke('status', null, context)
    const historical = selected.revision !== head.revision
    const coverageNote = historical
      ? 'Source coverage reflects the current live state, not the state recorded at this historical revision.'
      : status.ok
        ? undefined
        : `Live source coverage could not be read: ${status.recovery}`
    const coverage: SourceCoverage = {
      asOf: 'current',
      jira: status.ok ? status.data.jira : 'unknown',
      confluence: status.ok ? status.data.confluence : 'unknown',
      ...(coverageNote ? {note: coverageNote} : {}),
    }
    return {
      ok: true,
      action: 'explain-investigation-scope',
      data: projectScope(selected, head.revision, coverage),
      warnings: boundedWarnings([
        ...history.warnings,
        ...(status.ok ? status.warnings : [status.recovery]),
      ]),
    }
  }

  async function explainBatch(payload: unknown, context: unknown): Promise<RovoActionResult> {
    const parsed = explainBatchInput.safeParse(payload)
    if (!parsed.success) return invalid('investigationId, revision, batchId')
    const reply = await invoke(
      'explain',
      {
        ref: {
          investigationId: parsed.data.investigationId,
          revision: parsed.data.revision,
        },
        batchId: parsed.data.batchId,
      },
      context
    )
    if (!reply.ok) return failure(reply)
    const history = await invoke(
      'history',
      {
        investigationId: parsed.data.investigationId,
        revision: parsed.data.revision,
      },
      context
    )
    const batch = history.ok ? history.data.revisions[0]?.batches.find((item) => item.batchId === parsed.data.batchId) : undefined
    return {
      ok: true,
      action: 'explain-batch-trace',
      data: projectBatchTrace(parsed.data.batchId, batch, reply.data),
      warnings: boundedWarnings([
        ...reply.warnings,
        ...(history.ok ? [] : [`Batch exposure summary unavailable: ${history.recovery}`]),
      ]),
    }
  }

  async function compareOutcomes(payload: unknown, context: unknown): Promise<RovoActionResult> {
    const parsed = compareOutcomesInput.safeParse(payload)
    if (!parsed.success) return invalid('investigationId, revision, gapId, outcomeId')
    const ref = {
      investigationId: parsed.data.investigationId,
      revision: parsed.data.revision,
    }
    const history = await invoke(
      'history',
      {investigationId: ref.investigationId, revision: ref.revision},
      context
    )
    if (!history.ok) return failure(history)
    const snapshot = history.data.revisions[0]
    if (!snapshot) {
      return {
        ok: false,
        code: 'INVALID_INPUT',
        recovery: 'Choose a saved revision from this investigation.',
      }
    }
    const gap = snapshot.gaps.find((item) => item.gapId === parsed.data.gapId)
    if (!gap) {
      return {
        ok: false,
        code: 'INVALID_INPUT',
        recovery: 'Choose an evidence gap from this saved revision.',
      }
    }
    if (parsed.data.outcomeId !== undefined && !gap.options.includes(parsed.data.outcomeId)) {
      return {
        ok: false,
        code: 'INVALID_INPUT',
        recovery: 'Choose a permitted outcome modelled for this gap.',
      }
    }
    const outcomes = parsed.data.outcomeId
      ? [parsed.data.outcomeId]
      : gap.options.slice(0, 3)
    if (outcomes.length === 0) {
      return {
        ok: false,
        code: 'INVALID_INPUT',
        recovery: 'No admissible outcome is modelled for this gap.',
      }
    }

    const results: {outcomeId: string; diff: Diff}[] = []
    const warnings: string[] = [...history.warnings]
    for (const outcomeId of outcomes) {
      const reply = await invoke(
        'simulate',
        {ref, gapId: parsed.data.gapId, outcomeId},
        context
      )
      if (!reply.ok) return failure(reply)
      results.push({outcomeId, diff: reply.data})
      warnings.push(...reply.warnings)
    }
    return {
      ok: true,
      action: 'compare-hypothetical-outcomes',
      data: projectOutcomes(snapshot, gap, results),
      warnings: boundedWarnings(warnings),
    }
  }

  return {explainScope, explainBatch, compareOutcomes}
}

function boundedWarnings(values: readonly string[]): string[] {
  return [...new Set(values.filter((value) => typeof value === 'string' && value.length > 0))].slice(
    0,
    20
  )
}
