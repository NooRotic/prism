import type { TwitchListEntry } from '../lib/cast/messages'
import { LIVE_REFRESH_MS, toTwitchLive, type LiveRow } from '../lib/cast/twitchLive'

/**
 * The TV's Twitch sign-in: the token a computer handed over, checked with Twitch, and who of that account's follows is live,
 * fetched by the TV itself every minute (spec 2026-12-03-tv-twitch-sign-in-design.md, "The TV's side").
 *
 * The token lives only here, in memory. It goes only to Twitch's two API hosts, in headers; nothing this module shows, keeps
 * or throws carries it (an error is reduced to its status). Other modules reach Twitch through `helix`, which signs the call
 * without handing the token out.
 */

const VALIDATE_URL = 'https://id.twitch.tv/oauth2/validate'
const HELIX = 'https://api.twitch.tv/helix'
const SCOPE = 'user:read:follows'
/** Two pages of 100: `MAX_LIST`. */
const PAGES = 2
/** A channel that answers offline brings the next fetch forward, if the last one started longer ago than this. */
export const EARLY_FLOOR_MS = 30_000
/** Twitch requires an app to check a user token every hour. */
export const CHECK_EVERY_MS = 3_600_000

/** What the module needs of `fetch`: the page's own, taken before anyone else's script could replace it. */
export type FetchFn = (url: string, init?: RequestInit) => Promise<{ status: number; json(): Promise<unknown> }>

export interface SignInView {
  /** A token has arrived on this TV at some point: the debug line says where Twitch Live comes from only after that. */
  given: boolean
  signedIn: boolean
  /** The TV's own last good fetch (entries keep their identity when a fetch brings the same list). */
  own: { entries: TwitchListEntry[]; at: number } | null
  /** The last fetch failed in a way that keeps the sign-in. */
  failing: boolean
  /** login -> Twitch user id, from the TV's own rows (for raids). */
  ids: ReadonlyMap<string, string>
}

export interface HelixAnswer {
  status: number
  body: unknown
}

export interface TwitchSignIn {
  give(token: string | null, from: string): void
  /** A Twitch channel answered offline: one early fetch if the last started over 30 s ago. */
  wentOffline(): void
  /** An authorized Helix call (path from `/`); status 0 when not signed in or the network failed. A 401 drops the sign-in. */
  helix(path: string, init?: { method?: 'GET' | 'POST' | 'DELETE'; body?: unknown }): Promise<HelixAnswer>
  view(): SignInView
  subscribe(listener: () => void): () => void
  dispose(): void
}

interface InUse {
  token: string
  from: string
  /** Which arrival this token was: a later good one replaces it, an earlier one never does. */
  seq: number
  clientId: string
  userId: string
  expiresAt: number | null
}

type Check = { kind: 'good'; clientId: string; userId: string; expiresAt: number | null } | { kind: 'refused' } | { kind: 'unknown' }

const NOT_SIGNED_IN: SignInView = { given: false, signedIn: false, own: null, failing: false, ids: new Map() }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)
const sameEntries = (a: TwitchListEntry[], b: TwitchListEntry[]): boolean => a.length === b.length && JSON.stringify(a) === JSON.stringify(b)

/** What Twitch Live shows (spec rule 6): the TV's own while its fetch works, else the newer of its own and the computer's. */
export function twitchLiveFrom(view: SignInView, sent: { entries: TwitchListEntry[]; at: number } | null): TwitchListEntry[] {
  const { own } = view
  if (view.signedIn && !view.failing && own) return own.entries
  if (own && sent) return own.at >= sent.at ? own.entries : sent.entries
  return own?.entries ?? sent?.entries ?? []
}

