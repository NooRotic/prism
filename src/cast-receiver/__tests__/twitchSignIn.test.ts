import { LIVE_REFRESH_MS } from '../../lib/cast/twitchLive'
import { CHECK_EVERY_MS, createTwitchSignIn, hasWarning, WARNING_HOLD_MS, twitchLiveFrom, type FetchFn, type SignInView, type TwitchSignIn } from '../twitchSignIn'

const T1 = 'a1'.repeat(15)
const T2 = 'b2'.repeat(15)
const VALIDATE = 'https://id.twitch.tv/oauth2/validate'
const FOLLOWED = 'https://api.twitch.tv/helix/streams/followed'
const CHANNELS = 'https://api.twitch.tv/helix/channels'
const USERS = 'https://api.twitch.tv/helix/users'

interface Answer {
  status: number
  body?: unknown
}
type Queued = Answer | Error | Promise<Answer>

const good = (user = 'U1', more: Record<string, unknown> = {}): Answer => ({
  status: 200,
  body: { client_id: 'CID', login: 'viewer', user_id: user, scopes: ['user:read:follows', 'user:read:email'], expires_in: 0, ...more },
})
const stream = (login: string, startedAt = '2026-12-03T10:00:00Z') => ({
  user_id: `id_${login}`,
  user_login: login,
  user_name: login.toUpperCase(),
  game_name: 'Just Chatting',
  thumbnail_url: `https://static-cdn.jtvnw.net/previews-ttv/live_user_${login}-{width}x{height}.jpg`,
  started_at: startedAt,
})
/** A row of Get Channel Information: its labels are what make a content warning. */
const channel = (login: string, labels: unknown = []) => ({ broadcaster_id: `id_${login}`, broadcaster_login: login, broadcaster_name: login.toUpperCase(), content_classification_labels: labels })
const channelsAnswer = (...rows: unknown[]): Answer => ({ status: 200, body: { data: rows } })
const live = (logins: string[], cursor?: string): Answer => ({ status: 200, body: { data: logins.map((login) => stream(login)), pagination: cursor ? { cursor } : {} } })

/** A held answer, given later with `give`. */
function held() {
  let give: (answer: Answer) => void = () => {}
  const promise = new Promise<Answer>((resolve) => {
    give = resolve
  })
  return { promise, give }
}

let calls: { url: string; init: RequestInit; at: number }[]
let validates: Queued[]
let followed: Queued[]
let channels: Queued[]
let users: Queued[]
let others: Queued[]
let fetchFn: FetchFn & ReturnType<typeof vi.fn>
let signIn: TwitchSignIn

const flush = () => vi.advanceTimersByTimeAsync(0)
const followedCalls = () => calls.filter((call) => call.url.startsWith(FOLLOWED))
const channelCalls = () => calls.filter((call) => call.url.startsWith(CHANNELS))
const userCalls = () => calls.filter((call) => call.url.startsWith(USERS))
const headersOf = (call: { init: RequestInit }) => call.init.headers as Record<string, string>

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-03T12:00:00Z'))
  calls = []
  validates = []
  followed = []
  channels = []
  users = []
  others = []
  fetchFn = vi.fn(async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init, at: Date.now() })
    const queue = url.startsWith(VALIDATE) ? validates : url.startsWith(FOLLOWED) ? followed : url.startsWith(CHANNELS) ? channels : url.startsWith(USERS) ? users : others
    const fallback = url.startsWith(VALIDATE) ? good() : url.startsWith(FOLLOWED) ? live([]) : url.startsWith(CHANNELS) || url.startsWith(USERS) ? channelsAnswer() : { status: 204 }
    const next = queue.shift() ?? fallback
    if (next instanceof Error) throw next
    const answer = await next
    return {
      status: answer.status,
      json: async () => {
        if (answer.body === undefined) throw new SyntaxError('no body')
        return answer.body
      },
    }
  }) as FetchFn & ReturnType<typeof vi.fn>
  signIn = createTwitchSignIn(fetchFn)
})

afterEach(() => {
  signIn.dispose()
  vi.useRealTimers()
})

