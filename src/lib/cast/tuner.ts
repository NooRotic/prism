import type { CastChannel, CastLoadData, CastStream, ChannelKind, FailReason, TvState } from './messages'

export interface EngineSample {
  time: number
  paused: boolean
  /** A recording reached its end. */
  ended: boolean
  /** Someone stopped it (a voice command, another app's remote), as opposed to it failing. */
  stopped: boolean
}

/**
 * What the player is doing, for the TV's debug line. Numbers are there only when the player gives a real one; never anything
 * from the stream's address.
 */
export interface EngineReport {
  /** Which player: 'shaka' on the TV. */
  engine: string
  /** The latest thing the player said about the stream that is on: 'PLAYER_LOADING', 'BUFFERING', 'ERROR 905' and so on. */
  step: string | null
  width?: number
  height?: number
  /** Bits a second of what is playing. */
  bitrate?: number
  /** Bits a second the connection was measured at. */
  bandwidth?: number
  /** Seconds buffered ahead of the picture. */
  buffered?: number
  /** Seconds behind the live edge (live streams only). */
  behindLive?: number
  dropped?: number
  /** Frames a second, when the player says (Twitch does). */
  fps?: number
  /** Seconds long, for a recording or a video. */
  duration?: number
}

/** A player. Only one plays at a time; the tuner hands each channel to the one for its kind. */
export interface PlayEngine {
  /** Rejects when the load is refused. */
  load(channel: CastChannel): Promise<void>
  stop(): void
  /** The current channel's, or null while it has none: never the previous channel's. */
  sample(): EngineSample | null
  /** Why, when the player knows (offline, refused, blocked). */
  onError(listener: (reason: FailReason | null) => void): () => void
  report(): EngineReport
  control(action: 'play' | 'pause' | 'seek', value?: number): void
}

/** Cast's own player, for HLS and DASH: it also hears the loads a sender makes. */
export interface CastEngine extends PlayEngine {
  onSenderLoad(listener: (stream: CastStream, data: CastLoadData | null) => void): () => void
}

export interface Engines {
  stream: CastEngine
  twitch: PlayEngine
  youtube: PlayEngine
}

export const engineFor = (kind: ChannelKind): keyof Engines => (kind === 'twitch' || kind === 'twitch-vod' ? 'twitch' : kind === 'youtube' ? 'youtube' : 'stream')

export interface TunerView {
  channel: CastChannel | null
  state: TvState
  /** Why it is not playing, when the player said. */
  reason: FailReason | null
}

export interface Tuner {
  /**
   * `fresh` stops the player before the load, so it builds a new one: for a Twitch player that may have died when its channel
   * ended (a raid's hop that never starts), where `setChannel` would go to a dead player.
   */
  tune(channel: CastChannel, options?: { fresh?: boolean }): void
  /** A load the sender made: already on its way, only watched. */
  adopt(stream: CastStream): void
  control(action: 'play' | 'pause' | 'seek', value?: number): void
  tick(now: number): void
  view(): TunerView
  subscribe(listener: () => void): () => void
}

export const FAIL_AFTER_MS = 20_000
/** Twitch and YouTube: a new Twitch player took up to 11 s on the Gen 5, and an ad may come first. */
export const EMBED_FAIL_AFTER_MS = 60_000
const BUFFERING_AFTER_MS = 1_000
/**
 * Twitch's clock moves in steps of about 1 s (read every 250 ms, it stood still 1000 to 1259 ms between them, 2026-12-03),
 * so 1 s still means nothing there: it put the banner up, and squeezed the picture, for a tick every few seconds. YouTube's
 * goes the same way, as both are embeds that get squeezed.
 */
export const EMBED_BUFFERING_AFTER_MS = 3_000
const MOVED_S = 0.05
/** A step forward this much longer than the time that passed is a jump (to the live edge, or after a sliding window), not play. */
const JUMP_S = 1

