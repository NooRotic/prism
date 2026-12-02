import type { CastChannel, FailReason } from '../../lib/cast/messages'
import { BLOCKED_AFTER_MS, createTwitchEngine, LATE_ANSWER_MS, VOD_ID_PREFIX } from '../twitchEngine'

const TWITCH = (login: string): CastChannel => ({ kind: 'twitch', login, name: login, logo: null })
const VOD = (videoId: string, at = 0): CastChannel => ({ kind: 'twitch-vod', videoId, name: videoId, login: 'vio', at })

/** Twitch's Embed SDK as the lab saw it: events on the embed, a player with no addEventListener. */
function fakeTwitch() {
  const listeners = new Map<string, Set<() => void>>()
  const state = { time: 0, paused: false, channel: '', video: '', duration: 0, stats: { videoResolution: '1920x1080', fps: 60, hlsLatencyBroadcaster: 8.5, skippedFrames: 3 } as Record<string, unknown> }
  const player = {
    setChannel: vi.fn((login: string) => (state.channel = login)),
    setVideo: vi.fn((id: string) => (state.video = id.replace(/^v/, ''))),
    play: vi.fn(),
    pause: vi.fn(),
    seek: vi.fn((t: number) => (state.time = t)),
    setMuted: vi.fn(),
    getCurrentTime: () => state.time,
    getDuration: () => state.duration,
    isPaused: () => state.paused,
    getVideo: () => state.video,
    getChannel: () => state.channel,
    getPlaybackStats: () => state.stats,
  }
  const embeds: { options: Record<string, unknown> }[] = []
  class Embed {
    static VIDEO_READY = 'video.ready'
    static VIDEO_PLAY = 'video.play'
    options: Record<string, unknown>
    constructor(el: HTMLElement, options: Record<string, unknown>) {
      this.options = options
      embeds.push(this)
      const frame = document.createElement('iframe')
      frame.setAttribute('allow', 'autoplay; fullscreen')
      el.appendChild(frame)
      if (typeof options.channel === 'string') state.channel = options.channel
      if (typeof options.video === 'string') state.video = options.video.replace(/^v/, '')
    }
    addEventListener(name: string, fn: () => void) {
      const set = listeners.get(name) ?? new Set()
      set.add(fn)
      listeners.set(name, set)
    }
    getPlayer() {
      return player
    }
  }
  vi.stubGlobal('Twitch', { Embed })
  const fire = (name: string) => listeners.get(name)?.forEach((fn) => fn())
  return { player, embeds, state, fire, ready: () => fire('video.ready') }
}

/** IntersectionObserver v2, driven by the test: what Twitch itself asks about its frame. */
function fakeObserver() {
  const callbacks: ((entries: { isVisible: boolean }[]) => void)[] = []
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(cb: (entries: { isVisible: boolean }[]) => void) {
        callbacks.push(cb)
      }
      observe() {}
      disconnect() {}
    },
  )
  return { visible: (isVisible: boolean) => callbacks.forEach((cb) => cb([{ isVisible }])) }
}