describe('a token that arrives', () => {
  it('is checked with its Authorization header alone, then who is live is fetched for that account', async () => {
    followed.push(live(['vio']))
    signIn.give(T1, 's1')
    await flush()
    expect(calls[0].url).toBe(VALIDATE)
    expect(headersOf(calls[0])).toEqual({ Authorization: `OAuth ${T1}` })
    expect(calls[1].url).toBe(`${FOLLOWED}?user_id=U1&first=100`)
    expect(headersOf(calls[1])).toEqual({ Authorization: `Bearer ${T1}`, 'Client-Id': 'CID' })
    const view = signIn.view()
    expect(view).toMatchObject({ given: true, signedIn: true, failing: false })
    expect(view.own?.entries).toEqual([{ login: 'vio', name: 'VIO', game: 'Just Chatting', logo: 'https://static-cdn.jtvnw.net/previews-ttv/live_user_vio-320x180.jpg' }])
    expect(view.ids.get('vio')).toBe('id_vio')
  })

  it('refused, leaves the sign-in the TV had, and its list', async () => {
    followed.push(live(['vio']))
    signIn.give(T1, 's1')
    await flush()
    validates.push({ status: 401, body: { status: 401 } })
    signIn.give(T2, 's2')
    await flush()
    expect(signIn.view()).toMatchObject({ signedIn: true })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(headersOf(followedCalls().at(-1)!).Authorization).toBe(`Bearer ${T1}`)
  })

  it('without the follows scope, is refused', async () => {
    validates.push(good('U1', { scopes: ['chat:read'] }))
    signIn.give(T1, 's1')
    await flush()
    expect(signIn.view()).toMatchObject({ given: true, signedIn: false })
    expect(followedCalls()).toHaveLength(0)
  })

  const validateCount = () => calls.filter((call) => call.url === VALIDATE).length

  it('whose check gets no answer it can read, is checked again after 5 s, 15 s, then every minute, and taken once good', async () => {
    validates.push({ status: 500 }, new Error('offline'), { status: 429 }, { status: 503 })
    signIn.give(T1, 's1')
    await flush()
    expect(validateCount()).toBe(1)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(validateCount()).toBe(2)
    await vi.advanceTimersByTimeAsync(15_000)
    expect(validateCount()).toBe(3)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(validateCount()).toBe(4)
    expect(signIn.view().signedIn).toBe(false)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(validateCount()).toBe(5)
    expect(signIn.view()).toMatchObject({ signedIn: true, user: 'U1' })
  })

  it('stops checking again once its sender sends null, or a later token is taken', async () => {
    validates.push({ status: 500 })
    signIn.give(T1, 's1')
    await flush()
    signIn.give(null, 's1')
    await vi.advanceTimersByTimeAsync(300_000)
    expect(validateCount()).toBe(1)

    validates.push({ status: 500 })
    signIn.give(T1, 's1')
    await flush()
    signIn.give(T2, 's2')
    await flush()
    const before = validateCount()
    await vi.advanceTimersByTimeAsync(300_000)
    expect(validateCount()).toBe(before)
    expect(headersOf(followedCalls().at(-1)!).Authorization).toBe(`Bearer ${T2}`)
  })

  it('a check that never answers is given up after 15 s, and made again', async () => {
    validates.push(new Promise<Answer>(() => {}))
    signIn.give(T1, 's1')
    await flush()
    await vi.advanceTimersByTimeAsync(14_999)
    expect(signIn.view().signedIn).toBe(false)
    await vi.advanceTimersByTimeAsync(1 + 5_000)
    expect(signIn.view().signedIn).toBe(true)
  })

  it('aborts a call it gives up on', async () => {
    validates.push(new Promise<Answer>(() => {}))
    signIn.give(T1, 's1')
    await flush()
    const signal = calls[0].init.signal as AbortSignal
    expect(signal.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(15_000)
    expect(signal.aborted).toBe(true)
  })
})

describe('newest wins', () => {
  it('a later token wins even when the earlier one’s check answers last', async () => {
    const a = held()
    const b = held()
    validates.push(a.promise, b.promise)
    signIn.give(T1, 's1')
    signIn.give(T2, 's2')
    b.give(good('U2'))
    await flush()
    a.give(good('U1'))
    await flush()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(followedCalls().every((call) => call.url.includes('user_id=U2'))).toBe(true)
    expect(headersOf(followedCalls().at(-1)!).Authorization).toBe(`Bearer ${T2}`)
  })

  it('a later token that is refused leaves the earlier good one', async () => {
    const a = held()
    const b = held()
    validates.push(a.promise, b.promise)
    signIn.give(T1, 's1')
    signIn.give(T2, 's2')
    b.give({ status: 401 })
    a.give(good('U1'))
    await flush()
    expect(signIn.view().signedIn).toBe(true)
    expect(headersOf(followedCalls().at(-1)!).Authorization).toBe(`Bearer ${T1}`)
  })

  it('a null from a sender cancels its own check in flight', async () => {
    const a = held()
    validates.push(a.promise)
    signIn.give(T1, 's1')
    signIn.give(null, 's1')
    a.give(good())
    await flush()
    expect(signIn.view().signedIn).toBe(false)
  })

  it('a null from another sender changes nothing; from the giver, it drops the sign-in and keeps the list', async () => {
    followed.push(live(['vio']))
    signIn.give(T1, 's1')
    await flush()
    signIn.give(null, 's2')
    expect(signIn.view().signedIn).toBe(true)
    signIn.give(null, 's1')
    expect(signIn.view()).toMatchObject({ signedIn: false })
    expect(signIn.view().own?.entries.map((e) => e.login)).toEqual(['vio'])
    const before = followedCalls().length
    await vi.advanceTimersByTimeAsync(180_000)
    expect(followedCalls()).toHaveLength(before)
  })
})

describe('forget', () => {
  const logins = () => signIn.view().own?.entries.map((e) => e.login)
  async function signedInFrom(sender: string, token = T1) {
    followed.push(live(['vio']))
    channels.push(channelsAnswer(channel('vio', ['MatureGame'])))
    signIn.give(token, sender)
    await flush()
  }

  it('from the giver, drops the sign-in, its list, its ids and its content warnings, and calls Twitch no more', async () => {
    await signedInFrom('s1')
    expect(hasWarning(signIn.view(), 'vio')).toBe(true)
    signIn.forget('s1')
    expect(signIn.view()).toMatchObject({ signedIn: false, user: null, own: null, failing: false })
    expect(signIn.view().ids.size).toBe(0)
    expect(signIn.view().warnings.size).toBe(0)
    const before = calls.length
    await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS)
    expect(calls).toHaveLength(before)
  })

  it('from another computer, changes nothing', async () => {
    await signedInFrom('s1')
    signIn.forget('s2')
    expect(signIn.view().signedIn).toBe(true)
    expect(logins()).toEqual(['vio'])
  })

  it('knows a browser again when it comes back as another sender (a reload, another tab), and no other browser', async () => {
    signIn.give(T1, 'first tab', 'browser-a')
    await flush()
    signIn.forget('someone', 'browser-b')
    signIn.forget('someone')
    expect(signIn.view().signedIn).toBe(true)
    signIn.forget('second tab', 'browser-a')
    expect(signIn.view()).toMatchObject({ signedIn: false, user: null, own: null })
  })

  it('cancels a check the same browser started from another tab', async () => {
    const a = held()
    validates.push(a.promise)
    signIn.give(T1, 'first tab', 'browser-a')
    signIn.forget('second tab', 'browser-a')
    a.give(good())
    await flush()
    expect(signIn.view().signedIn).toBe(false)
  })

  it('is not what a sign-out is: that still reaches only the sign-in its own tab gave', async () => {
    signIn.give(T1, 'first tab', 'browser-a')
    await flush()
    signIn.give(null, 'second tab', 'browser-a')
    expect(signIn.view().signedIn).toBe(true)
  })

  it('clears the list a sign-out, or Twitch, left behind', async () => {
    await signedInFrom('s1')
    signIn.give(null, 's1')
    expect(logins()).toEqual(['vio'])
    signIn.forget('s1')
    expect(signIn.view().own).toBeNull()
  })

  it('cancels a check still on its way, so its answer signs nobody in', async () => {
    const a = held()
    validates.push(a.promise)
    signIn.give(T1, 's1')
    signIn.forget('s1')
    a.give(good())
    await flush()
    expect(signIn.view().signedIn).toBe(false)
    expect(followedCalls()).toHaveLength(0)
  })

  it('leaves an account that took over since', async () => {
    await signedInFrom('s1')
    validates.push(good('U2'))
    followed.push(live(['cleo']))
    signIn.give(T2, 's2')
    await flush()
    signIn.forget('s1')
    expect(signIn.view()).toMatchObject({ signedIn: true, user: 'U2' })
    expect(logins()).toEqual(['cleo'])
  })

  it('knows the same account by the computer that gave it last', async () => {
    await signedInFrom('s1')
    signIn.give(T2, 's2')
    await flush()
    signIn.forget('s1')
    expect(logins()).toEqual(['vio'])
    signIn.forget('s2')
    expect(signIn.view()).toMatchObject({ signedIn: false, own: null })
  })

  it('takes the same account again at once afterwards, list and all', async () => {
    await signedInFrom('s1')
    signIn.forget('s1')
    await signedInFrom('s1')
    expect(signIn.view().signedIn).toBe(true)
    expect(logins()).toEqual(['vio'])
  })

  it('tells the page once, with nothing half gone', async () => {
    await signedInFrom('s1')
    const seen: SignInView[] = []
    signIn.subscribe(() => seen.push(signIn.view()))
    signIn.forget('s1')
    expect(seen).toHaveLength(1)
    signIn.forget('s1')
    expect(seen).toHaveLength(1)
  })
})

