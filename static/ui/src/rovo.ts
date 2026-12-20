// Typed launcher boundary. The real Forge bridge is injected from main.tsx so
// the application, tests and local preview never import @forge/bridge directly.
export const AGENT_NAME = 'TraceRivet Analyst'
export const AGENT_KEY = 'tracerivet-analyst'

export type RovoLaunchPayload = {
  agentName: string
  agentKey: string
  prompt: string
}

export type RovoLauncher = {
  isEnabled(): Promise<boolean>
  open(payload: RovoLaunchPayload): Promise<void>
}

export type RovoBridge = {
  isEnabled(): Promise<boolean>
  open(payload: {
    type: 'forge'
    agentName: string
    agentKey: string
    prompt?: string
  }): Promise<void>
}

export function createRovoLauncher(bridge: RovoBridge): RovoLauncher {
  return {
    isEnabled: () => bridge.isEnabled(),
    open: (payload) =>
      bridge.open({
        type: 'forge',
        agentName: payload.agentName,
        agentKey: payload.agentKey,
        prompt: payload.prompt,
      }),
  }
}

export type RovoContextInput = {
  intent: string
  investigationId?: string
  revision?: number
  batchId?: string
  gapId?: string
  outcomeId?: string
  simulation?: boolean
}

const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/

function safeIdentifier(value: string | undefined): string | undefined {
  return value && IDENTIFIER.test(value) ? value : undefined
}

// Minimal context only: identifiers and intent. Evidence bodies, action tokens,
// credentials and arbitrary source text are never serialized into the prompt.
export function contextPrompt(input: RovoContextInput): string {
  const parts = [`Open ${AGENT_NAME}.`, `Intent: ${input.intent}.`]
  const investigation = safeIdentifier(input.investigationId)
  if (investigation) parts.push(`Investigation: ${investigation}.`)
  if (investigation && Number.isSafeInteger(input.revision) && (input.revision ?? 0) > 0) {
    parts.push(`Saved revision: ${input.revision}.`)
  }
  const batch = safeIdentifier(input.batchId)
  if (batch) parts.push(`Finished batch: ${batch}.`)
  const gap = safeIdentifier(input.gapId)
  if (gap) parts.push(`Evidence gap: ${gap}.`)
  const outcome = safeIdentifier(input.outcomeId)
  if (outcome) parts.push(`Permitted outcome: ${outcome}.`)
  if (input.simulation) {
    parts.push('This is a hypothetical simulation, not a saved decision.')
  }
  if (!investigation) {
    parts.push('No investigation is selected; ask me for the supplier, part and lot context.')
  }
  return parts.join(' ')
}
