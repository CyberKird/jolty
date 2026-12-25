import { useState } from 'react'
import type { PermissionDecision, PermissionRequest } from '@shared/types'
import { api, errMsg, useStore } from '../store'
import { PermissionCard } from './Messages'
import { QuestionCard } from './QuestionCard'

/** What a chat asks the user, with its answer sent to that chat: the same card in the conversation and on the "Waiting for you" page. */
export function RequestCard({ sessionId, req, ownKeys, onAnswered }: { sessionId: string; req: PermissionRequest; ownKeys?: boolean; onAnswered?: () => void }) {
  // the card has left the screen by the time the answer goes out: when it could not be delivered (the phone's line) it comes back
  const [tries, setTries] = useState(0)
  const answer = (d: PermissionDecision, answers?: Record<string, string>): void => {
    onAnswered?.()
    void api.sessions.respond(sessionId, req.id, d, answers).catch((err) => {
      useStore.getState().toast(errMsg(err), true)
      setTries((n) => n + 1)
    })
  }
  return req.questions?.length ? (
    <QuestionCard key={tries} req={req} ownKeys={ownKeys} onAnswer={(answers) => answer(answers ? 'allow' : 'deny', answers)} />
  ) : (
    <PermissionCard key={tries} req={req} onDecide={(d) => answer(d)} />
  )
}
