import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChatItem } from '@shared/types'
import { api, useStore } from './store'

type Tool = Extract<ChatItem, { kind: 'tool' }>

const asked = new Map<string, Promise<Tool>>()

/** The whole of a call a phone got shortened (`short`), put in the conversation in its place. Asked once, however many want it at the same time. */
export function wholeItem(item: Tool): Promise<Tool> {
  if (!item.short) return Promise.resolve(item)
  const id = useStore.getState().activeId
  if (!id) return Promise.reject(new Error('no conversation open'))
  const key = `${id}/${item.id}/${item.status}`
  const running = asked.get(key)
  if (running) return running
  const p = api.sessions.item(id, item.id).then((whole) => {
    if (whole?.kind !== 'tool') throw new Error('not in the conversation any more')
    useStore.setState((s) => {
      const list = s.transcripts[id]
      return list ? { transcripts: { ...s.transcripts, [id]: list.map((x) => (x.id === item.id ? whole : x)) } } : {}
    })
    return whole
  })
  asked.set(key, p)
  const done = (): void => void asked.delete(key)
  p.then(done, done)
  return p
}

/** Brings the whole of a shortened call while its card is open. `again` tries once more after the line to the PC failed. */
export function useWholeItem(item: Tool, open: boolean): { failed: boolean; again: () => void } {
  const [failed, setFailed] = useState(false)
  // while a call runs, each of its updates comes shortened: read once when opened, and again when it is over
  const got = useRef('')
  const load = useCallback(() => {
    setFailed(false)
    wholeItem(item).then(() => (got.current = item.status), () => setFailed(true))
  }, [item])
  useEffect(() => {
    if (open && item.short && !(item.status === 'running' && got.current === 'running')) load()
  }, [open, item, load])
  return { failed, again: load }
}
