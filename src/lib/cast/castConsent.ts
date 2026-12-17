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

function writeStored(consent: CastConsent | null): void {
  // Written down as "unknown", it would count for whoever signs in next: it waits in memory until the account is known.
  if (consent?.account === NOT_LOADED) return
  try {
    if (consent === null) localStorage.removeItem(STORAGE_KEYS.LOCAL_CAST_CONSENT)
    else localStorage.setItem(STORAGE_KEYS.LOCAL_CAST_CONSENT, JSON.stringify(consent))
  } catch {
    /* storage blocked or full: the answer just is not remembered */
  }
}

function notify(): void {
  for (const listener of [...listeners]) listener()
}

/** The stored answer, whoever it was given for. The same object until it changes, so it is safe to use as a store snapshot. */
export function getCastConsent(): CastConsent | null {
  if (current === undefined) current = readStored()
  return current
}

/** Remembers an answer; null forgets it, so the next cast asks. */
export function setCastConsent(next: CastConsent | null): void {
  current = next
  writeStored(next)
  notify()
}

export function subscribeCastConsent(listener: Listener): () => void {
  listeners.add(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== STORAGE_KEYS.LOCAL_CAST_CONSENT) return
    current = readStored() // answered, or taken back, in another tab
    listener()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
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
  notify()
}
