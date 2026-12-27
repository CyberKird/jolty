import { randomUUID } from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { Attachment, ChatItem, FileDiff, PlanStep } from '@shared/types'
import { firstLine } from '@shared/agent-cards'
import { truncate } from './format'
import { tr } from '@shared/i18n'

type Any = any

export function planItemSteps(text: string): PlanStep[] {
  const lines = text.split('\n').map((line) => line.match(/^\s*(?:\d+[.)]|[-*])\s+(.+)$/)?.[1]?.trim()).filter((line): line is string => Boolean(line))
  return (lines.length ? lines : [text.trim()]).filter(Boolean).map((step) => ({ text: step, status: 'pending' }))
}

function toolStatus(s: string | undefined): 'running' | 'done' | 'error' {
  if (s === 'completed') return 'done'
  if (s === 'failed' || s === 'declined') return 'error'
  return 'running'
}

function agentItem(item: Any, label: string, input: { prompt?: string }, key: string | undefined, status: 'running' | 'done' | 'error'): ChatItem {
  return {
    kind: 'tool',
    id: item.id,
    name: 'Agent',
    title: `Subagent: ${label}`,
    status,
    input: { description: label, ...input },
    // it works on after the call that started it
    ...(status === 'error' ? {} : { agent: { background: true, ...(key ? { key } : {}), ...(item.model ? { model: item.model } : {}) } })
  }
}

/** Converts one app-server thread item into a Jolty chat item (undefined = not shown). */
export function codexItem(item: Any, liveOutput?: string): ChatItem | undefined {
  switch (item?.type) {
    case 'userMessage': {
      const text = (item.content || []).filter((c: Any) => c.type === 'text').map((c: Any) => c.text).join('\n')
      return text ? { kind: 'user', id: item.id, text } : undefined
    }
    case 'agentMessage':
      return { kind: 'assistant', id: item.id, text: item.text || '' }
    case 'reasoning':
      return { kind: 'reasoning', id: item.id, text: (item.summary || []).join('\n\n') }
    case 'plan':
      return { kind: 'reasoning', id: item.id, text: item.text || '' }
    case 'commandExecution':
      return {
        kind: 'tool',
        id: item.id,
        name: 'Shell',
        title: `$ ${item.command}`,
        command: item.command,
        status: toolStatus(item.status),
        exitCode: typeof item.exitCode === 'number' ? item.exitCode : undefined,
        output: truncate(item.aggregatedOutput ?? liveOutput ?? '')
      }
    case 'fileChange': {
      const diffs: FileDiff[] = (item.changes || []).map((c: Any) => ({ path: c.path, kind: c.kind?.type || 'update', diff: truncate(c.diff || '', 30000) }))
      return { kind: 'tool', id: item.id, name: 'Edit', title: tr("Editează {join}", { join: diffs.map((d) => d.path).join(', ') }), status: toolStatus(item.status), diffs }
    }
    case 'mcpToolCall':
      return {
        kind: 'tool',
        id: item.id,
        name: `${item.server}/${item.tool}`,
        title: `${item.server} / ${item.tool}`,
        status: toolStatus(item.status),
        input: item.arguments,
        output: item.error ? String(item.error.message ?? JSON.stringify(item.error)) : item.result ? truncate(JSON.stringify(item.result.content ?? item.result, null, 2)) : undefined
      }
    case 'webSearch':
      return { kind: 'tool', id: item.id, name: 'WebSearch', title: tr("Caută pe web: {v0}", { v0: item.query ?? '' }), status: 'done' }
    // an agent the model starts, in the two ways Codex reports it (multi_agent, multi_agent_v2); the other calls about agents
    // (wait, send, close) show on the agent's own card
    case 'collabAgentToolCall': {
      if (item.tool !== 'spawnAgent') return undefined
      const prompt = String(item.prompt ?? '')
      const key = item.receiverThreadIds?.[0]
      return agentItem(item, firstLine(prompt), { prompt }, key, item.status === 'failed' ? 'error' : item.status === 'inProgress' ? 'running' : 'done')
    }
    case 'subAgentActivity':
      return item.kind === 'started' ? agentItem(item, String(item.agentPath ?? '').split('/').pop()!.replace(/_/g, ' '), {}, item.agentThreadId, 'done') : undefined
    case 'contextCompaction':
      return { kind: 'notice', id: item.id, text: tr("Conversația a fost compactată ca să încapă în context."), level: 'info' }
    default:
      return undefined
  }
}

/** Writes pictures and sounds to temp files, in their order: app-server takes both by path. */
export function mediaInput(media: Attachment[]): { type: 'localImage' | 'localAudio'; path: string }[] {
  const dir = path.join(os.tmpdir(), 'jolty-images')
  fs.mkdirSync(dir, { recursive: true })
  return media.map((img) => {
    const ext = img.mime.split('/')[1]?.replace('jpeg', 'jpg') || 'png'
    const file = path.join(dir, `${randomUUID()}.${ext}`)
    fs.writeFileSync(file, Buffer.from(img.data!, 'base64'))
    return { type: img.mime.startsWith('audio/') ? 'localAudio' : 'localImage', path: file }
  })
}
