import { createRaidWatch, EVENTSUB_URL, RETRY_MAX_MS, type Raid, type SocketLike } from '../raids'
import type { HelixAnswer } from '../twitchSignIn'

/** The token the sign-in holds: the watch never sees it, so it can be in nothing the watch opens. */
const TOKEN = 'abcdefghij0123456789zz'

interface FakeSocket extends SocketLike {
  url: string
  closed: boolean
  say(message: unknown): void
  /** The far end closes it. */
  drop(): void
}

function fakeSocket(url: string): FakeSocket {
  const socket: FakeSocket = {
    url,
    onmessage: null,
    onclose: null,
    closed: false,
    close() {
      socket.closed = true
    },
    say(message) {
      socket.onmessage?.({ data: JSON.stringify(message) })
    },
    drop() {
      socket.closed = true
      socket.onclose?.()
    },
  }
  return socket
}

interface Call {
  path: string
  method: string
  body: unknown
}

function world(ids: Record<string, string> = { alpha: '1', bravo: '2' }) {
  const sockets: FakeSocket[] = []
  const calls: Call[] = []
  /** Answers given in order before the defaults (POST 202 with a new id, DELETE 204, GET an empty list). */
  const answers: (HelixAnswer | Promise<HelixAnswer>)[] = []
  let made = 0
  const helix = vi.fn(async (path: string, init: { method?: 'GET' | 'POST' | 'DELETE'; body?: unknown } = {}): Promise<HelixAnswer> => {
    const method = init.method ?? 'GET'
    calls.push({ path, method, body: init.body })
    const queued = answers.shift()
    if (queued) return queued
    if (method === 'POST') {
      made += 1
      return { status: 202, body: { data: [{ id: `sub${made}` }] } }
    }
    if (method === 'DELETE') return { status: 204, body: null }
    return { status: 200, body: { data: [] } }
  })
  const raids: Raid[] = []
  const watch = createRaidWatch({
    helix,
    idOf: (login) => ids[login] ?? null,
    open: (url) => {
      const socket = fakeSocket(url)
      sockets.push(socket)
      return socket
    },
    onRaid: (raid) => raids.push(raid),
  })
  const posts = () => calls.filter((c) => c.method === 'POST')
  return { watch, sockets, calls, answers, raids, posts, last: () => sockets[sockets.length - 1] }
}

const welcome = (id = 'session1', keepalive = 10) => ({
  metadata: { message_type: 'session_welcome' },
  payload: { session: { id, status: 'connected', keepalive_timeout_seconds: keepalive } },
})
const keepalive = () => ({ metadata: { message_type: 'session_keepalive' }, payload: {} })
const reconnect = (url: string) => ({
  metadata: { message_type: 'session_reconnect' },
  payload: { session: { id: 'session1', status: 'reconnecting', reconnect_url: url } },
})
function raidFrom(fromId: string, fromLogin: string, toLogin: string, more: Record<string, unknown> = {}) {
  return {
    metadata: { message_type: 'notification', subscription_type: 'channel.raid' },
    payload: {
      subscription: { id: 'sub1', type: 'channel.raid' },
      event: {
        from_broadcaster_user_id: fromId,
        from_broadcaster_user_login: fromLogin,
        from_broadcaster_user_name: fromLogin.toUpperCase(),
        to_broadcaster_user_id: '9',
        to_broadcaster_user_login: toLogin,
        to_broadcaster_user_name: toLogin.toUpperCase(),
        viewers: 12,
        ...more,
      },
    },
  }
}
const postFor = (channel: string, session = 'session1'): Call => ({
  path: '/eventsub/subscriptions',
  method: 'POST',
  body: { type: 'channel.raid', version: '1', condition: { from_broadcaster_user_id: channel }, transport: { method: 'websocket', session_id: session } },
})

/** Lets the fake helix's answers reach the watch. */
async function settle(): Promise<void> {
  for (let i = 0; i < 10; i += 1) await Promise.resolve()
}

