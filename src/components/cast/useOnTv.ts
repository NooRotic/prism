import { useState } from 'react'
import { useCast } from './castContext'

/**
 * Whether this page's channel is on the TV because it was sent from here. While it is, the page shows the cast panel where its
 * player was (one stream, not two). Stop casting brings the player back; a cast that ends by itself leaves the page silent
 * until Play here (phase 1's rule).
 */
export function useOnTv(): { onTv: boolean; ended: boolean; sent(): void; playHere(): void } {
  const { connected, endedBySelf, clearEnded } = useCast()
  const [sentHere, setSentHere] = useState(false)
  // Stop casting ends it at once: adjusted while rendering (React's pattern for state that follows other state), so the player
  // comes back in the same paint and no effect runs a second render.
  if (sentHere && !connected && !endedBySelf) setSentHere(false)
  return {
    onTv: sentHere && connected,
    ended: sentHere && !connected && endedBySelf,
    sent: () => setSentHere(true),
    playHere: () => {
      clearEnded()
      setSentHere(false)
    },
  }
}