describe('fetching', () => {
  it('fetches every 60 s', async () => {
    signIn.give(T1, 's1')
    await flush()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(followedCalls()).toHaveLength(3)
  })

  it('fetches early on offline only when the last fetch is over 30 s old, and starts the minute again', async () => {
    signIn.give(T1, 's1')
    await flush()
    await vi.advanceTimersByTimeAsync(20_000)
    signIn.wentOffline()
    await flush()
    expect(followedCalls()).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(20_000)
    signIn.wentOffline()
    await flush()
    expect(followedCalls()).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(59_000)
    expect(followedCalls()).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(followedCalls()).toHaveLength(3)
  })

  it('never fetches more than twice a minute, however often channels go offline', async () => {
    signIn.give(T1, 's1')
    await flush()
    for (let t = 0; t < 300_000; t += 5_000) {
      signIn.wentOffline()
      await vi.advanceTimersByTimeAsync(5_000)
    }
    const stamps = followedCalls().map((call) => call.at)
    expect(stamps.length).toBeGreaterThan(5)
    for (const start of stamps) expect(stamps.filter((t) => t >= start && t < start + 60_000).length).toBeLessThanOrEqual(2)
  })

  it('takes an empty answer as nobody live', async () => {
    followed.push(live(['vio']), live([]))
    signIn.give(T1, 's1')
    await flush()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(signIn.view().own?.entries).toEqual([])
  })

  it('keeps the same list when the answer is the same: only its time moves', async () => {
    followed.push(live(['vio']), live(['vio']))
    signIn.give(T1, 's1')
    await flush()
    const first = signIn.view().own!
    await vi.advanceTimersByTimeAsync(60_000)
    const second = signIn.view().own!
    expect(second.entries).toBe(first.entries)
    expect(second.at).toBe(first.at + 60_000)
  })

  it('a fetch that never answers is given up after 15 s as failing, and the minute goes on', async () => {
    followed.push(live(['vio']), new Promise<Answer>(() => {}), live(['cleo']))
    signIn.give(T1, 's1')
    await flush()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(signIn.view().failing).toBe(false)
    await vi.advanceTimersByTimeAsync(15_000)
    expect(signIn.view()).toMatchObject({ signedIn: true, failing: true })
    expect(signIn.view().own?.entries.map((e) => e.login)).toEqual(['vio'])
    await vi.advanceTimersByTimeAsync(45_000)
    expect(signIn.view()).toMatchObject({ signedIn: true, failing: false })
    expect(signIn.view().own?.entries.map((e) => e.login)).toEqual(['cleo'])
  })

  it('a new token for the same account within 30 s of the last fetch waits for the minute', async () => {
    signIn.give(T1, 's1')
    await flush()
    await vi.advanceTimersByTimeAsync(10_000)
    signIn.give(T2, 's2')
    await flush()
    expect(followedCalls()).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(49_999)
    expect(followedCalls()).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(followedCalls()).toHaveLength(2)
    expect(headersOf(followedCalls().at(-1)!).Authorization).toBe(`Bearer ${T2}`)
  })

  it('a new token for another account fetches its list at once', async () => {
    validates.push(good('U1'), good('U2'))
    signIn.give(T1, 's1')
    await flush()
    await vi.advanceTimersByTimeAsync(10_000)
    signIn.give(T2, 's2')
    await flush()
    expect(followedCalls()).toHaveLength(2)
    expect(followedCalls()[1].url).toContain('user_id=U2')
    expect(signIn.view().user).toBe('U2')
  })

  it('reads a second page when there is one, and never a third', async () => {
    followed.push(live(['vio'], 'page2'), live(['cleo'], 'page3'))
    signIn.give(T1, 's1')
    await flush()
    expect(followedCalls().map((call) => call.url)).toEqual([`${FOLLOWED}?user_id=U1&first=100`, `${FOLLOWED}?user_id=U1&first=100&after=page2`])
    expect(signIn.view().own?.entries.map((e) => e.login)).toEqual(['vio', 'cleo'])
  })
})

