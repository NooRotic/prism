import type { CastChannel, FailReason } from '../lib/cast/messages'
import type { EngineReport, EngineSample, PlayEngine } from '../lib/cast/tuner'
import { keepOutOfTheWay, loadScriptTag } from './embedFrame'

/**
 * The TV's YouTube player: the IFrame API, one player for as long as YouTube videos are on. It plays under Cast's own layer
 * (the lab: ready in 1.6 s, playing in 4 s), and gets the same layout as Twitch anyway.
 */

const API = 'https://www.youtube.com/iframe_api'
/** YouTube's states: -1 unstarted, 0 ended, 1 playing, 2 paused, 3 buffering, 5 cued. */
const PLAYING = 1
const PAUSED = 2
const ENDED = 0
/** The video's owner does not allow it in other sites. */
const REFUSED: ReadonlySet<number> = new Set([101, 150])
/** What `getPlaybackQuality` names, as lines of picture. */
const QUALITY_HEIGHT: Record<string, number> = { hd2160: 2160, hd1440: 1440, hd1080: 1080, hd720: 720, large: 480, medium: 360, small: 240, tiny: 144 }

interface YoutubePlayer {
  loadVideoById(options: { videoId: string; startSeconds: number }): void
  playVideo(): void
  pauseVideo(): void
  seekTo(seconds: number, allowSeekAhead: boolean): void
  destroy(): void
  getCurrentTime(): number
  getDuration(): number
  getPlayerState(): number
  getPlaybackQuality?(): string
}

interface YoutubeApi {
  Player: new (element: HTMLElement, options: Record<string, unknown>) => YoutubePlayer
}

type YoutubeChannel = Extract<CastChannel, { kind: 'youtube' }>

const apiWindow = () => window as unknown as { YT?: YoutubeApi; onYouTubeIframeAPIReady?: () => void }

export function createYoutubeEngine(host: () => HTMLElement, origin: string, loadScript: (src: string) => Promise<void> = loadScriptTag): PlayEngine {
  let api: Promise<void> | null = null
  let box: HTMLElement | null = null
  let player: YoutubePlayer | null = null
  let ready = false
  let channel: YoutubeChannel | null = null
  let pending: YoutubeChannel | null = null
  let started = false
  let step: string | null = null
  const errors = new Set<(reason: FailReason | null) => void>()

  function loadApi(): Promise<void> {
    if (apiWindow().YT?.Player) return Promise.resolve()
    return new Promise((resolve, reject) => {
      const before = apiWindow().onYouTubeIframeAPIReady
      apiWindow().onYouTubeIframeAPIReady = () => {
        before?.()
        resolve()
      }
      loadScript(API).catch(reject)
    })
  }

  function build(first: YoutubeChannel): void {
    const { Player } = apiWindow().YT as YoutubeApi
    box = document.createElement('div')
    const place = document.createElement('div')
    box.style.width = '100%'
    box.style.height = '100%'
    box.appendChild(place)
    host().appendChild(box)
    const mine = new Player(place, {
      width: '100%',
      height: '100%',
      videoId: first.videoId,
      playerVars: { autoplay: 1, controls: 0, playsinline: 1, rel: 0, origin, start: Math.floor(first.at) },
      events: {
        onReady: () => {
          if (player !== mine) return
          ready = true
          step = 'ready'
          const later = pending
          pending = null
          if (later) mine.loadVideoById({ videoId: later.videoId, startSeconds: later.at })
          else mine.playVideo()
        },
        onStateChange: (event: { data?: number }) => {
          if (player !== mine) return
          step = `state ${event.data}`
          if (event.data === PLAYING) started = true
        },
        onError: (event: { data?: number }) => {
          if (player !== mine || !channel) return
          step = `error ${event.data}`
          const reason: FailReason | null = REFUSED.has(event.data ?? -1) ? 'not-embeddable' : null
          for (const listener of [...errors]) listener(reason)
        },
      },
    })
    player = mine
    const frame = box.querySelector('iframe')
    if (frame) keepOutOfTheWay(frame)
  }

  return {
    async load(next) {
      if (next.kind !== 'youtube') throw new Error('not a YouTube video')
      channel = next
      started = false
      step = null
      api ??= loadApi()
      await api
      if (channel !== next) return // a newer load came while the API was on its way
      if (!player) return build(next)
      if (ready) player.loadVideoById({ videoId: next.videoId, startSeconds: next.at })
      else pending = next
    },
    stop() {
      try {
        player?.destroy()
      } catch {
        /* already gone */
      }
      box?.remove()
      box = null
      player = null
      ready = false
      pending = null
      channel = null
      started = false
    },
    sample(): EngineSample | null {
      if (!started || !player) return null
      const state = player.getPlayerState()
      return { time: player.getCurrentTime(), paused: state === PAUSED, ended: state === ENDED, stopped: false }
    },
    report(): EngineReport {
      const report: EngineReport = { engine: 'youtube', step }
      if (!player || !ready) return report
      const duration = player.getDuration()
      if (Number.isFinite(duration) && duration > 0) report.duration = duration
      const height = QUALITY_HEIGHT[player.getPlaybackQuality?.() ?? '']
      if (height) report.height = height
      return report
    },
    onError(listener) {
      errors.add(listener)
      return () => {
        errors.delete(listener)
      }
    },
    control(action, value) {
      if (!player || !ready) return
      if (action === 'play') player.playVideo()
      else if (action === 'pause') player.pauseVideo()
      else if (typeof value === 'number') player.seekTo(value, true)
    },
  }
}