/**
 * Watches whether what was tuned really plays. What counts is the picture's clock moving, not what the player reports. It
 * holds three players and only one is live: moving to another kind stops the old one first.
 */
export function createTuner(engines: Engines, now: () => number): Tuner {
  let current: TunerView = { channel: null, state: 'idle', reason: null }
  // Each tune has a number; an answer from an older one is ignored.
  let tune = 0
  let live: keyof Engines = 'stream'
  let lastTime: number | null = null
  let lastSampleAt = 0
  let lastMoveAt = 0
  let started = false
  const listeners = new Set<() => void>()

  function set(next: TunerView): void {
    if (next.channel === current.channel && next.state === current.state && next.reason === current.reason) return
    current = next
    for (const listener of [...listeners]) listener()
  }
  const setState = (state: TvState, reason: FailReason | null = null) => set({ channel: current.channel, state, reason })

  /** The player for this kind becomes the live one; the one before is stopped (it may say STOPPED: that is ours, not news). */
  function handTo(kind: keyof Engines): void {
    if (kind === live) return
    engines[live].stop()
    live = kind
  }

  function begin(channel: CastChannel): number {
    tune += 1
    lastTime = null
    lastMoveAt = now()
    started = false
    set({ channel, state: 'tuning', reason: null })
    return tune
  }

  const failAfter = () => (live === 'stream' ? FAIL_AFTER_MS : EMBED_FAIL_AFTER_MS)
  const bufferingAfter = () => (live === 'stream' ? BUFFERING_AFTER_MS : EMBED_BUFFERING_AFTER_MS)

  /** Whether the picture's clock went on as it does when playing. Keeps what it saw for the next look. */
  function playedOn(sample: EngineSample | null, at: number): boolean {
    if (sample === null) {
      lastTime = null
      return false
    }
    const forward = lastTime === null ? 0 : sample.time - lastTime
    const most = ((at - lastSampleAt) / 1000) * 2 + JUMP_S
    if (lastTime === null || Math.abs(forward) > MOVED_S) lastTime = sample.time
    lastSampleAt = at
    return forward > MOVED_S && forward <= most
  }

  for (const kind of ['stream', 'twitch', 'youtube'] as const) {
    engines[kind].onError((reason) => {
      if (kind === live && current.channel) setState('failed', reason)
    })
  }

  return {
    tune(channel, options = {}) {
      const kind = engineFor(channel.kind)
      // An embed that stopped moving with no word from its player may be a dead frame (Twitch's own raid-following kills it):
      // the next pick of that kind builds a new player rather than going to the old one. One that said why (offline) is kept.
      const dead = kind === live && live !== 'stream' && current.state === 'failed' && current.reason === null
      handTo(kind)
      if (options.fresh || dead) engines[live].stop()
      const mine = begin(channel)
      engines[live].load(channel).catch(() => {
        if (mine === tune) setState('failed')
      })
    },
    adopt(stream) {
      handTo('stream')
      begin(stream)
    },
    control(action, value) {
      if (current.channel) engines[live].control(action, value)
    },
    tick(at) {
      if (!current.channel) return
      const sample = engines[live].sample()
      if (sample?.stopped) {
        tune += 1 // a load that was still on its way has nothing more to say
        return set({ channel: null, state: 'idle', reason: null })
      }
      if (sample?.ended) return setState('ended')
      if (sample?.paused) {
        lastTime = sample.time
        lastSampleAt = at
        lastMoveAt = at
        started = true
        return setState('paused')
      }
      const moved = playedOn(sample, at)
      if (moved) {
        lastMoveAt = at
        started = true
        return setState('playing')
      }
      if (current.state === 'failed') return
      const still = at - lastMoveAt
      if (still >= failAfter()) setState('failed')
      else if (!started) setState('tuning')
      else setState(still >= bufferingAfter() ? 'buffering' : 'playing')
    },
    view: () => current,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