describe('when it goes wrong', () => {
  it.each([401, 403])('a %i on a fetch drops the sign-in and keeps the list', async (status) => {
    followed.push(live(['vio']), { status })
    signIn.give(T1, 's1')
    await flush()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(signIn.view()).toMatchObject({ signedIn: false })
    expect(signIn.view().own?.entries.map((e) => e.login)).toEqual(['vio'])
  })

  it.each([{ status: 500 }, { status: 429 }, { status: 400 }, new Error('no network')])('%o keeps the sign-in and the list, and tries again at the next minute', async (failure) => {
    followed.push(live(['vio']), failure as Queued, live(['cleo']))
    signIn.give(T1, 's1')
    await flush()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(signIn.view()).toMatchObject({ signedIn: true, failing: true })
    expect(signIn.view().own?.entries.map((e) => e.login)).toEqual(['vio'])
    await vi.advanceTimersByTimeAsync(60_000)
    expect(signIn.view()).toMatchObject({ signedIn: true, failing: false })
    expect(signIn.view().own?.entries.map((e) => e.login)).toEqual(['cleo'])
  })

  it('checks the token every hour, and a 401 there drops it', async () => {
    signIn.give(T1, 's1')
    await flush()
    validates.push({ status: 401 })
    await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS)
    expect(calls.filter((call) => call.url === VALIDATE)).toHaveLength(2)
    expect(signIn.view().signedIn).toBe(false)
  })

  it('an hourly check that cannot be read keeps it', async () => {
    signIn.give(T1, 's1')
    await flush()
    validates.push({ status: 503 })
    await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS)
    expect(signIn.view().signedIn).toBe(true)
  })

  it('drops a token when it runs out, and never one that says 0', async () => {
    validates.push(good('U1', { expires_in: 3600 }))
    signIn.give(T1, 's1')
    await flush()
    await vi.advanceTimersByTimeAsync(3_600_000 + 60_000)
    expect(signIn.view().signedIn).toBe(false)

    signIn.dispose()
    signIn = createTwitchSignIn(fetchFn)
    signIn.give(T2, 's1')
    await flush()
    await vi.advanceTimersByTimeAsync(2 * 3_600_000)
    expect(signIn.view().signedIn).toBe(true)
  })
})

