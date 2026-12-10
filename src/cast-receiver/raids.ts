import { isLogin, nameOf } from '../lib/cast/messages'
import type { TwitchSignIn } from './twitchSignIn'

/**
 * Following the playing channel's raid (spec 2026-12-03-tv-twitch-sign-in-design.md, "Following a raid"): one EventSub
 * socket, one `channel.raid` subscription for the channel on now, and Twitch's upkeep rules (rule 9).
 *
 * The token never comes here: Twitch is called through the sign-in's `helix`, and a socket only ever opens at Twitch's own
 * address or the one its reconnect names (checked to be Twitch's). Nothing is sent on a socket; `SocketLike` has no way to.
 */

export const EVENTSUB_URL = 'wss://eventsub.wss.twitch.tv/ws'
/** The longest wait before a lost socket is opened again. */
export const RETRY_MAX_MS = 60_000
const RETRY_FIRST_MS = 1_000
/** Twitch's own default, used until a welcome names one: also how long a new socket may take to say welcome. */
const KEEPALIVE_DEFAULT_S = 10
/** A keepalive is a promise of some message within that time; this much more is allowed for the network. */
const KEEPALIVE_SLACK_MS = 2_000
const SUBSCRIPTIONS = '/eventsub/subscriptions'

export interface SocketLike {
  onmessage: ((event: { data: unknown }) => void) | null
  onclose: (() => void) | null
  close(): void
}

export interface Raid {
  fromLogin: string
  fromName: string
  toLogin: string
  toName: string
  /** The target's Twitch id, as the event names it (null when it does not): its content warning is looked up with it. */
  toId: string | null
}

export type RaidStatus = 'on' | 'off' | 'failing'

export interface RaidWatch {
  /** The live Twitch channel to listen to (after 5 s on), or null to stop: the socket closes. */
  follow(login: string | null): void
  status(): RaidStatus
  subscribe(listener: () => void): () => void
  dispose(): void
}

export interface RaidWatchDeps {
  helix: TwitchSignIn['helix']
  /** A channel's Twitch id, when the TV already knows it (its own Twitch Live rows). */
  idOf(login: string): string | null
  open(url: string): SocketLike
  onRaid(raid: Raid): void
}

/** The browser's WebSocket as the watch sees it: messages and a close, nothing to send with. */
export function openWebSocket(url: string): SocketLike {
  const ws = new WebSocket(url)
  const socket: SocketLike = { onmessage: null, onclose: null, close: () => ws.close() }
  ws.onmessage = (event) => socket.onmessage?.({ data: event.data })
  ws.onclose = () => socket.onclose?.()
  return socket
}

/** The watch as the TV page makes it: Twitch called through the sign-in, ids from its own Twitch Live, the browser's socket. */
export const raidsFor =
  (twitch: TwitchSignIn) =>
  (onRaid: (raid: Raid) => void): RaidWatch =>
    createRaidWatch({ helix: twitch.helix, idOf: (login) => twitch.view().ids.get(login) ?? null, open: openWebSocket, onRaid })

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)

/** The first row's `id` of a Helix answer: a user looked up, or a subscription made. */
function firstId(body: unknown): string | null {
  if (!isRecord(body) || !Array.isArray(body.data)) return null
  const row: unknown = body.data[0]
  return isRecord(row) ? text(row.id) : null
}

/** A reconnect goes only to Twitch: `wss:` on a host of twitch.tv. */
function twitchSocket(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'wss:' && parsed.hostname.endsWith('.twitch.tv')
  } catch {
    return false
  }
}

function parse(data: unknown): { type: string; payload: unknown } | null {
  if (typeof data !== 'string') return null
  try {
    const message: unknown = JSON.parse(data)
    if (!isRecord(message) || !isRecord(message.metadata)) return null
    const type = text(message.metadata.message_type)
    return type === null ? null : { type, payload: message.payload }
  } catch {
    return null
  }
}

const loginOf = (value: unknown): string | null => {
  const login = typeof value === 'string' ? value.toLowerCase() : null
  return isLogin(login) ? login : null
}

