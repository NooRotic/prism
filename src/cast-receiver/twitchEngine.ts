import type { CastChannel, FailReason } from '../lib/cast/messages'
import type { EngineReport, EngineSample, PlayEngine } from '../lib/cast/tuner'

/**
 * The TV's Twitch player: Twitch's Embed SDK, one player for as long as Twitch is on (a new one took 6.5 to 11.2 s to start
 * on the Gen 5; changing channel on one takes 2 to 3 s). What the lab measured is in tools/cast-lab/FINDINGS.md.
 */

const SDK = 'https://embed.twitch.tv/embed/v1.js'
/** `setVideo` plays a VOD given as 'v<id>' (lab test 8, 2026-11-29). */
export const VOD_ID_PREFIX = 'v'
/** Online, but the frame counts as covered this long: Twitch will not play it (findings 1). */
export const BLOCKED_AFTER_MS = 8_000
/** `setVideo`'s start time was not kept on the Gen 5: a VOD further than this from where it should be is moved there. */
const SEEK_OFF_S = 5

interface TwitchPlayer {
  setChannel(login: string): void
  setVideo(id: string, timestamp: number): void
  play(): void
  pause(): void
  seek(seconds: number): void
  getCurrentTime(): number
  getDuration(): number
  isPaused(): boolean
  getVideo?(): string
  getPlaybackStats?(): Record<string, unknown>
}

interface TwitchEmbed {
  addEventListener(name: string, listener: () => void): void
  getPlayer(): TwitchPlayer
}

interface TwitchSdk {
  Embed: { new (element: HTMLElement, options: Record<string, unknown>): TwitchEmbed; VIDEO_READY: string; VIDEO_PLAY: string }
}

type TwitchChannel = Extract<CastChannel, { kind: 'twitch' | 'twitch-vod' }>

function loadScriptTag(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = src
    script.onload = () => resolve()
    script.onerror = () => reject(new Error(`could not load ${src}`))
    document.head.appendChild(script)
  })
}

/** The frame never takes the remote's keys, and is never allowed full screen (keys would go into it). */
function keepOutOfTheWay(frame: HTMLIFrameElement): void {
  frame.tabIndex = -1
  frame.removeAttribute('allowfullscreen')
  const allow = (frame.getAttribute('allow') ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part !== '' && !part.startsWith('fullscreen'))
  frame.setAttribute('allow', allow.join('; '))
}

const number = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

