import type { ChatItem } from '@shared/types'
import { toolKind } from '@shared/steps'
import { NODES, type Node } from './activity-geometry'

/** The kind of place a tool call goes to: files, shell, network, browser... */
export function nodeOf(name: string): Node {
  if (/browser|playwright/i.test(name)) return 'browser'
  if (/memory/i.test(name)) return 'memory'
  if (name === 'Skill') return 'skills'
  const k = toolKind(name)
  if (k === 'run') return 'shell'
  if (k === 'read' || k === 'edit' || k === 'write' || k === 'search') return 'files'
  if (k === 'web') return 'network'
  if (k === 'agent') return 'agents'
  return 'model'
}

export interface Stats {
  count: Record<Node, number>
  failed: Record<Node, number>
  active: Set<Node>
  /** where the light runs: the place of the newest running tool, else the model while it thinks */
  target: Node | null
}

export function statsOf(items: ChatItem[], phase: { key: string }): Stats {
  const count = Object.fromEntries(NODES.map((n) => [n.id, 0])) as Record<Node, number>
  const failed = { ...count }
  const active = new Set<Node>()
  let target: Node | null = null
  for (const it of items) {
    if (it.kind === 'user') count.you++
    else if (it.kind === 'assistant' || it.kind === 'reasoning') count.model++
    else if (it.kind === 'tool') {
      const n = nodeOf(it.name)
      count[n]++
      if (it.status === 'error') failed[n]++
      if (it.status === 'running') {
        active.add(n)
        target = n
      }
    }
  }
  if (phase.key === 'think' || phase.key === 'answer' || phase.key === 'plan') active.add('model')
  const last = items[items.length - 1]
  if (last?.kind === 'user' && phase.key !== 'idle') active.add('you')
  if (!target && active.has('model')) target = 'model'
  return { count, failed, active, target }
}