export function createTwitchSignIn(fetchFn: FetchFn, now: () => number = () => Date.now()): TwitchSignIn {
  let current: SignInView = NOT_SIGNED_IN
  let inUse: InUse | null = null
  let seq = 0
  /** Checks still waiting for Twitch, by arrival, with the sender that gave each token. */
  const checking = new Map<number, string>()
  /** Whose list `own` is: a different account's is not shown as this one's. */
  let ownUser: string | null = null
  let fetchingFor: InUse | null = null
  let lastFetchAt = -Infinity
  let fetchTimer: ReturnType<typeof setTimeout> | null = null
  let checkTimer: ReturnType<typeof setInterval> | null = null
  let disposed = false
  const listeners = new Set<() => void>()

  function set(change: Partial<SignInView>): void {
    current = { ...current, ...change }
    for (const listener of [...listeners]) listener()
  }

  function stopTimers(): void {
    if (fetchTimer) clearTimeout(fetchTimer)
    if (checkTimer) clearInterval(checkTimer)
    fetchTimer = null
    checkTimer = null
  }

  /** Twitch's check of a token. Only the Authorization header: Twitch's CORS for this address allows no other. */
  async function check(token: string): Promise<Check> {
    try {
      const answer = await fetchFn(VALIDATE_URL, { headers: { Authorization: `OAuth ${token}` } })
      if (answer.status === 401 || answer.status === 403) return { kind: 'refused' }
      if (answer.status !== 200) return { kind: 'unknown' }
      const body = await answer.json()
      if (!isRecord(body)) return { kind: 'unknown' }
      const clientId = text(body.client_id)
      const userId = text(body.user_id)
      if (clientId === null || userId === null || !Array.isArray(body.scopes) || !body.scopes.includes(SCOPE)) return { kind: 'refused' }
      // A token Twitch reports with 0 left does not expire by time (Twitch's own words for some tokens): it is never read as gone.
      const left = typeof body.expires_in === 'number' && body.expires_in > 0 ? body.expires_in : null
      return { kind: 'good', clientId, userId, expiresAt: left === null ? null : now() + left * 1000 }
    } catch {
      return { kind: 'unknown' }
    }
  }

  function drop(): void {
    inUse = null
    fetchingFor = null
    stopTimers()
    set({ signedIn: false, failing: false })
  }

  function take(next: InUse): void {
    inUse = next
    stopTimers()
    if (ownUser !== next.userId) {
      ownUser = next.userId
      set({ own: null, ids: new Map() })
    }
    set({ signedIn: true, failing: false })
    checkTimer = setInterval(() => void hourly(), CHECK_EVERY_MS)
    lastFetchAt = -Infinity
    void fetchNow()
  }

  async function hourly(): Promise<void> {
    const mine = inUse
    if (!mine) return
    const answer = await check(mine.token)
    if (answer.kind === 'refused' && inUse === mine) drop()
  }

  function schedule(): void {
    if (fetchTimer) clearTimeout(fetchTimer)
    fetchTimer = setTimeout(() => void fetchNow(), LIVE_REFRESH_MS)
  }

  /** Who is live now, up to two pages; the next fetch is a minute after this one started. */
  async function fetchNow(): Promise<void> {
    const mine = inUse
    if (!mine || fetchingFor === mine) return
    if (mine.expiresAt !== null && now() >= mine.expiresAt) return drop()
    fetchingFor = mine
    lastFetchAt = now()
    schedule()
    const rows: LiveRow[] = []
    const ids = new Map<string, string>()
    let outcome: 'ok' | 'drop' | 'fail' = 'ok'
    try {
      let cursor: string | null = null
      for (let page = 0; page < PAGES; page += 1) {
        const url: string = `${HELIX}/streams/followed?user_id=${encodeURIComponent(mine.userId)}&first=100${cursor ? `&after=${encodeURIComponent(cursor)}` : ''}`
        const answer = await fetchFn(url, { headers: { Authorization: `Bearer ${mine.token}`, 'Client-Id': mine.clientId } })
        if (answer.status === 401 || answer.status === 403) {
          outcome = 'drop'
          break
        }
        if (answer.status !== 200) {
          outcome = 'fail'
          break
        }
        const body = await answer.json()
        if (!isRecord(body) || !Array.isArray(body.data)) {
          outcome = 'fail'
          break
        }
        for (const item of body.data) {
          if (!isRecord(item)) continue
          const login = text(item.user_login)
          if (login === null) continue
          rows.push({ login, name: text(item.user_name), game: text(item.game_name), thumbnail: text(item.thumbnail_url), startedAt: text(item.started_at) })
          const id = text(item.user_id)
          if (id !== null) ids.set(login.toLowerCase(), id)
        }
        cursor = isRecord(body.pagination) ? text(body.pagination.cursor) : null
        if (cursor === null) break
      }
    } catch {
      outcome = 'fail'
    }
    if (fetchingFor === mine) fetchingFor = null
    if (disposed || inUse !== mine) return
    if (outcome === 'drop') return drop()
    if (outcome === 'fail') return set({ failing: true })
    const entries = toTwitchLive(rows)
    const kept = current.own && sameEntries(current.own.entries, entries) ? current.own.entries : entries
    set({ own: { entries: kept, at: now() }, ids, failing: false })
  }

  return {
    give(token, from) {
      if (disposed) return
      if (token === null) {
        for (const [n, sender] of checking) if (sender === from) checking.delete(n)
        if (inUse?.from === from) drop()
        return
      }
      if (!current.given) set({ given: true })
      seq += 1
      const n = seq
      checking.set(n, from)
      void check(token).then((answer) => {
        if (disposed || !checking.has(n)) return
        checking.delete(n)
        if (answer.kind !== 'good') return // refused or unreadable: what the TV had stays
        if (inUse && inUse.seq > n) return // a token that came later is already in use
        take({ token, from, seq: n, clientId: answer.clientId, userId: answer.userId, expiresAt: answer.expiresAt })
      })
    },
    wentOffline() {
      if (!inUse || now() - lastFetchAt <= EARLY_FLOOR_MS) return
      void fetchNow()
    },
    async helix(path, init = {}) {
      const mine = inUse
      if (!mine || !path.startsWith('/')) return { status: 0, body: null }
      const headers: Record<string, string> = { Authorization: `Bearer ${mine.token}`, 'Client-Id': mine.clientId }
      if (init.body !== undefined) headers['Content-Type'] = 'application/json'
      try {
        const answer = await fetchFn(`${HELIX}${path}`, { method: init.method ?? 'GET', headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) })
        if (answer.status === 401 && inUse === mine) drop()
        let body: unknown = null
        try {
          body = await answer.json()
        } catch {
          body = null // 204, or no JSON
        }
        return { status: answer.status, body }
      } catch {
        return { status: 0, body: null }
      }
    },
    view: () => current,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    dispose() {
      disposed = true
      inUse = null
      checking.clear()
      stopTimers()
    },
  }
}
