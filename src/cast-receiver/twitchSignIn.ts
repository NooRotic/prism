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
/** A call to Twitch that has not answered by then is given up (aborted) and counts as failed: none waits forever. */
export const CALL_TIMEOUT_MS = 15_000
/** A token whose check could not be read is checked again after these waits, the last repeating (spec rule 8). */
const RECHECK_MS = [5_000, 15_000, 60_000]
/** Get Channel Information takes this many ids a call. */
const CHANNELS_PER_CALL = 100
/** A channel looked up on its own is asked about again only after this long (content-warning spec, "held for 10 minutes"). */
export const WARNING_HOLD_MS = 600_000

/** What the module needs of `fetch`: the page's own, taken before anyone else's script could replace it. */
export type FetchFn = (url: string, init?: RequestInit) => Promise<{ status: number; json(): Promise<unknown> }>

export interface SignInView {
  /** A token has arrived on this TV at some point: the debug line says where Twitch Live comes from only after that. */
  given: boolean
  signedIn: boolean
  /** The Twitch user id of the account in use, null when signed out: kept inside the TV (raids notice a change), never shown. */
  user: string | null
  /** The TV's own last good fetch (entries keep their identity when a fetch brings the same list). */
  own: { entries: TwitchListEntry[]; at: number } | null
  /** The last fetch failed in a way that keeps the sign-in. */
  failing: boolean
  /** login -> Twitch user id, from the TV's own rows (for raids). */
  ids: ReadonlyMap<string, string>
  /**
   * login (lowercase) -> whether the channel carries a content warning, from Twitch's labels (spec
   * 2026-12-06-tv-twitch-content-warning-design.md): the live list's channels after every fetch. Emptied by a drop or another account.
   */
  warnings: ReadonlyMap<string, Warning>
}

/** A channel with any of Twitch's content classification labels asks the viewer to accept a warning first. */
export interface Warning {
  warned: boolean
  /** When Twitch said so. */
  at: number
}

export interface HelixAnswer {
  status: number
  body: unknown
}

/** Who gave the TV something: the Cast sender (one page, until it reloads) and its browser's random name, if it said. */
export interface Giver {
  from: string
  browser?: string
}

/** The same page, or another page of the same browser. */
export const sameGiver = (a: Giver, b: Giver): boolean => a.from === b.from || (a.browser !== undefined && a.browser === b.browser)

export interface TwitchSignIn {
  give(token: string | null, from: string, browser?: string): void
  /**
   * A viewer's account may not be on the TV (any more): the sign-in their browser gave goes, with checks still on their way, and
   * the list, ids and content warnings fetched with it. Unlike `give(null)` (signed out on the computer), no list is left behind.
   */
  forget(from: string, browser?: string): void
  /** A Twitch channel answered offline: one early fetch if the last started over 30 s ago. */
  wentOffline(): void
  /**
   * Whether a channel the TV tunes carries a content warning, for one the list has not answered in the last 10 minutes (a
   * `watch`, a raid's target). The id is the raid's when it has one, else the list's, else Twitch's `/users`. Signed in only.
   */
  lookUp(login: string, id?: string | null): void
  /** An authorized Helix call (path from `/`); status 0 when not signed in or the network failed. A 401 drops the sign-in. */
  helix(path: string, init?: { method?: 'GET' | 'POST' | 'DELETE'; body?: unknown }): Promise<HelixAnswer>
  view(): SignInView
  subscribe(listener: () => void): () => void
  dispose(): void
}

interface InUse {
  token: string
  giver: Giver
  /** Which arrival this token was: a later good one replaces it, an earlier one never does. */
  seq: number
  clientId: string
  userId: string
  expiresAt: number | null
}

type Check = { kind: 'good'; clientId: string; userId: string; expiresAt: number | null } | { kind: 'refused' } | { kind: 'unknown' }

const NOT_SIGNED_IN: SignInView = { given: false, signedIn: false, user: null, own: null, failing: false, ids: new Map(), warnings: new Map() }
/** One empty list, so a TV with no Twitch list at all keeps the same one from render to render. */
const NO_ENTRIES: TwitchListEntry[] = []

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)
/** The first row's `id` of a Helix answer: a user looked up. */
function firstId(body: unknown): string | null {
  if (!isRecord(body) || !Array.isArray(body.data)) return null
  const row: unknown = body.data[0]
  return isRecord(row) ? text(row.id) : null
}
const sameEntries = (a: TwitchListEntry[], b: TwitchListEntry[]): boolean => a.length === b.length && JSON.stringify(a) === JSON.stringify(b)