describe('content warnings', () => {
  it('after a good fetch, looks up the live channels’ labels, 100 ids a call', async () => {
    const many = Array.from({ length: 150 }, (_, i) => `c${i}`)
    followed.push(live(many.slice(0, 100), 'next'), live(many.slice(100)))
    signIn.give(T1, 's1')
    await flush()
    const lookups = channelCalls()
    expect(lookups).toHaveLength(2)
    expect(new URL(lookups[0].url).searchParams.getAll('broadcaster_id')).toEqual(many.slice(0, 100).map((login) => `id_${login}`))
    expect(new URL(lookups[1].url).searchParams.getAll('broadcaster_id')).toEqual(many.slice(100).map((login) => `id_${login}`))
    expect(headersOf(lookups[0])).toEqual({ Authorization: `Bearer ${T1}`, 'Client-Id': 'CID' })
  })

  it('marks a channel with any label, and not one without', async () => {
    followed.push(live(['vio', 'denims']))
    channels.push(channelsAnswer(channel('vio', ['Gambling']), channel('denims')))
    signIn.give(T1, 's1')
    await flush()
    const view = signIn.view()
    expect(hasWarning(view, 'vio')).toBe(true)
    expect(hasWarning(view, 'VIO')).toBe(true)
    expect(hasWarning(view, 'denims')).toBe(false)
    expect(hasWarning(view, 'nobody')).toBe(false)
    expect(view.warnings.get('denims')).toEqual({ warned: false, at: Date.now() })
  })

  it('makes no lookup when nobody is live', async () => {
    signIn.give(T1, 's1')
    await flush()
    expect(followedCalls()).toHaveLength(1)
    expect(channelCalls()).toHaveLength(0)
  })

  it('a failed lookup keeps the answers it had', async () => {
    followed.push(live(['vio']), live(['vio']))
    channels.push(channelsAnswer(channel('vio', ['Gambling'])), { status: 500 })
    signIn.give(T1, 's1')
    await flush()
    await vi.advanceTimersByTimeAsync(LIVE_REFRESH_MS)
    expect(channelCalls()).toHaveLength(2)
    expect(hasWarning(signIn.view(), 'vio')).toBe(true)
  })

  it('keeps the list lookup’s answers when the same account’s token is handed over again meanwhile', async () => {
    const slow = held()
    followed.push(live(['vio']))
    channels.push(slow.promise)
    signIn.give(T1, 's1')
    await flush()
    signIn.give(T2, 's2')
    await flush()
    expect(signIn.view().user).toBe('U1')
    slow.give(channelsAnswer(channel('vio', ['Gambling'])))
    await flush()
    expect(followedCalls()).toHaveLength(1)
    expect(hasWarning(signIn.view(), 'vio')).toBe(true)
  })

  it('a 401 on the lookup drops the sign-in, as any call does', async () => {
    followed.push(live(['vio']))
    channels.push({ status: 401 })
    signIn.give(T1, 's1')
    await flush()
    expect(signIn.view().signedIn).toBe(false)
  })

  it('a sign-out empties them', async () => {
    followed.push(live(['vio']))
    channels.push(channelsAnswer(channel('vio', ['Gambling'])))
    signIn.give(T1, 's1')
    await flush()
    expect(hasWarning(signIn.view(), 'vio')).toBe(true)
    signIn.give(null, 's1')
    expect(signIn.view().warnings.size).toBe(0)
  })

  it('another account starts with none of the last one’s', async () => {
    const later = held()
    followed.push(live(['vio']), live(['denims']))
    channels.push(channelsAnswer(channel('vio', ['Gambling'])), later.promise)
    signIn.give(T1, 's1')
    await flush()
    validates.push(good('U2'))
    signIn.give(T2, 's2')
    await flush()
    expect(signIn.view().user).toBe('U2')
    expect(signIn.view().warnings.size).toBe(0)
    later.give(channelsAnswer(channel('denims', ['Gambling'])))
    await flush()
    expect(hasWarning(signIn.view(), 'denims')).toBe(true)
    expect(hasWarning(signIn.view(), 'vio')).toBe(false)
  })

  it('an answer that comes after the account changed is not kept', async () => {
    const slow = held()
    followed.push(live(['vio']), live([]))
    channels.push(slow.promise)
    signIn.give(T1, 's1')
    await flush()
    validates.push(good('U2'))
    signIn.give(T2, 's2')
    await flush()
    slow.give(channelsAnswer(channel('vio', ['Gambling'])))
    await flush()
    expect(signIn.view().user).toBe('U2')
    expect(hasWarning(signIn.view(), 'vio')).toBe(false)
  })

  it('leaves out rows it cannot read, and never throws on them', async () => {
    followed.push(live(['x', 'y', 'z']))
    channels.push(channelsAnswer(null, 'row', { broadcaster_login: 'x' }, { broadcaster_login: 'y', content_classification_labels: 'Gambling' }, channel('z', ['Gambling'])))
    signIn.give(T1, 's1')
    await flush()
    const view = signIn.view()
    expect(hasWarning(view, 'x')).toBe(false)
    expect(hasWarning(view, 'y')).toBe(false)
    expect(hasWarning(view, 'z')).toBe(true)
  })
})

