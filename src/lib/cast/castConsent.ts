import { STORAGE_KEYS } from '../../config/storageKeys'

/**
 * Whether the viewer's account may go to the TV they cast to: their answer, remembered in this browser with the account it was
 * given for (spec 2026-12-16-cast-consent-design.md). Nothing of the account is sent without it. A blocked or full storage
 * never throws: the answer then lasts until the page is closed.
 */

export interface CastConsent {
  share: boolean
  /** The Twitch user id in use when it was given, or one of the two below. */
  account: string
}

/** The account of a viewer who is not signed in to Twitch (their Catch up queue can still go). */
export const SIGNED_OUT = 'none'
/** Signed in, with the profile that names the account still loading. */
export const NOT_LOADED = 'unknown'

/** `wait`: there is an answer, and whose it is cannot be told yet. Nobody is asked, and nothing is sent. */
export type CastAnswer = 'share' | 'keep' | 'ask' | 'wait'

type Listener = () => void

let current: CastConsent | null | undefined
/** What is above could not be written down, so storage has no say in it. */
let onlyHere = false
const listeners = new Set<Listener>()

function readStored(): CastConsent | null {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEYS.LOCAL_CAST_CONSENT) ?? 'null')
    if (typeof parsed !== 'object' || parsed === null) return null
    const { share, account } = parsed as Record<string, unknown>
    return typeof share === 'boolean' && typeof account === 'string' && account !== '' ? { share, account } : null
  } catch {
    return null
  }
}

/** Whether it could be written down. */
function writeStored(consent: CastConsent | null): boolean {
  // Written down as "unknown", it would count for whoever signs in next: it waits in memory until the account is known.
  if (consent?.account === NOT_LOADED) return false
  try {
    if (consent === null) localStorage.removeItem(STORAGE_KEYS.LOCAL_CAST_CONSENT)
    else localStorage.setItem(STORAGE_KEYS.LOCAL_CAST_CONSENT, JSON.stringify(consent))
    return true
  } catch {
    return false // storage blocked or full: the answer just is not remembered
  }
}

/** Reads storage again, for a page that may have missed what another tab did. An unchanged answer stays the same object. */
function readAgain(): void {
  if (onlyHere) return
  const stored = readStored()
  if (current === undefined || stored?.share !== current?.share || stored?.account !== current?.account) current = stored
}

function notify(): void {
  for (const listener of [...listeners]) listener()
}

/**
 * The stored answer, whoever it was given for. The same object until it changes, so it is safe to use as a store snapshot. With
 * nobody subscribed, what other tabs did went unheard, so it is read again: coming back from a page outside the layout must not
 * send the account on a yes taken back meanwhile.
 */
export function getCastConsent(): CastConsent | null {
  if (current === undefined || listeners.size === 0) readAgain()
  return current ?? null
}

/** Remembers an answer; null forgets it, so the next cast asks. */
export function setCastConsent(next: CastConsent | null): void {
  current = next
  onlyHere = !writeStored(next)
  notify()
}

export function subscribeCastConsent(listener: Listener): () => void {
  if (listeners.size === 0) readAgain()
  listeners.add(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== STORAGE_KEYS.LOCAL_CAST_CONSENT) return
    onlyHere = false
    readAgain() // answered, or taken back, in another tab
    listener()
  }
  // A page kept aside for the Back button hears no other tab while it is away.
  const onShow = () => {
    readAgain()
    listener()
  }
  window.addEventListener('storage', onStorage)
  window.addEventListener('pageshow', onShow)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
    window.removeEventListener('pageshow', onShow)
  }
}

/** What the stored answer means for the account in use. Another account, or signing in or out since, is asked again. */
export function castAnswer(consent: CastConsent | null, account: string): CastAnswer {
  if (consent === null) return 'ask'
  if (consent.account === account || (consent.account === NOT_LOADED && account !== SIGNED_OUT)) return consent.share ? 'share' : 'keep'
  return account === NOT_LOADED && consent.account !== SIGNED_OUT ? 'wait' : 'ask'
}

/** Forgets what was read from storage. For tests. */
export function resetCastConsentCache(): void {
  current = undefined
  onlyHere = false
  notify()
}
