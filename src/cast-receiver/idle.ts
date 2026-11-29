import type { TvState } from '../lib/cast/messages'

/**
 * The TV's own idle close. Cast closes an app after a while with no Cast media playing, and Twitch and YouTube are not Cast
 * media, so the TV turns Cast's close off (`disableIdleTimeout`, main.tsx) and closes itself instead: a screen left on a
 * message or a pause does not stay up forever.
 */

/** Nothing playing (start screen, failure, offline, finished) this long with no key: the TV closes. */
export const IDLE_CLOSE_MS = 600_000
/** Paused this long with no key: only the still picture stays. */
export const PAUSED_HIDE_MS = 600_000
/** Paused this long with no key: the TV closes. */
export const PAUSED_CLOSE_MS = 1_800_000

export type IdleAction = 'none' | 'hide' | 'close'

/** `quietSince`: the later of the last key (or computer message) and the last change of state. */
export function idleAction(state: TvState, onAir: boolean, quietSince: number, now: number): IdleAction {
  const quiet = now - quietSince
  if (state === 'paused' && onAir) {
    if (quiet >= PAUSED_CLOSE_MS) return 'close'
    return quiet >= PAUSED_HIDE_MS ? 'hide' : 'none'
  }
  if (onAir && (state === 'playing' || state === 'tuning' || state === 'buffering')) return 'none'
  return quiet >= IDLE_CLOSE_MS ? 'close' : 'none'
}