describe('looking up one channel', () => {
  async function signedIn(list: string[] = []) {
    followed.push(live(list))
    signIn.give(T1, 's1')
    await flush()
  }
  const cohh = (labels: unknown = []) => ({ ...channel('cohh', labels), broadcaster_id: '22' })

  it('finds the id through /users, then asks for its labels', async () => {
    await signedIn()
    users.push({ status: 200, body: { data: [{ id: '22', login: 'cohh' }] } })
    channels.push(channelsAnswer(cohh(['Gambling'])))
    signIn.lookUp('cohh')
    await flush()
    expect(userCalls().map((call) => call.url)).toEqual([`${USERS}?login=cohh`])
    expect(headersOf(userCalls()[0])).toEqual({ Authorization: `Bearer ${T1}`, 'Client-Id': 'CID' })
    expect(channelCalls().map((call) => call.url)).toEqual([`${CHANNELS}?broadcaster_id=22`])
    expect(hasWarning(signIn.view(), 'cohh')).toBe(true)
  })

  it('uses the id it is given, or the one from the list, without /users', async () => {
    await signedIn(['vio'])
    signIn.lookUp('cohh', '22')
    await flush()
    signIn.lookUp('vio')
    await flush()
    expect(userCalls()).toHaveLength(0)
    expect(channelCalls().map((call) => new URL(call.url).searchParams.getAll('broadcaster_id'))).toEqual([['id_vio'], ['22'], ['id_vio']])
  })

  it('asks again only after 10 minutes', async () => {
    await signedIn()
    channels.push(channelsAnswer(cohh()))
    signIn.lookUp('cohh', '22')
    await flush()
    await vi.advanceTimersByTimeAsync(WARNING_HOLD_MS - 1)
    signIn.lookUp('cohh', '22')
    await flush()
    expect(channelCalls()).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    signIn.lookUp('cohh', '22')
    await flush()
    expect(channelCalls()).toHaveLength(2)
  })

  it('needs no call for a listed channel the list’s lookup has just answered', async () => {
    channels.push(channelsAnswer(channel('vio', ['Gambling'])))
    await signedIn(['vio'])
    signIn.lookUp('vio')
    await flush()
    expect(channelCalls()).toHaveLength(1)
  })

  it('looks up a login once at a time', async () => {
    await signedIn()
    const slow = held()
    users.push(slow.promise)
    signIn.lookUp('cohh')
    signIn.lookUp('COHH')
    await flush()
    slow.give({ status: 200, body: { data: [{ id: '22' }] } })
    await flush()
    expect(userCalls()).toHaveLength(1)
    expect(channelCalls()).toHaveLength(1)
  })

  it('keeps its answer when the same account’s token is handed over again meanwhile, and asks only once', async () => {
    await signedIn()
    const slow = held()
    channels.push(slow.promise)
    signIn.lookUp('cohh', '22')
    await flush()
    signIn.give(T2, 's2')
    await flush()
    expect(signIn.view().user).toBe('U1')
    signIn.lookUp('cohh', '22')
    slow.give(channelsAnswer(cohh(['Gambling'])))
    await flush()
    expect(hasWarning(signIn.view(), 'cohh')).toBe(true)
    expect(channelCalls()).toHaveLength(1)
  })

  it('does nothing when signed out', async () => {
    signIn.lookUp('cohh', '22')
    await flush()
    expect(calls).toHaveLength(0)
  })

  it('drops an answer for an account no longer in use', async () => {
    await signedIn()
    const slow = held()
    channels.push(slow.promise)
    signIn.lookUp('cohh', '22')
    await flush()
    validates.push(good('U2'))
    signIn.give(T2, 's2')
    await flush()
    slow.give(channelsAnswer(cohh(['Gambling'])))
    await flush()
    expect(signIn.view().user).toBe('U2')
    expect(hasWarning(signIn.view(), 'cohh')).toBe(false)
  })

  it('a failed lookup writes nothing, and may be asked again at once', async () => {
    await signedIn()
    channels.push({ status: 500 })
    signIn.lookUp('cohh', '22')
    await flush()
    expect(signIn.view().warnings.has('cohh')).toBe(false)
    signIn.lookUp('cohh', '22')
    await flush()
    expect(channelCalls()).toHaveLength(2)
  })

  it('leaves a login Twitch does not know alone', async () => {
    await signedIn()
    signIn.lookUp('nobody')
    await flush()
    expect(userCalls()).toHaveLength(1)
    expect(channelCalls()).toHaveLength(0)
    expect(signIn.view().warnings.has('nobody')).toBe(false)
  })
})