export function createRaidWatch({ helix, idOf, open, onRaid }: RaidWatchDeps): RaidWatch {
  let wanted: { login: string; id: string | null } | null = null
  /** Each follow has a number: an answer that comes for an older one is not used (its subscription is deleted). */
  let seq = 0
  let active: SocketLike | null = null
  /** The socket a reconnect opened: it takes over at its welcome. */
  let next: SocketLike | null = null
  let session: string | null = null
  /**
   * Which run of sockets this is: it changes only when they all close (lost, refused, unfollowed), never on a reconnect, whose
   * socket keeps the subscriptions made on the one before. An answer from an older run is for a subscription that is gone.
   */
  let run = 0
  let keepaliveMs = KEEPALIVE_DEFAULT_S * 1000 + KEEPALIVE_SLACK_MS
  let keepaliveTimer: ReturnType<typeof setTimeout> | null = null
  let retryTimer: ReturnType<typeof setTimeout> | null = null
  let retryMs = RETRY_FIRST_MS
  let subscription: { id: string; channel: string } | null = null
  /** Twitch said no for this channel (or does not know it): no new try until another one is followed. */
  let refused = false
  let failing = false
  /** Ids learned on the way (looked up, or named by a raid), so a chain of raids needs no look-up. */
  const known = new Map<string, string>()
  const listeners = new Set<() => void>()
  let told: RaidStatus = 'off'
  let disposed = false

  const status = (): RaidStatus => {
    if (wanted === null) return 'off'
    if (failing) return 'failing'
    return subscription !== null && subscription.channel === wanted.id ? 'on' : 'off'
  }

  function changed(): void {
    const now = status()
    if (now === told) return
    told = now
    for (const listener of [...listeners]) listener()
  }

  function shut(socket: SocketLike | null): void {
    if (!socket) return
    socket.onmessage = null
    socket.onclose = null
    try {
      socket.close()
    } catch {
      // already closed
    }
  }

  /** Every socket and timer gone; a closed socket's subscriptions end with it. */
  function closeAll(): void {
    shut(active)
    shut(next)
    active = null
    next = null
    session = null
    subscription = null
    run += 1
    if (keepaliveTimer) clearTimeout(keepaliveTimer)
    if (retryTimer) clearTimeout(retryTimer)
    keepaliveTimer = null
    retryTimer = null
  }

  function armKeepalive(): void {
    if (keepaliveTimer) clearTimeout(keepaliveTimer)
    keepaliveTimer = setTimeout(lost, keepaliveMs)
  }

  /** The socket is gone: another opens after a wait that doubles up to a minute, and subscribes again at its welcome. */
  function lost(): void {
    closeAll()
    failing = true
    changed()
    if (wanted === null || refused || disposed) return
    retryTimer = setTimeout(() => {
      retryTimer = null
      connect(EVENTSUB_URL, false)
    }, retryMs)
    retryMs = Math.min(retryMs * 2, RETRY_MAX_MS)
  }

  /** No raids for this channel: Twitch refused the subscription or revoked it, or does not know the channel. */
  function refuse(): void {
    closeAll()
    refused = true
    failing = true
    changed()
  }

  /** `carries`: a reconnect's socket, which keeps the subscription it takes over. */
  function connect(url: string, carries: boolean): void {
    const socket = open(url)
    if (carries) {
      next = socket
    } else {
      active = socket
      keepaliveMs = KEEPALIVE_DEFAULT_S * 1000 + KEEPALIVE_SLACK_MS
      armKeepalive()
    }
    socket.onmessage = (event) => hear(socket, carries, event.data)
    socket.onclose = () => {
      if (socket === next) {
        next = null // the reconnect failed; the old socket goes on until it ends too
      } else if (socket === active) {
        if (next) {
          active = next // the old one ended first: the reconnect's socket takes over at its welcome
          next = null
        } else {
          lost()
        }
      }
    }
  }

  function hear(socket: SocketLike, carries: boolean, data: unknown): void {
    if (socket !== active && socket !== next) return
    const message = parse(data)
    if (!message) return
    if (message.type === 'session_welcome') return welcome(socket, carries, message.payload)
    if (socket !== active) return
    armKeepalive() // any message counts as the socket being alive
    if (message.type === 'session_reconnect') return reconnect(message.payload)
    if (message.type === 'revocation') return revoked(message.payload)
    if (message.type === 'notification') return notified(message.payload)
  }

  function welcome(socket: SocketLike, carries: boolean, payload: unknown): void {
    const about = isRecord(payload) && isRecord(payload.session) ? payload.session : null
    const id = about ? text(about.id) : null
    if (about === null || id === null) return
    const seconds = typeof about.keepalive_timeout_seconds === 'number' && about.keepalive_timeout_seconds > 0 ? about.keepalive_timeout_seconds : KEEPALIVE_DEFAULT_S
    if (socket === next) {
      shut(active) // the old socket closes only now, after the new one's welcome
      active = socket
      next = null
    }
    session = id
    keepaliveMs = seconds * 1000 + KEEPALIVE_SLACK_MS
    armKeepalive()
    if (!carries) void subscribeRaid()
  }

  function reconnect(payload: unknown): void {
    const url = isRecord(payload) && isRecord(payload.session) ? text(payload.session.reconnect_url) : null
    if (url === null || !twitchSocket(url)) return lost()
    shut(next) // a second reconnect: the newer address wins
    next = null
    connect(url, true)
  }

  function revoked(payload: unknown): void {
    const id = isRecord(payload) && isRecord(payload.subscription) ? text(payload.subscription.id) : null
    if (id !== null && id === subscription?.id) refuse()
  }

  function notified(payload: unknown): void {
    if (!isRecord(payload) || !isRecord(payload.subscription) || payload.subscription.type !== 'channel.raid' || !isRecord(payload.event)) return
    const event = payload.event
    if (wanted === null || wanted.id === null || text(event.from_broadcaster_user_id) !== wanted.id) return
    const fromLogin = loginOf(event.from_broadcaster_user_login)
    const toLogin = loginOf(event.to_broadcaster_user_login)
    if (fromLogin === null || toLogin === null) return
    const toId = text(event.to_broadcaster_user_id)
    if (toId !== null) known.set(toLogin, toId)
    onRaid({
      fromLogin,
      fromName: nameOf(event.from_broadcaster_user_name) ?? fromLogin,
      toLogin,
      toName: nameOf(event.to_broadcaster_user_name) ?? toLogin,
      toId,
    })
  }

  const remove = (id: string) => void helix(`${SUBSCRIPTIONS}?id=${encodeURIComponent(id)}`, { method: 'DELETE' })

  /** A subscription for the wanted channel on this socket; the one before is deleted once it is made (one at a time). */
  async function subscribeRaid(): Promise<void> {
    const mine = seq
    const mineRun = run
    const at = session
    const channel = wanted?.id ?? null
    if (channel === null || at === null || refused || subscription?.channel === channel) return
    const answer = await helix(SUBSCRIPTIONS, {
      method: 'POST',
      body: { type: 'channel.raid', version: '1', condition: { from_broadcaster_user_id: channel }, transport: { method: 'websocket', session_id: at } },
    })
    if (disposed || mineRun !== run) return // those sockets are gone, and their subscriptions with them
    const made = answer.status === 202 ? firstId(answer.body) : null
    if (mine !== seq) {
      if (made !== null) remove(made) // made for a channel the TV has left while it was on its way
      return
    }
    // Sent for the session a reconnect has just replaced: Twitch may have refused it for that alone, so the new one is asked.
    if (made === null && session !== at) return void subscribeRaid()
    if (made === null) return refuse()
    const before = subscription
    subscription = { id: made, channel }
    failing = false
    retryMs = RETRY_FIRST_MS
    changed()
    if (before !== null) remove(before.id)
  }

  async function lookUp(login: string, mine: number): Promise<void> {
    const answer = await helix(`/users?login=${encodeURIComponent(login)}`)
    if (disposed || mine !== seq) return
    const id = answer.status === 200 ? firstId(answer.body) : null
    if (id === null) return refuse()
    known.set(login, id)
    wanted = { login, id }
    start()
  }

  /** Subscribe now on a socket that has said welcome; else open one, whose welcome subscribes. */
  function start(): void {
    if (session !== null) return void subscribeRaid()
    if (active !== null || retryTimer !== null) return
    connect(EVENTSUB_URL, false)
  }

  return {
    follow(login) {
      if (disposed) return
      const key = login === null ? null : login.toLowerCase()
      if (key === (wanted?.login ?? null)) return
      seq += 1
      refused = false
      failing = false
      if (key === null) {
        wanted = null
        closeAll()
        retryMs = RETRY_FIRST_MS
        return changed()
      }
      const id = idOf(key) ?? known.get(key) ?? null
      wanted = { login: key, id }
      changed()
      if (id !== null) start()
      else void lookUp(key, seq)
    },
    status,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    dispose() {
      disposed = true
      wanted = null
      closeAll()
      listeners.clear()
    },
  }
}