function setup() {
  const host = document.createElement('div')
  const twitch = fakeTwitch()
  const observer = fakeObserver()
  const loadScript = vi.fn(async () => {})
  const engine = createTwitchEngine(() => host, 'prism-cast.nooroticx.tv', loadScript)
  const errors: (FailReason | null)[] = []
  engine.onError((reason) => errors.push(reason))
  return { host, twitch, observer, loadScript, engine, errors }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('builds one player with the TV page as parent, autoplay and sound on', async () => {
  const { twitch, engine, loadScript } = setup()
  await engine.load(TWITCH('vio'))
  expect(loadScript).toHaveBeenCalledWith('https://embed.twitch.tv/embed/v1.js')
  expect(twitch.embeds).toHaveLength(1)
  expect(twitch.embeds[0].options).toMatchObject({ channel: 'vio', parent: ['prism-cast.nooroticx.tv'], layout: 'video', autoplay: true, muted: false })
})

it('changes channel on the same player with setChannel', async () => {
  const { twitch, engine } = setup()
  await engine.load(TWITCH('audrareins'))
  twitch.ready()
  await engine.load(TWITCH('denims'))
  expect(twitch.embeds).toHaveLength(1)
  expect(twitch.player.setChannel).toHaveBeenCalledWith('denims')
})

it('applies a change that came before the player was ready, once it is', async () => {
  const { twitch, engine } = setup()
  await engine.load(TWITCH('audrareins'))
  await engine.load(TWITCH('denims'))
  expect(twitch.player.setChannel).not.toHaveBeenCalled()
  twitch.ready()
  expect(twitch.player.setChannel).toHaveBeenCalledWith('denims')
})

it('plays a VOD on the same player with setVideo and its position', async () => {
  const { twitch, engine } = setup()
  await engine.load(TWITCH('vio'))
  twitch.ready()
  await engine.load(VOD('2231234567', 125))
  expect(twitch.player.setVideo).toHaveBeenCalledWith(`${VOD_ID_PREFIX}2231234567`, 125)
})

it('seeks a VOD to its position once it plays, when Twitch started it elsewhere', async () => {
  const { twitch, engine } = setup()
  await engine.load(VOD('2231234567', 125))
  twitch.ready()
  twitch.state.time = 2
  twitch.fire('playing')
  expect(twitch.player.seek).toHaveBeenCalledWith(125)
  twitch.fire('playing')
  expect(twitch.player.seek).toHaveBeenCalledTimes(1)
})

it('does not count a start from the channel before (a late start after setChannel)', async () => {
  const { twitch, engine } = setup()
  await engine.load(TWITCH('audrareins'))
  twitch.ready()
  twitch.fire('online')
  twitch.fire('playing')
  expect(engine.sample()).not.toBeNull()
  await engine.load(TWITCH('denims'))
  twitch.fire('playing')
  expect(engine.sample()).toBeNull()
  twitch.fire('online')
  twitch.fire('playing')
  expect(engine.sample()).not.toBeNull()
})

it('reads the picture\'s clock and pause from the player', async () => {
  const { twitch, engine } = setup()
  await engine.load(TWITCH('vio'))
  twitch.ready()
  twitch.fire('online')
  twitch.fire('playing')
  twitch.state.time = 42
  twitch.state.paused = true
  expect(engine.sample()).toEqual({ time: 42, paused: true, ended: false, stopped: false })
})

it('says offline for this channel only', async () => {
  const { twitch, engine, errors } = setup()
  await engine.load(TWITCH('hasanabi'))
  twitch.fire('offline')
  expect(errors).toEqual(['offline'])
})

it('never mutes the player by itself', async () => {
  vi.useFakeTimers()
  const { twitch, engine } = setup()
  await engine.load(TWITCH('vio'))
  twitch.ready()
  vi.advanceTimersByTime(30_000)
  expect(twitch.player.setMuted).not.toHaveBeenCalledWith(true)
})

it('takes the frame out of the keyboard\'s way', async () => {
  const { host, engine } = setup()
  await engine.load(TWITCH('vio'))
  const frame = host.querySelector('iframe') as HTMLIFrameElement
  expect(frame.tabIndex).toBe(-1)
  expect(frame.getAttribute('allow') ?? '').not.toContain('fullscreen')
})

it('says blocked after 8 s online with the frame covered', async () => {
  vi.useFakeTimers()
  const { twitch, observer, engine, errors } = setup()
  await engine.load(TWITCH('vio'))
  twitch.fire('online')
  observer.visible(false)
  vi.advanceTimersByTime(BLOCKED_AFTER_MS - 1)
  expect(errors).toEqual([])
  vi.advanceTimersByTime(1)
  expect(errors).toEqual(['blocked'])
})

it('is not blocked when the frame comes uncovered in time', async () => {
  vi.useFakeTimers()
  const { twitch, observer, engine, errors } = setup()
  await engine.load(TWITCH('vio'))
  twitch.fire('online')
  observer.visible(false)
  vi.advanceTimersByTime(3000)
  observer.visible(true)
  vi.advanceTimersByTime(10_000)
  expect(errors).toEqual([])
})

it('reports quality and latency, and leaves out Twitch\'s nonsense right after a change', async () => {
  const { twitch, engine } = setup()
  await engine.load(TWITCH('vio'))
  twitch.ready()
  expect(engine.report()).toMatchObject({ engine: 'twitch', width: 1920, height: 1080, fps: 60, behindLive: 8.5, dropped: 3 })
  twitch.state.stats = { videoResolution: '0x0', fps: -334, hlsLatencyBroadcaster: 0, skippedFrames: 0 }
  const report = engine.report()
  expect(report.fps).toBeUndefined()
  expect(report.height).toBeUndefined()
})

it('plays, pauses and seeks when told', async () => {
  const { twitch, engine } = setup()
  await engine.load(VOD('2231234567'))
  twitch.ready()
  engine.control('pause')
  engine.control('play')
  engine.control('seek', 90)
  expect(twitch.player.pause).toHaveBeenCalled()
  expect(twitch.player.play).toHaveBeenCalled()
  expect(twitch.player.seek).toHaveBeenCalledWith(90)
})

it('refuses what is not Twitch', async () => {
  const { engine } = setup()
  await expect(engine.load({ kind: 'youtube', videoId: 'aqz-KE-bpKQ', name: 'b', live: false, logo: null, at: 0 })).rejects.toThrow()
})

it('is gone after stop, and builds a new player for the next load', async () => {
  const { host, twitch, engine } = setup()
  await engine.load(TWITCH('vio'))
  engine.stop()
  expect(host.childElementCount).toBe(0)
  expect(engine.sample()).toBeNull()
  await engine.load(TWITCH('vio'))
  expect(twitch.embeds).toHaveLength(2)
})

describe('answers from a switch before (flipping faster than Twitch answers)', () => {
  async function flipped(...logins: string[]) {
    const all = setup()
    await all.engine.load(TWITCH('audrareins'))
    all.twitch.ready()
    all.twitch.fire('online')
    all.twitch.fire('playing')
    for (const login of logins) await all.engine.load(TWITCH(login))
    return all
  }

  it('does not credit a late online and start from the channel before to the next one', async () => {
    vi.useFakeTimers()
    const { twitch, engine } = await flipped('denims', 'vio')
    twitch.fire('online') // denims' answer, after vio was asked for
    twitch.fire('playing')
    expect(engine.sample()).toBeNull()
    twitch.fire('online') // vio's own
    twitch.fire('playing')
    expect(engine.sample()).not.toBeNull()
  })

  it('does not fail the next channel on a late offline from the one before', async () => {
    vi.useFakeTimers()
    const { twitch, engine, errors } = await flipped('gone_follow', 'vio')
    twitch.fire('offline') // the dead follow's answer
    expect(errors).toEqual([])
    twitch.fire('online')
    twitch.fire('playing')
    expect(engine.sample()).not.toBeNull()
    vi.advanceTimersByTime(LATE_ANSWER_MS * 2)
    expect(errors).toEqual([])
  })

  it('still fails a channel that is offline itself', async () => {
    vi.useFakeTimers()
    const { twitch, errors } = await flipped('denims', 'gone_follow')
    twitch.fire('online') // denims'
    twitch.fire('offline') // gone_follow's own
    expect(errors).toEqual(['offline'])
  })

  it("takes an answer after a while when the switch before never answered, and counts a picture that already plays", async () => {
    vi.useFakeTimers()
    const { twitch, engine } = await flipped('denims', 'vio')
    twitch.fire('online') // vio's: Twitch dropped denims' answer
    twitch.fire('playing')
    expect(engine.sample()).toBeNull()
    twitch.state.paused = false
    vi.advanceTimersByTime(LATE_ANSWER_MS)
    expect(engine.sample()).not.toBeNull()
  })

  it('forgets what it waited for when a recording comes on', async () => {
    vi.useFakeTimers()
    const { twitch, engine } = await flipped('denims')
    await engine.load(VOD('2231234567'))
    await engine.load(TWITCH('vio'))
    twitch.fire('online')
    twitch.fire('playing')
    expect(engine.sample()).not.toBeNull()
  })
})

describe("Twitch's own name for a recording", () => {
  it('counts a VOD as started whether Twitch names it with its v or without', async () => {
    const { twitch, engine } = setup()
    await engine.load(VOD('2231234567'))
    twitch.ready()
    twitch.state.video = 'v2231234567'
    twitch.fire('playing')
    expect(engine.sample()).not.toBeNull()
  })

  it('does not hold a VOD back while Twitch names no video yet', async () => {
    const { twitch, engine } = setup()
    await engine.load(VOD('2231234567'))
    twitch.ready()
    twitch.state.video = ''
    twitch.fire('playing')
    expect(engine.sample()).not.toBeNull()
  })

  it('still ignores a start from another recording', async () => {
    const { twitch, engine } = setup()
    await engine.load(VOD('2231234567'))
    twitch.ready()
    twitch.state.video = 'v1111111111'
    twitch.fire('playing')
    expect(engine.sample()).toBeNull()
  })
})