function held(): { promise: Promise<HelixAnswer>; give(answer: HelixAnswer): void } {
  let give!: (answer: HelixAnswer) => void
  const promise = new Promise<HelixAnswer>((resolve) => {
    give = resolve
  })
  return { promise, give }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('following a channel', () => {
  it('opens Twitch’s socket once the id is known, subscribes only after the welcome, with its session', async () => {
    const w = world()
    expect(w.watch.status()).toBe('off')
    w.watch.follow('alpha')
    await settle()
    expect(w.sockets.map((s) => s.url)).toEqual([EVENTSUB_URL])
    expect(w.calls).toEqual([])
    w.last().say(welcome('session1'))
    await settle()
    expect(w.calls).toEqual([postFor('1')])
    expect(w.watch.status()).toBe('on')
  })

  it('looks a channel up by login when its id is not known, and opens the socket only after the answer', async () => {
    const w = world({})
    const lookup = held()
    w.answers.push(lookup.promise)
    w.watch.follow('zed')
    await settle()
    expect(w.calls).toEqual([{ path: '/users?login=zed', method: 'GET', body: undefined }])
    expect(w.sockets).toHaveLength(0)
    lookup.give({ status: 200, body: { data: [{ id: '77', login: 'zed' }] } })
    await settle()
    expect(w.sockets).toHaveLength(1)
    w.last().say(welcome())
    await settle()
    expect(w.posts()).toEqual([postFor('77')])
  })

  it('a channel Twitch does not know is not followed', async () => {
    const w = world({})
    w.watch.follow('zed')
    await settle()
    expect(w.sockets).toHaveLength(0)
    expect(w.watch.status()).toBe('failing')
  })

  it('moving to another channel subscribes for it, then deletes the old subscription, on the same socket', async () => {
    const w = world()
    w.watch.follow('alpha')
    await settle()
    w.last().say(welcome())
    await settle()
    w.watch.follow('bravo')
    await settle()
    expect(w.calls.slice(1)).toEqual([postFor('2'), { path: '/eventsub/subscriptions?id=sub1', method: 'DELETE', body: undefined }])
    expect(w.sockets).toHaveLength(1)
    expect(w.watch.status()).toBe('on')
  })

  it('following the same channel again changes nothing', async () => {
    const w = world()
    w.watch.follow('alpha')
    await settle()
    w.last().say(welcome())
    await settle()
    w.watch.follow('alpha')
    await settle()
    expect(w.posts()).toHaveLength(1)
    expect(w.sockets).toHaveLength(1)
  })

  it('deletes a subscription that was made for a channel left while it was on its way', async () => {
    const w = world()
    const slow = held()
    w.answers.push(slow.promise)
    w.watch.follow('alpha')
    await settle()
    w.last().say(welcome())
    await settle()
    w.watch.follow('bravo')
    await settle()
    slow.give({ status: 202, body: { data: [{ id: 'late' }] } })
    await settle()
    expect(w.calls).toContainEqual({ path: '/eventsub/subscriptions?id=late', method: 'DELETE', body: undefined })
    expect(w.watch.status()).toBe('on')
  })

  it('tells listeners when the status changes', async () => {
    const w = world()
    const heard = vi.fn()
    w.watch.subscribe(heard)
    w.watch.follow('alpha')
    await settle()
    w.last().say(welcome())
    await settle()
    expect(heard).toHaveBeenCalled()
    expect(w.watch.status()).toBe('on')
  })
})

describe('a raid', () => {
  async function following() {
    const w = world()
    w.watch.follow('alpha')
    await settle()
    w.last().say(welcome())
    await settle()
    return w
  }

  it('from the followed channel is passed on, with names', async () => {
    const w = await following()
    w.last().say(raidFrom('1', 'alpha', 'charlie'))
    expect(w.raids).toEqual([{ fromLogin: 'alpha', fromName: 'ALPHA', toLogin: 'charlie', toName: 'CHARLIE', toId: '9' }])
  })

  it('without the target’s id, is passed on with none', async () => {
    const w = await following()
    w.last().say(raidFrom('1', 'alpha', 'charlie', { to_broadcaster_user_id: undefined }))
    expect(w.raids).toEqual([{ fromLogin: 'alpha', fromName: 'ALPHA', toLogin: 'charlie', toName: 'CHARLIE', toId: null }])
  })

  it('from another channel is ignored (the viewer moved on as it began)', async () => {
    const w = await following()
    w.last().say(raidFrom('2', 'bravo', 'charlie'))
    expect(w.raids).toEqual([])
  })

  it('to a login that is not one is ignored', async () => {
    const w = await following()
    w.last().say(raidFrom('1', 'alpha', 'not a login!'))
    expect(w.raids).toEqual([])
  })

  it('a notification of another kind is ignored', async () => {
    const w = await following()
    const other = raidFrom('1', 'alpha', 'charlie')
    other.payload.subscription.type = 'channel.follow'
    w.last().say(other)
    expect(w.raids).toEqual([])
  })

  it('a name that is no name falls back to the login', async () => {
    const w = await following()
    w.last().say(raidFrom('1', 'alpha', 'charlie', { to_broadcaster_user_name: '   ' }))
    expect(w.raids[0].toName).toBe('charlie')
  })

  it('the raided channel’s id comes with the raid: following it needs no look-up', async () => {
    const w = await following()
    w.last().say(raidFrom('1', 'alpha', 'charlie'))
    w.watch.follow('charlie')
    await settle()
    expect(w.calls.some((c) => c.path.startsWith('/users'))).toBe(false)
    expect(w.posts()[1]).toEqual(postFor('9'))
  })
})

describe('the socket’s upkeep', () => {
  it('a socket silent past its keepalive is lost: a new one opens after 1 s and subscribes again', async () => {
    const w = world()
    w.watch.follow('alpha')
    await settle()
    w.last().say(welcome('session1', 10))
    await settle()
    vi.advanceTimersByTime(11_000)
    w.last().say(keepalive())
    vi.advanceTimersByTime(11_999)
    expect(w.sockets[0].closed).toBe(false)
    vi.advanceTimersByTime(1)
    expect(w.sockets[0].closed).toBe(true)
    expect(w.watch.status()).toBe('failing')
    vi.advanceTimersByTime(999)
    expect(w.sockets).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(w.sockets).toHaveLength(2)
    w.last().say(welcome('session2'))
    await settle()
    expect(w.posts()).toEqual([postFor('1'), postFor('1', 'session2')])
    expect(w.watch.status()).toBe('on')
  })

  it('a socket that never welcomes is lost too', async () => {
    const w = world()
    w.watch.follow('alpha')
    await settle()
    vi.advanceTimersByTime(12_000)
    expect(w.sockets[0].closed).toBe(true)
    expect(w.watch.status()).toBe('failing')
  })

  it('a reconnect opens the address Twitch names and closes the old socket only after the new welcome', async () => {
    const w = world()
    w.watch.follow('alpha')
    await settle()
    w.last().say(welcome())
    await settle()
    const there = 'wss://x.eventsub.wss.twitch.tv/ws?challenge=abc'
    w.sockets[0].say(reconnect(there))
    expect(w.sockets.map((s) => s.url)).toEqual([EVENTSUB_URL, there])
    expect(w.sockets[0].closed).toBe(false)
    w.sockets[1].say(welcome('session1'))
    await settle()
    expect(w.sockets[0].closed).toBe(true)
    expect(w.posts()).toHaveLength(1)
    expect(w.watch.status()).toBe('on')
    // The new socket is the one watched now: a raid on it is heard.
    w.sockets[1].say(raidFrom('1', 'alpha', 'charlie'))
    expect(w.raids).toHaveLength(1)
  })

  it('keeps a subscription made while a reconnect took over: it carries over, and is the one deleted on the next channel', async () => {
    const w = world()
    const slow = held()
    w.answers.push(slow.promise)
    w.watch.follow('alpha')
    await settle()
    w.last().say(welcome())
    await settle()
    w.sockets[0].say(reconnect('wss://x.eventsub.wss.twitch.tv/ws'))
    w.sockets[1].say(welcome('session2'))
    await settle()
    slow.give({ status: 202, body: { data: [{ id: 'carried' }] } })
    await settle()
    expect(w.watch.status()).toBe('on')
    w.watch.follow('bravo')
    await settle()
    expect(w.calls.slice(1)).toEqual([postFor('2', 'session2'), { path: '/eventsub/subscriptions?id=carried', method: 'DELETE', body: undefined }])
  })

  it('asks the new session when one sent for the session a reconnect replaced is refused', async () => {
    const w = world()
    const slow = held()
    w.answers.push(slow.promise)
    w.watch.follow('alpha')
    await settle()
    w.last().say(welcome())
    await settle()
    w.sockets[0].say(reconnect('wss://x.eventsub.wss.twitch.tv/ws'))
    w.sockets[1].say(welcome('session2'))
    await settle()
    slow.give({ status: 400, body: null })
    await settle()
    expect(w.posts()).toEqual([postFor('1'), postFor('1', 'session2')])
    expect(w.watch.status()).toBe('on')
  })

  it('a reconnect to anywhere but Twitch is not followed: the socket counts as lost', async () => {
    const w = world()
    w.watch.follow('alpha')
    await settle()
    w.last().say(welcome())
    await settle()
    for (const away of ['wss://evil.example/ws', 'ws://x.eventsub.wss.twitch.tv/ws', 'wss://twitch.tv.evil.example/ws']) {
      w.last().say(reconnect(away))
      expect(w.sockets.every((s) => s.url !== away)).toBe(true)
      expect(w.last().closed).toBe(true)
      expect(w.watch.status()).toBe('failing')
      vi.advanceTimersByTime(1_000) // a subscription that worked set the wait back to 1 s
      expect(w.last().url).toBe(EVENTSUB_URL)
      w.last().say(welcome())
      await settle()
    }
  })

  it('waits longer each time a socket is lost, doubling up to a minute', async () => {
    const w = world()
    w.watch.follow('alpha')
    await settle()
    w.last().drop()
    for (const wait of [1_000, 2_000, 4_000, 8_000, 16_000, 32_000, RETRY_MAX_MS, RETRY_MAX_MS]) {
      const before = w.sockets.length
      vi.advanceTimersByTime(wait - 1)
      expect(w.sockets).toHaveLength(before)
      vi.advanceTimersByTime(1)
      expect(w.sockets).toHaveLength(before + 1)
      w.last().drop()
    }
  })

  it('a refused subscription leaves the channel unfollowed: no new try on a keepalive or a lost socket, until another channel', async () => {
    const w = world()
    w.answers.push({ status: 429, body: null })
    w.watch.follow('alpha')
    await settle()
    w.last().say(welcome())
    await settle()
    expect(w.watch.status()).toBe('failing')
    vi.advanceTimersByTime(5 * RETRY_MAX_MS)
    expect(w.posts()).toHaveLength(1)
    expect(w.sockets).toHaveLength(1)
    w.watch.follow('bravo')
    await settle()
    expect(w.sockets).toHaveLength(2)
    w.last().say(welcome('session2'))
    await settle()
    expect(w.posts()[1]).toEqual(postFor('2', 'session2'))
    expect(w.watch.status()).toBe('on')
  })

  it('a revoked subscription is failing', async () => {
    const w = world()
    w.watch.follow('alpha')
    await settle()
    w.last().say(welcome())
    await settle()
    w.last().say({ metadata: { message_type: 'revocation' }, payload: { subscription: { id: 'sub1', type: 'channel.raid', status: 'authorization_revoked' } } })
    expect(w.watch.status()).toBe('failing')
  })

  it('following nothing closes the socket and leaves no timer behind', async () => {
    const w = world()
    w.watch.follow('alpha')
    await settle()
    w.last().say(welcome())
    await settle()
    w.watch.follow(null)
    expect(w.sockets[0].closed).toBe(true)
    expect(w.watch.status()).toBe('off')
    vi.advanceTimersByTime(5 * RETRY_MAX_MS)
    expect(w.sockets).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('dispose closes everything', async () => {
    const w = world()
    w.watch.follow('alpha')
    await settle()
    w.last().say(welcome())
    await settle()
    w.watch.dispose()
    expect(w.sockets[0].closed).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('no socket address ever holds the token', async () => {
    const w = world()
    w.watch.follow('alpha')
    await settle()
    w.last().say(welcome())
    await settle()
    w.last().say(reconnect('wss://x.eventsub.wss.twitch.tv/ws?a=1'))
    w.last().say(welcome())
    await settle()
    w.last().drop()
    vi.advanceTimersByTime(1_000)
    expect(w.sockets.length).toBeGreaterThan(2)
    for (const socket of w.sockets) expect(socket.url).not.toContain(TOKEN)
    for (const call of w.calls) expect(JSON.stringify(call)).not.toContain(TOKEN)
  })
})
