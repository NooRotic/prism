import type { CastChannel, FailReason } from '../../lib/cast/messages'
import { createYoutubeEngine } from '../youtubeEngine'

const YT = (videoId: string, at = 0): CastChannel => ({ kind: 'youtube', videoId, name: videoId, live: false, logo: null, at })

interface FakePlayer {
  options: { videoId: string; playerVars: Record<string, unknown>; events: Record<string, (e: { data?: number }) => void> }
  loadVideoById: ReturnType<typeof vi.fn>
  playVideo: ReturnType<typeof vi.fn>
  pauseVideo: ReturnType<typeof vi.fn>
  seekTo: ReturnType<typeof vi.fn>
  mute: ReturnType<typeof vi.fn>
  destroy: ReturnType<typeof vi.fn>
}

/** The IFrame API as YouTube gives it: a Player built on an element, with events in its options. */
function fakeYoutube() {
  const players: FakePlayer[] = []
  const state = { time: 0, duration: 0, playerState: -1, quality: 'hd720' }
  class Player {
    options: FakePlayer['options']
    loadVideoById = vi.fn()
    playVideo = vi.fn()
    pauseVideo = vi.fn()
    seekTo = vi.fn()
    mute = vi.fn()
    destroy = vi.fn()
    getCurrentTime = () => state.time
    getDuration = () => state.duration
    getPlayerState = () => state.playerState
    getPlaybackQuality = () => state.quality
    constructor(el: HTMLElement, options: FakePlayer['options']) {
      this.options = options
      players.push(this as unknown as FakePlayer)
      const frame = document.createElement('iframe')
      frame.setAttribute('allow', 'autoplay; encrypted-media; fullscreen')
      el.appendChild(frame)
    }
  }
  const last = () => players[players.length - 1]
  return {
    install: () => vi.stubGlobal('YT', { Player }),
    players,
    state,
    last,
    ready: () => last().options.events.onReady({}),
    change: (data: number) => {
      state.playerState = data
      last().options.events.onStateChange({ data })
    },
    error: (data: number) => last().options.events.onError({ data }),
  }
}

function setup() {
  const host = document.createElement('div')
  const youtube = fakeYoutube()
  const loadScript = vi.fn(async () => {
    youtube.install()
    ;(window as unknown as { onYouTubeIframeAPIReady?: () => void }).onYouTubeIframeAPIReady?.()
  })
  const engine = createYoutubeEngine(() => host, 'https://prism-cast.nooroticx.tv', loadScript)
  const errors: (FailReason | null)[] = []
  engine.onError((reason) => errors.push(reason))
  return { host, youtube, loadScript, engine, errors }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

it('builds one player with no controls and the TV page as origin, then loads by id', async () => {
  const { youtube, engine, loadScript } = setup()
  await engine.load(YT('aqz-KE-bpKQ', 30))
  expect(loadScript).toHaveBeenCalledWith('https://www.youtube.com/iframe_api')
  expect(youtube.players).toHaveLength(1)
  expect(youtube.players[0].options.videoId).toBe('aqz-KE-bpKQ')
  expect(youtube.players[0].options.playerVars).toMatchObject({ autoplay: 1, controls: 0, playsinline: 1, origin: 'https://prism-cast.nooroticx.tv', start: 30 })
  youtube.ready()
  await engine.load(YT('M7lc1UVf-VE', 0))
  expect(youtube.players).toHaveLength(1)
  expect(youtube.last().loadVideoById).toHaveBeenLastCalledWith({ videoId: 'M7lc1UVf-VE', startSeconds: 0 })
})

it('loads a video asked for before the player was ready, once it is', async () => {
  const { youtube, engine } = setup()
  await engine.load(YT('aqz-KE-bpKQ'))
  await engine.load(YT('M7lc1UVf-VE', 12))
  expect(youtube.last().loadVideoById).not.toHaveBeenCalled()
  youtube.ready()
  expect(youtube.last().loadVideoById).toHaveBeenCalledWith({ videoId: 'M7lc1UVf-VE', startSeconds: 12 })
})

it('plays when ready, with sound: never muted by itself', async () => {
  const { youtube, engine } = setup()
  await engine.load(YT('aqz-KE-bpKQ'))
  youtube.ready()
  expect(youtube.last().playVideo).toHaveBeenCalled()
  expect(youtube.last().mute).not.toHaveBeenCalled()
})

it('says not-embeddable for errors 101 and 150, and gives no reason for 100', async () => {
  const { youtube, engine, errors } = setup()
  await engine.load(YT('aqz-KE-bpKQ'))
  youtube.error(150)
  youtube.error(101)
  youtube.error(100)
  expect(errors).toEqual(['not-embeddable', 'not-embeddable', null])
})

it('has nothing to say until the video plays, then reads paused and ended from the player\'s state', async () => {
  const { youtube, engine } = setup()
  await engine.load(YT('aqz-KE-bpKQ'))
  youtube.ready()
  expect(engine.sample()).toBeNull()
  youtube.state.time = 12
  youtube.change(1)
  expect(engine.sample()).toEqual({ time: 12, paused: false, ended: false, stopped: false })
  youtube.change(2)
  expect(engine.sample()).toMatchObject({ paused: true })
  youtube.change(0)
  expect(engine.sample()).toMatchObject({ ended: true })
})

it('starts each video afresh: the last one\'s playing does not count', async () => {
  const { youtube, engine } = setup()
  await engine.load(YT('aqz-KE-bpKQ'))
  youtube.ready()
  youtube.change(1)
  await engine.load(YT('M7lc1UVf-VE'))
  expect(engine.sample()).toBeNull()
})

it('takes the frame out of the keyboard\'s way', async () => {
  const { host, engine } = setup()
  await engine.load(YT('aqz-KE-bpKQ'))
  const frame = host.querySelector('iframe') as HTMLIFrameElement
  expect(frame.tabIndex).toBe(-1)
  expect(frame.getAttribute('allow') ?? '').not.toContain('fullscreen')
})

it('reports its length and the picture\'s height from the quality', async () => {
  const { youtube, engine } = setup()
  await engine.load(YT('aqz-KE-bpKQ'))
  youtube.ready()
  youtube.state.duration = 596
  youtube.state.quality = 'hd1080'
  expect(engine.report()).toMatchObject({ engine: 'youtube', duration: 596, height: 1080 })
})

it('plays, pauses and seeks when told', async () => {
  const { youtube, engine } = setup()
  await engine.load(YT('aqz-KE-bpKQ'))
  youtube.ready()
  engine.control('pause')
  engine.control('play')
  engine.control('seek', 90)
  expect(youtube.last().pauseVideo).toHaveBeenCalled()
  expect(youtube.last().playVideo).toHaveBeenCalled()
  expect(youtube.last().seekTo).toHaveBeenCalledWith(90, true)
})

it('refuses what is not YouTube', async () => {
  const { engine } = setup()
  await expect(engine.load({ kind: 'twitch', login: 'vio', name: 'vio', logo: null })).rejects.toThrow()
})

it('is gone after stop, and builds a new player for the next load', async () => {
  const { host, youtube, engine } = setup()
  await engine.load(YT('aqz-KE-bpKQ'))
  youtube.ready()
  engine.stop()
  expect(youtube.players[0].destroy).toHaveBeenCalled()
  expect(host.childElementCount).toBe(0)
  expect(engine.sample()).toBeNull()
  await engine.load(YT('aqz-KE-bpKQ'))
  expect(youtube.players).toHaveLength(2)
})