export function createTwitchEngine(host: () => HTMLElement, parent: string, loadScript: (src: string) => Promise<void> = loadScriptTag): PlayEngine {
  let sdk: Promise<void> | null = null
  let box: HTMLElement | null = null
  let embed: TwitchEmbed | null = null
  let player: TwitchPlayer | null = null
  let observer: IntersectionObserver | null = null
  let channel: TwitchChannel | null = null
  /** A change asked for before the player was ready. */
  let pending: (() => void) | null = null
  let onlineSeen = false
  let started = false
  let ended = false
  let seekTo: number | null = null
  let visible = true
  let blocked: ReturnType<typeof setTimeout> | null = null
  let step: string | null = null
  const errors = new Set<(reason: FailReason | null) => void>()
  const fail = (reason: FailReason | null) => {
    for (const listener of [...errors]) listener(reason)
  }

  function disarm(): void {
    if (blocked) clearTimeout(blocked)
    blocked = null
  }
  /** Covered while online: if it lasts, Twitch will not play (a starting player looks the same for about 2 s). */
  function arm(): void {
    if (blocked || visible || !onlineSeen) return
    const mine = channel
    blocked = setTimeout(() => {
      blocked = null
      if (channel === mine && !visible) fail('blocked')
    }, BLOCKED_AFTER_MS)
  }

  /** This tune's own start: after its `online` for a live channel, or with its own video on for a VOD. */
  function onPlay(): void {
    if (!channel || !player) return
    if (channel.kind === 'twitch') {
      if (onlineSeen) started = true
      return
    }
    const on = player.getVideo?.()
    if (on !== undefined && on !== channel.videoId) return
    started = true
    if (seekTo !== null) {
      if (Math.abs(player.getCurrentTime() - seekTo) > SEEK_OFF_S) player.seek(seekTo)
      seekTo = null
    }
  }

  function build(first: TwitchChannel): void {
    const { Embed } = (window as unknown as { Twitch: TwitchSdk }).Twitch
    box = document.createElement('div')
    box.style.width = '100%'
    box.style.height = '100%'
    host().appendChild(box)
    const what = first.kind === 'twitch' ? { channel: first.login } : { video: `${VOD_ID_PREFIX}${first.videoId}` }
    const mine = new Embed(box, { ...what, parent: [parent], layout: 'video', autoplay: true, muted: false, width: '100%', height: '100%' })
    embed = mine
    const on = (name: string, handle: () => void) =>
      mine.addEventListener(name, () => {
        if (embed !== mine) return
        step = name
        handle()
      })
    on(Embed.VIDEO_READY, () => {
      player = mine.getPlayer()
      const later = pending
      pending = null
      later?.()
    })
    on(Embed.VIDEO_PLAY, onPlay)
    on('playing', onPlay)
    on('online', () => {
      if (channel?.kind !== 'twitch') return
      onlineSeen = true
      arm()
    })
    on('offline', () => {
      if (channel?.kind === 'twitch') fail('offline')
    })
    on('ended', () => {
      ended = true
    })
    on('pause', () => {})
    const frame = box.querySelector('iframe')
    if (!frame) return
    keepOutOfTheWay(frame)
    if (typeof IntersectionObserver !== 'function') return
    observer = new IntersectionObserver(
      (entries) => {
        const last = entries[entries.length - 1] as IntersectionObserverEntry & { isVisible?: boolean }
        visible = last.isVisible !== false
        if (visible) disarm()
        else arm()
      },
      { trackVisibility: true, delay: 100 } as IntersectionObserverInit,
    )
    observer.observe(frame)
  }

  return {
    async load(next) {
      if (next.kind !== 'twitch' && next.kind !== 'twitch-vod') throw new Error('not a Twitch channel')
      channel = next
      onlineSeen = false
      started = false
      ended = false
      seekTo = next.kind === 'twitch-vod' ? next.at : null
      step = null
      disarm()
      sdk ??= loadScript(SDK)
      await sdk
      if (channel !== next) return // a newer load came while the script was on its way
      if (!embed) return build(next)
      const change = () => (next.kind === 'twitch' ? player?.setChannel(next.login) : player?.setVideo(`${VOD_ID_PREFIX}${next.videoId}`, next.at))
      if (player) change()
      else pending = change
    },
    stop() {
      disarm()
      observer?.disconnect()
      observer = null
      box?.remove()
      box = null
      embed = null
      player = null
      pending = null
      channel = null
      started = false
      visible = true
    },
    sample(): EngineSample | null {
      if (!started || !player) return null
      return { time: player.getCurrentTime(), paused: player.isPaused(), ended, stopped: false }
    },
    report(): EngineReport {
      const report: EngineReport = { engine: 'twitch', step }
      if (!player) return report
      let stats: Record<string, unknown> = {}
      try {
        stats = player.getPlaybackStats?.() ?? {}
      } catch {
        /* not ready yet: nothing to add */
      }
      // Right after a change Twitch says 0x0 and a negative fps for a moment (lab test 8): those are left out.
      const size = /^(\d+)x(\d+)$/.exec(String(stats.videoResolution ?? ''))
      if (size && Number(size[1]) > 0 && Number(size[2]) > 0) {
        report.width = Number(size[1])
        report.height = Number(size[2])
      }
      const fps = number(stats.fps)
      if (fps !== null && fps > 0) report.fps = fps
      const behind = number(stats.hlsLatencyBroadcaster)
      if (behind !== null && behind > 0) report.behindLive = behind
      const dropped = number(stats.skippedFrames)
      if (dropped !== null && dropped >= 0) report.dropped = dropped
      if (channel?.kind === 'twitch-vod') {
        const duration = number(player.getDuration())
        if (duration !== null && duration > 0) report.duration = duration
      }
      return report
    },
    onError(listener) {
      errors.add(listener)
      return () => {
        errors.delete(listener)
      }
    },
    control(action, value) {
      if (!player) return
      if (action === 'play') player.play()
      else if (action === 'pause') player.pause()
      else if (typeof value === 'number') player.seek(value)
    },
  }
}
