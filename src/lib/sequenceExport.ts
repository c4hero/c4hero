import type { ModelElement, View, Workspace } from '@/types/model'
import { buildFlowFrames, type FlowFrame, type FlowStepInfo } from './flowPlayback'

interface Participant {
  id: string
  alias: string
  name: string
  isActor: boolean
}

function collectParticipants(frames: readonly FlowFrame[]): Participant[] {
  const seen = new Map<string, Participant>()
  const usedAliases = new Set<string>()

  const makeAlias = (id: string): string => {
    const base = id.replace(/[^a-zA-Z0-9_]/g, '_').replace(/^(\d)/, 'e_$1') || 'p'
    let candidate = base
    let n = 2
    while (usedAliases.has(candidate)) candidate = `${base}_${n++}`
    usedAliases.add(candidate)
    return candidate
  }

  const add = (id: string, name: string, type?: ModelElement['type']) => {
    if (seen.has(id)) return
    seen.set(id, {
      id,
      alias: makeAlias(id),
      name,
      isActor: type === 'person',
    })
  }

  for (const frame of frames) {
    for (const step of frame.steps) {
      add(step.sourceId, step.sourceName, step.sourceType)
      add(step.destinationId, step.destinationName, step.destinationType)
    }
  }
  return Array.from(seen.values())
}

function sanitizeMermaidLabel(text: string): string {
  return text.replace(/[\r\n]+/g, ' ').replace(/:/g, ';').trim()
}

function sanitizePlantUmlQuoted(text: string): string {
  return text.replace(/[\r\n]+/g, ' ').replace(/"/g, "'").trim()
}

function formatStepLabel(step: FlowStepInfo, sanitize: (s: string) => string): string {
  const desc = step.description ? sanitize(step.description) : ''
  const tech = step.technology ? `[${sanitize(step.technology)}]` : ''
  const body = [desc, tech].filter(Boolean).join(' ')
  return body ? `${step.order}. ${body}` : `${step.order}.`
}

/** Export a dynamic view's interaction steps as a Mermaid `sequenceDiagram`.
 *  Parallel steps (sharing the same order) emit `par ... and ... end` blocks,
 *  and response / asynchronous steps use dashed arrows (`-->>`). */
export function exportDynamicViewAsMermaid(workspace: Workspace, view: View): string {
  const frames = buildFlowFrames(workspace, view)
  const participants = collectParticipants(frames)
  const aliasById = new Map(participants.map(p => [p.id, p.alias]))

  const lines: string[] = ['sequenceDiagram']
  const title = view.title?.trim() || view.key
  if (title) {
    lines.push(`    %% ${title.replace(/[\r\n]+/g, ' ')}`)
  }
  for (const p of participants) {
    const keyword = p.isActor ? 'actor' : 'participant'
    lines.push(`    ${keyword} ${p.alias} as ${sanitizeMermaidLabel(p.name)}`)
  }

  const emitStep = (step: FlowStepInfo, indent: string) => {
    const from = aliasById.get(step.sourceId) ?? step.sourceId
    const to = aliasById.get(step.destinationId) ?? step.destinationId
    const arrow = step.response || step.interactionStyle === 'Asynchronous' ? '-->>' : '->>'
    const label = formatStepLabel(step, sanitizeMermaidLabel)
    lines.push(`${indent}${from}${arrow}${to}: ${label}`)
  }

  for (const frame of frames) {
    if (frame.steps.length === 1) {
      emitStep(frame.steps[0], '    ')
    } else if (frame.steps.length > 1) {
      lines.push(`    par Step ${frame.order}`)
      frame.steps.forEach((step, idx) => {
        if (idx > 0) lines.push('    and')
        emitStep(step, '        ')
      })
      lines.push('    end')
    }
  }

  return `${lines.join('\n')}\n`
}

/** Export a dynamic view's interaction steps as a PlantUML sequence diagram.
 *  Parallel steps emit `par ... else ... end` blocks, and response /
 *  asynchronous steps use dashed arrows (`-->`). */
export function exportDynamicViewAsPlantUml(workspace: Workspace, view: View): string {
  const frames = buildFlowFrames(workspace, view)
  const participants = collectParticipants(frames)
  const aliasById = new Map(participants.map(p => [p.id, p.alias]))

  const lines: string[] = ['@startuml']
  const title = view.title?.trim() || view.key
  if (title) {
    lines.push(`title ${sanitizePlantUmlQuoted(title)}`)
  }
  for (const p of participants) {
    const keyword = p.isActor ? 'actor' : 'participant'
    lines.push(`${keyword} "${sanitizePlantUmlQuoted(p.name)}" as ${p.alias}`)
  }

  const emitStep = (step: FlowStepInfo, indent: string) => {
    const from = aliasById.get(step.sourceId) ?? step.sourceId
    const to = aliasById.get(step.destinationId) ?? step.destinationId
    const arrow = step.response || step.interactionStyle === 'Asynchronous' ? '-->' : '->'
    const label = formatStepLabel(step, s => s.replace(/[\r\n]+/g, ' ').trim())
    lines.push(`${indent}${from} ${arrow} ${to} : ${label}`)
  }

  for (const frame of frames) {
    if (frame.steps.length === 1) {
      emitStep(frame.steps[0], '')
    } else if (frame.steps.length > 1) {
      lines.push(`par Step ${frame.order}`)
      frame.steps.forEach((step, idx) => {
        if (idx > 0) lines.push('else')
        emitStep(step, '  ')
      })
      lines.push('end')
    }
  }

  lines.push('@enduml')
  return `${lines.join('\n')}\n`
}