/** Whether Twitch said this channel has a content warning; false when it has not been asked, or said no. */
export function hasWarning(view: SignInView, login: string): boolean {
  return view.warnings.get(login.toLowerCase())?.warned === true
}

/** The answers in a Get Channel Information reply, by login; null when the reply is not one. Unreadable rows are left out. */
function warningsIn(answer: HelixAnswer, at: number): Map<string, Warning> | null {
  if (answer.status !== 200 || !isRecord(answer.body) || !Array.isArray(answer.body.data)) return null
  const found = new Map<string, Warning>()
  for (const row of answer.body.data) {
    if (!isRecord(row)) continue
    const login = text(row.broadcaster_login)
    if (login === null) continue
    const labels = row.content_classification_labels
    found.set(login.toLowerCase(), { warned: Array.isArray(labels) && labels.length > 0, at })
  }
  return found
}

/** What Twitch Live shows (spec rule 6): the TV's own while its fetch works, else the newer of its own and the computer's. */
export function twitchLiveFrom(view: SignInView, sent: { entries: TwitchListEntry[]; at: number } | null): TwitchListEntry[] {
  const { own } = view
  if (view.signedIn && !view.failing && own) return own.entries
  if (own && sent) return own.at >= sent.at ? own.entries : sent.entries
  return own?.entries ?? sent?.entries ?? NO_ENTRIES
}

