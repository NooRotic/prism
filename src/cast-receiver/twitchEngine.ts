import type { CastChannel, FailReason } from '../lib/cast/messages'
import type { EngineReport, EngineSample, PlayEngine } from '../lib/cast/tuner'
import { keepOutOfTheWay, loadScriptTag } from './embedFrame'

/**
 * The TV's Twitch player: Twitch's Embed SDK, one player for as long as Twitch is on (a new one took 6.5 to 11.2 s to start
 * on the Gen 5; changing channel on one takes 2 to 3 s). What the lab measured is in tools/cast-lab/FINDINGS.md.
 */

const SDK = 'https://embed.twitch.tv/embed/v1.js'
/** `setVideo` plays a VOD given as 'v<id>' (lab test 8, 2026-11-29). */
export const VOD_ID_PREFIX = 'v'
/** Online, but the frame counts as covered this long: Twitch will not play it (findings 1). */
export const BLOCKED_AFTER_MS = 8_000
/**
 * Each channel change gets one answer, `online` or `offline`, 1.5 to 2 s after it (lab, findings 7). Flipping faster than that,
 * an answer can belong to the switch before; one that comes while an older switch is still unanswered is held this long, and
 * taken as the newest switch's only if nothing else comes (Twitch can drop the answer to a switch it was overtaken on).
 */
export const LATE_ANSWER_MS = 2_500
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
  /** Channel changes asked of Twitch that have not had their answer yet. */
  let unanswered = 0
  let held: ReturnType<typeof setTimeout> | null = null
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

  function dropHeld(): void {
    if (held) clearTimeout(held)
    held = null
  }

  /** An answer this switch can trust: offline fails it; online lets its start count (`late`: the picture may already play). */
  function take(said: 'online' | 'offline', late: boolean): void {
    if (said === 'offline') return fail('offline')
    onlineSeen = true
    arm()
    if (late && player && !player.isPaused()) onPlay()
  }

  /** Twitch's answer to a channel change. It names no channel: while an older switch still waits, it is that one's. */
  function answer(said: 'online' | 'offline'): void {
    if (channel?.kind !== 'twitch') return
    unanswered = Math.max(0, unanswered - 1)
    dropHeld()
    if (unanswered === 0) return take(said, false)
    const mine = channel
    held = setTimeout(() => {
      held = null
      if (channel !== mine) return
      unanswered = 0
      take(said, true)
    }, LATE_ANSWER_MS)
  }

  /** This tune's own start: after its `online` for a live channel, or with its own video on for a VOD. */
  function onPlay(): void {
    if (!channel || !player) return
    if (channel.kind === 'twitch') {
      if (onlineSeen) started = true
      return
    }
    // Twitch may name the recording 'v<id>' or '<id>', and nothing at all for a moment after a change: only another recording
    // named outright is the one before.
    const on = player.getVideo?.()
    const named = typeof on === 'string' ? on.replace(new RegExp(`^${VOD_ID_PREFIX}`), '') : ''
    if (named !== '' && named !== channel.videoId) return
    started = true
    if (seekTo !== null) {
      if (Math.abs(player.getCurrentTime() - seekTo) > SEEK_OFF_S) player.seek(seekTo)
      seekTo = null
    }
  }

  function build(first: TwitchChannel): void {
    const { Embed } = (window as unknown as { Twitch: TwitchSdk }).Twitch
    unanswered = first.kind === 'twitch' ? 1 : 0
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
    on('online', () => answer('online'))
    on('offline', () => answer('offline'))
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
      dropHeld()
      sdk ??= loadScript(SDK)
      await sdk
      if (channel !== next) return // a newer load came while the script was on its way
      if (!embed) return build(next)
      const change = () => {
        if (!player) return
        // A recording answers no `online`: nothing from before is still awaited after it.
        unanswered = next.kind === 'twitch' ? unanswered + 1 : 0
        if (next.kind === 'twitch') player.setChannel(next.login)
        else player.setVideo(`${VOD_ID_PREFIX}${next.videoId}`, next.at)
      }
      if (player) change()
      else pending = change
    },
    stop() {
      disarm()
      dropHeld()
      unanswered = 0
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