describe('helix', () => {
  it('is signed for, with a JSON body on POST', async () => {
    signIn.give(T1, 's1')
    await flush()
    others.push({ status: 202, body: { data: [{ id: 'sub1' }] } })
    const answer = await signIn.helix('/eventsub/subscriptions', { method: 'POST', body: { type: 'channel.raid' } })
    expect(answer).toEqual({ status: 202, body: { data: [{ id: 'sub1' }] } })
    const call = calls.at(-1)!
    expect(call.url).toBe('https://api.twitch.tv/helix/eventsub/subscriptions')
    expect(call.init.method).toBe('POST')
    expect(headersOf(call)).toEqual({ Authorization: `Bearer ${T1}`, 'Client-Id': 'CID', 'Content-Type': 'application/json' })
    expect(call.init.body).toBe('{"type":"channel.raid"}')
  })

  it('answers nothing when signed out, and a 401 drops the sign-in', async () => {
    expect(await signIn.helix('/users?login=vio')).toEqual({ status: 0, body: null })
    signIn.give(T1, 's1')
    await flush()
    others.push({ status: 204 })
    users.push({ status: 401 })
    expect(await signIn.helix('/eventsub/subscriptions?id=x', { method: 'DELETE' })).toEqual({ status: 204, body: null })
    await signIn.helix('/users?login=vio')
    expect(signIn.view().signedIn).toBe(false)
  })
})

