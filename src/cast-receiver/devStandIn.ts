// The TV page without a TV, on the dev server only (`/cast/tv/index.html?dev`): a pretend player whose clock simply runs. Channels
// whose name has a digit fail at once, so every screen can be seen. Never part of the built page.
import type { CastLoadData, CastStream, ToTv } from '../lib/cast/messages'
import { fromEntry } from '../lib/cast/messages'
import type { CastEngine, PlayEngine } from '../lib/cast/tuner'
import { loadStreamSnapshot } from '../lib/streamsApi'
import { raidsFor } from './raids'
import type { TvAppProps } from './TvApp'
import { createTwitchSignIn } from './twitchSignIn'

export async function devProps(): Promise<TvAppProps> {
  const result = await loadStreamSnapshot()
  const streams = result.kind === 'ready' ? result.snapshot.streams : []
  let startedAt = 0
  let senderLoad: ((stream: CastStream, data: CastLoadData | null) => void) | null = null
  const begin = () => {
    startedAt = performance.now() + 2500
  }
  const engine: CastEngine = {
    load: (stream) => {
      begin()
      return /\d/.test(stream.name) ? Promise.reject(new Error('pretend failure')) : Promise.resolve()
    },
    stop: () => {},
    sample: () => (startedAt === 0 || performance.now() < startedAt ? null : { time: (performance.now() - startedAt) / 1000, paused: false, ended: false, stopped: false }),
    // Made-up numbers, so the debug line can be looked at.
    report: () =>
      startedAt === 0 || performance.now() < startedAt
        ? { engine: 'stand-in', step: startedAt === 0 ? null : 'PLAYER_LOADING' }
        : { engine: 'stand-in', step: 'PLAYING', width: 1920, height: 1080, bitrate: 6.2e6, bandwidth: 4.1e7, buffered: 8.4, behindLive: 4.1, dropped: 0 },
    onError: () => () => {},
    control: () => {},
    onSenderLoad: (listener) => {
      senderLoad = listener
      return () => {}
    },
  }
  setTimeout(() => {
    if (!streams[0]) return
    begin()
    senderLoad?.(fromEntry(streams[0]), { v: 1, id: streams[0].id, kind: streams[0].kind, live: true, favorites: streams.slice(0, 12).map((s) => s.id), group: null })
  }, 3000)
  const twitch = createTwitchSignIn(window.fetch.bind(window))
  // Twitch and YouTube stand in with the same pretend clock; their kind shows in the debug line.
  const pretend = (name: string): PlayEngine => ({ ...engine, report: () => ({ ...engine.report(), engine: `stand-in ${name}` }) })
  return {
    engines: { stream: engine, twitch: pretend('twitch'), youtube: pretend('youtube') },
    sendNow: (message) => console.info('now', message),
    leave: () => console.info('leave'),
    // In the dev tools: window.prismTvSend({ v: 1, type: 'watch', channel: { kind: 'twitch', login: 'vio', name: 'vio', logo: null } }).
    // Every message comes from one pretend computer, 'dev' (a sign-in belongs to the sender that gave it).
    onMessage: (listener) => {
      ;(window as unknown as { prismTvSend?: (message: ToTv) => void }).prismTvSend = (message) => listener(message, 'dev')
      return () => {}
    },
    twitch,
    // A real sign-in given with prismTvSend follows real raids, over a real socket.
    raids: raidsFor(twitch),
  }
}