export function createTwitchSignIn(fetchFn: FetchFn, now: () => number = () => Date.now()): TwitchSignIn {
  let current: SignInView = NOT_SIGNED_IN
  let inUse: InUse | null = null
  let seq = 0
  /** Checks still waiting for Twitch, by arrival: who gave each token, and its next try when the last was unreadable. */
  const checking = new Map<number, { giver: Giver; retry: ReturnType<typeof setTimeout> | null }>()
  /** Whose list `own` is: a different account's is not shown as this one's. */
  let ownUser: string | null = null
  /** The computer whose sign-in fetched `own` (the last one, for an account handed over again): it can outlast that sign-in. */
  let ownFrom: Giver | null = null
  let fetchingFor: InUse | null = null
  let lastFetchAt = -Infinity
  let fetchTimer: ReturnType<typeof setTimeout> | null = null
  let checkTimer: ReturnType<typeof setInterval> | null = null
  let disposed = false
  const listeners = new Set<() => void>()
  /** Logins being looked up on their own, with the account that asked: one lookup per login and account at a time. */
  const looking = new Map<string, string>()

  /**
   * A lookup's answer no longer belongs here: disposed, signed out, or another account. A new token for the same account (each
   * connection hands it over again) keeps it: labels are facts about the channel, whichever of the account's tokens asked.
   */
  const gone = (mine: InUse): boolean => disposed || inUse === null || inUse.userId !== mine.userId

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

  /** One call to Twitch with its body read; null when it failed or took longer than `CALL_TIMEOUT_MS` (it is then aborted). */
  async function call(url: string, init: RequestInit): Promise<HelixAnswer | null> {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | null = null
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        controller.abort()
        resolve(null)
      }, CALL_TIMEOUT_MS)
    })
    const answered = (async (): Promise<HelixAnswer | null> => {
      try {
        const answer = await fetchFn(url, { ...init, signal: controller.signal })
        let body: unknown = null
        try {
          body = await answer.json()
        } catch {
          body = null // 204, or no JSON
        }
        return { status: answer.status, body }
      } catch {
        return null
      }
    })()
    try {
      return await Promise.race([answered, late])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  /** Twitch's check of a token. Only the Authorization header: Twitch's CORS for this address allows no other. */
  async function check(token: string): Promise<Check> {
    const answer = await call(VALIDATE_URL, { headers: { Authorization: `OAuth ${token}` } })
    if (answer === null) return { kind: 'unknown' }
    if (answer.status === 401 || answer.status === 403) return { kind: 'refused' }
    if (answer.status !== 200) return { kind: 'unknown' }
    const { body } = answer
    if (!isRecord(body)) return { kind: 'unknown' }
    const clientId = text(body.client_id)
    const userId = text(body.user_id)
    if (clientId === null || userId === null || !Array.isArray(body.scopes) || !body.scopes.includes(SCOPE)) return { kind: 'refused' }
    // A token Twitch reports with 0 left does not expire by time (Twitch's own words for some tokens): it is never read as gone.
    const left = typeof body.expires_in === 'number' && body.expires_in > 0 ? body.expires_in : null
    return { kind: 'good', clientId, userId, expiresAt: left === null ? null : now() + left * 1000 }
  }

  function drop(): void {
    inUse = null
    fetchingFor = null
    stopTimers()
    set({ signedIn: false, failing: false, user: null, warnings: new Map() })
  }

  function take(next: InUse): void {
    inUse = next
    ownFrom = next.giver
    stopTimers()
    // The same account's list, fetched well under 30 s ago, waits for its minute: hand-overs never fetch more than twice a minute.
    const fresh = ownUser === next.userId && !current.failing && now() - lastFetchAt <= EARLY_FLOOR_MS
    if (ownUser !== next.userId) {
      ownUser = next.userId
      set({ own: null, ids: new Map(), warnings: new Map() })
    }
    set({ signedIn: true, failing: false, user: next.userId })
    checkTimer = setInterval(() => void hourly(), CHECK_EVERY_MS)
    if (fresh) return schedule(lastFetchAt + LIVE_REFRESH_MS - now())
    lastFetchAt = -Infinity
    void fetchNow()
  }

  async function hourly(): Promise<void> {
    const mine = inUse
    if (!mine) return
    const answer = await check(mine.token)
    if (answer.kind === 'refused' && inUse === mine) drop()
  }

  function schedule(wait: number = LIVE_REFRESH_MS): void {
    if (fetchTimer) clearTimeout(fetchTimer)
    fetchTimer = setTimeout(() => void fetchNow(), Math.max(0, wait))
  }

  /** Who is live now, up to two pages; the next fetch is a minute after this one started. */
  async function fetchNow(): Promise<void> {
    const mine = inUse
    if (!mine) return
    // One still on its way (it gives up after CALL_TIMEOUT_MS): the minute goes on from here rather than stopping.
    if (fetchingFor === mine) return schedule()
    if (mine.expiresAt !== null && now() >= mine.expiresAt) return drop()
    fetchingFor = mine
    lastFetchAt = now()
    schedule()
    const rows: LiveRow[] = []
    const ids = new Map<string, string>()
    let outcome: 'ok' | 'drop' | 'fail' = 'ok'
    let cursor: string | null = null
    for (let page = 0; page < PAGES; page += 1) {
      const url: string = `${HELIX}/streams/followed?user_id=${encodeURIComponent(mine.userId)}&first=100${cursor ? `&after=${encodeURIComponent(cursor)}` : ''}`
      const answer = await call(url, { headers: { Authorization: `Bearer ${mine.token}`, 'Client-Id': mine.clientId } })
      if (answer !== null && (answer.status === 401 || answer.status === 403)) {
        outcome = 'drop'
        break
      }
      if (answer === null || answer.status !== 200) {
        outcome = 'fail'
        break
      }
      const { body } = answer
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
    if (fetchingFor === mine) fetchingFor = null
    if (disposed || inUse !== mine) return
    if (outcome === 'drop') return drop()
    if (outcome === 'fail') return set({ failing: true })
    const entries = toTwitchLive(rows)
    const kept = current.own && sameEntries(current.own.entries, entries) ? current.own.entries : entries
    set({ own: { entries: kept, at: now() }, ids, failing: false })
    void labelsFor(mine, ids)
  }

  /** A signed Helix call for this token: status 0 when the network failed; a 401 drops the sign-in, if it is still the one in use. */
  async function signed(mine: InUse, path: string, init: { method?: 'GET' | 'POST' | 'DELETE'; body?: unknown } = {}): Promise<HelixAnswer> {
    const headers: Record<string, string> = { Authorization: `Bearer ${mine.token}`, 'Client-Id': mine.clientId }
    if (init.body !== undefined) headers['Content-Type'] = 'application/json'
    const answer = await call(`${HELIX}${path}`, { method: init.method ?? 'GET', headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) })
    if (answer === null) return { status: 0, body: null }
    if (answer.status === 401 && inUse === mine) drop()
    return answer
  }

  /** Which live channels carry a content warning, 100 a call. Any call that fails keeps the answers there were (no flicker). */
  async function labelsFor(mine: InUse, ids: ReadonlyMap<string, string>): Promise<void> {
    const all = [...new Set(ids.values())]
    const found = new Map<string, Warning>()
    for (let start = 0; start < all.length; start += CHANNELS_PER_CALL) {
      const query = all
        .slice(start, start + CHANNELS_PER_CALL)
        .map((id) => `broadcaster_id=${encodeURIComponent(id)}`)
        .join('&')
      const answer = await signed(mine, `/channels?${query}`)
      if (gone(mine)) return
      const rows = warningsIn(answer, now())
      if (rows === null) return
      for (const [login, warning] of rows) found.set(login, warning)
    }
    if (found.size > 0) set({ warnings: new Map([...current.warnings, ...found]) })
  }

  /** One channel's labels: its id first when the TV does not know it. An answer for an account no longer signed in is dropped. */
  async function lookUpOne(mine: InUse, login: string, given: string | null): Promise<void> {
    try {
      let id = given ?? current.ids.get(login) ?? null
      if (id === null) {
        const user = await signed(mine, `/users?login=${encodeURIComponent(login)}`)
        if (gone(mine)) return
        id = user.status === 200 ? firstId(user.body) : null
        if (id === null) return
      }
      const answer = await signed(mine, `/channels?broadcaster_id=${encodeURIComponent(id)}`)
      if (gone(mine)) return
      const found = warningsIn(answer, now())?.get(login)
      if (found) set({ warnings: new Map([...current.warnings, [login, found]]) })
    } finally {
      if (looking.get(login) === mine.userId) looking.delete(login)
    }
  }

  /** Checks of these givers' tokens, on their way or waiting for another try, come to nothing. */
  function cancelChecks(theirs: (giver: Giver) => boolean): void {
    for (const [n, waiting] of checking) {
      if (!theirs(waiting.giver)) continue
      if (waiting.retry) clearTimeout(waiting.retry)
      checking.delete(n)
    }
  }

  return {
    give(token, from, browser) {
      if (disposed) return
      if (token === null) {
        cancelChecks((giver) => giver.from === from)
        if (inUse?.giver.from === from) drop()
        return
      }
      if (!current.given) set({ given: true })
      seq += 1
      const n = seq
      const giver: Giver = { from, browser }
      const waiting: { giver: Giver; retry: ReturnType<typeof setTimeout> | null } = { giver, retry: null }
      checking.set(n, waiting)
      /** Still worth checking: not cancelled by its sender, and no token that came later is in use. */
      const wanted = () => !disposed && checking.get(n) === waiting && !(inUse && inUse.seq > n)
      const attempt = (tries: number): void => {
        waiting.retry = null
        if (!wanted()) return void checking.delete(n)
        void check(token).then((answer) => {
          if (!wanted()) {
            if (checking.get(n) === waiting) checking.delete(n)
            return
          }
          if (answer.kind === 'unknown') {
            // No network, Twitch 5xx or 429, or no answer: the same token is checked again (spec rule 8).
            waiting.retry = setTimeout(() => attempt(tries + 1), RECHECK_MS[Math.min(tries, RECHECK_MS.length - 1)])
            return
          }
          checking.delete(n)
          if (answer.kind === 'refused') return // what the TV had stays
          take({ token, giver, seq: n, clientId: answer.clientId, userId: answer.userId, expiresAt: answer.expiresAt })
        })
      }
      attempt(0)
    },
    forget(from, browser) {
      if (disposed) return
      const theirs = (giver: Giver) => sameGiver(giver, { from, browser })
      cancelChecks(theirs)
      // `own` is always the list of the sign-in in use, or of the last one: both came from the same computer.
      if (ownFrom === null || !theirs(ownFrom)) return
      inUse = null
      fetchingFor = null
      ownUser = null
      ownFrom = null
      stopTimers()
      set({ signedIn: false, failing: false, user: null, own: null, ids: new Map(), warnings: new Map() })
    },
    wentOffline() {
      if (!inUse || now() - lastFetchAt <= EARLY_FLOOR_MS) return
      void fetchNow()
    },
    lookUp(login, id = null) {
      const mine = inUse
      const key = login.toLowerCase()
      if (disposed || !mine || looking.get(key) === mine.userId) return
      const known = current.warnings.get(key)
      if (known && now() - known.at < WARNING_HOLD_MS) return
      looking.set(key, mine.userId)
      void lookUpOne(mine, key, id)
    },
    async helix(path, init = {}) {
      const mine = inUse
      if (!mine || !path.startsWith('/')) return { status: 0, body: null }
      return signed(mine, path, init)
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
      for (const waiting of checking.values()) if (waiting.retry) clearTimeout(waiting.retry)
      checking.clear()
      stopTimers()
    },
  }
}