describe('twitchLiveFrom', () => {
  const A = [{ login: 'vio', name: 'vio', game: null, logo: null }]
  const B = [{ login: 'cleo', name: 'cleo', game: null, logo: null }]
  const view = (more: Partial<SignInView>): SignInView => ({ given: true, signedIn: false, user: null, own: null, failing: false, ids: new Map(), warnings: new Map(), ...more })

  it('is the computer’s list on a TV that never took a token', () => {
    expect(twitchLiveFrom(view({ given: false }), { entries: B, at: 1 })).toBe(B)
    expect(twitchLiveFrom(view({ given: false }), null)).toEqual([])
    // The same empty list every time: a new one each render would rebuild the guide each render.
    expect(twitchLiveFrom(view({ given: false }), null)).toBe(twitchLiveFrom(view({ given: false }), null))
  })

  it('is the TV’s own while its fetch works, even an empty one, whatever the computer sent since', () => {
    expect(twitchLiveFrom(view({ signedIn: true, own: { entries: A, at: 1 } }), { entries: B, at: 2 })).toBe(A)
    const none: never[] = []
    expect(twitchLiveFrom(view({ signedIn: true, own: { entries: none, at: 1 } }), { entries: B, at: 2 })).toBe(none)
  })

  it('is the newer of the two while fetches fail, and after a drop', () => {
    expect(twitchLiveFrom(view({ signedIn: true, failing: true, own: { entries: A, at: 1 } }), { entries: B, at: 2 })).toBe(B)
    expect(twitchLiveFrom(view({ signedIn: true, failing: true, own: { entries: A, at: 3 } }), { entries: B, at: 2 })).toBe(A)
    expect(twitchLiveFrom(view({ own: { entries: A, at: 1 } }), { entries: B, at: 2 })).toBe(B)
    expect(twitchLiveFrom(view({ own: { entries: A, at: 3 } }), { entries: B, at: 2 })).toBe(A)
    expect(twitchLiveFrom(view({ own: { entries: A, at: 3 } }), null)).toBe(A)
  })
})

it('never lets the token out: not in what it shows, nor on the console', async () => {
  const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((name) => vi.spyOn(console, name).mockImplementation(() => {}))
  followed.push(live(['vio']), { status: 500 }, new Error('down'), { status: 401 })
  signIn.give(T1, 's1')
  await flush()
  await vi.advanceTimersByTimeAsync(180_000)
  const shown = JSON.stringify({ ...signIn.view(), ids: [...signIn.view().ids] })
  expect(shown).not.toContain(T1)
  for (const spy of spies) for (const args of spy.mock.calls) expect(JSON.stringify(args)).not.toContain(T1)
  spies.forEach((spy) => spy.mockRestore())
})

