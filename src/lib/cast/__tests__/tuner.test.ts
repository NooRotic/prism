import type { CastChannel, CastStream, FailReason } from '../messages'
import { createTuner, EMBED_BUFFERING_AFTER_MS, EMBED_FAIL_AFTER_MS, FAIL_AFTER_MS, type CastEngine, type EngineSample, type PlayEngine } from '../tuner'

const stream = (id: string): CastStream => ({ id, name: id.toUpperCase(), url: `https://h.test/${id}.m3u8`, kind: 'hls', live: true, logo: null })

/** A Twitch or YouTube player that loads at once and moves only when told. */
function fakeEmbed() {
  let sample: EngineSample | null = null
  const errors = new Set<(reason: FailReason | null) => void>()
  const load = vi.fn<(channel: CastChannel) => Promise<void>>(async () => {})
  const stop = vi.fn()
  const control = vi.fn()
  const engine: PlayEngine = {
    load,
    stop,
    sample: () => sample,
    report: () => ({ engine: 'embed', step: null }),
    onError: (l) => {
      errors.add(l)
      return () => errors.delete(l)
    },
    control,
  }
  return { engine, load, stop, control, set: (next: EngineSample | null) => (sample = next), fail: (reason: FailReason | null) => errors.forEach((l) => l(reason)) }
}

function setup() {
  let clock = 0
  let sample: EngineSample | null = null
  const errors = new Set<(reason: FailReason | null) => void>()
  const loads: { stream: CastStream; reject: (e: unknown) => void }[] = []
  const engine: CastEngine = {
    load: (s) => new Promise((_, reject) => loads.push({ stream: s as CastStream, reject })),
    stop: vi.fn(),
    sample: () => sample,
    report: () => ({ engine: 'test', step: null }),
    onError: (l) => {
      errors.add(l)
      return () => errors.delete(l)
    },
    onSenderLoad: () => () => {},
    control: vi.fn(),
  }
  const tuner = createTuner({ stream: engine, twitch: fakeEmbed().engine, youtube: fakeEmbed().engine }, () => clock)
  const at = (ms: number, time: number | null, more: Partial<EngineSample> = {}) => {
    clock = ms
    sample = time === null ? null : { time, paused: false, ended: false, stopped: false, ...more }
    tuner.tick(ms)
    return tuner.view().state
  }
  return { tuner, loads, at, error: () => errors.forEach((l) => l(null)) }
}

it('starts with nothing', () => {
  expect(setup().tuner.view()).toEqual({ channel: null, state: 'idle', reason: null })
})

it('tunes, then plays once the picture moves', () => {
  const { tuner, loads, at } = setup()
  tuner.tune(stream('a'))
  expect(loads[0].stream.id).toBe('a')
  expect(tuner.view().state).toBe('tuning')
  expect(at(500, null)).toBe('tuning')
  expect(at(1000, 10)).toBe('tuning')
  expect(at(1250, 10.04)).toBe('tuning')
  expect(at(1500, 10.3)).toBe('playing')
})

it('fails 20 s after tuning with no movement, and recovers if it moves after all', () => {
  const { tuner, at } = setup()
  tuner.tune(stream('a'))
  expect(at(19_999, 5)).toBe('tuning')
  expect(at(20_000, 5)).toBe('failed')
  expect(at(21_000, 6)).toBe('playing')
})

it('says buffering after 1 s without movement and fails after 20 s', () => {
  const { tuner, at } = setup()
  tuner.tune(stream('a'))
  at(0, 1)
  expect(at(1000, 2)).toBe('playing')
  expect(at(1999, 2)).toBe('playing')
  expect(at(2000, 2)).toBe('buffering')
  expect(at(20_999, 2)).toBe('buffering')
  expect(at(21_000, 2)).toBe('failed')
})

it('does not count a pause against the stream', () => {
  const { tuner, at } = setup()
  tuner.tune(stream('a'))
  at(0, 1)
  at(1000, 2)
  expect(at(2000, 2, { paused: true })).toBe('paused')
  expect(at(60_000, 2, { paused: true })).toBe('paused')
  expect(at(60_500, 2)).toBe('playing')
  expect(at(61_500, 2)).toBe('buffering')
  expect(at(79_999, 2)).toBe('buffering')
  expect(at(80_000, 2)).toBe('failed')
})

it('does not take a jump for playing: a window that slides under a stalled stream, or the move to the live edge', () => {
  const { tuner, at } = setup()
  tuner.tune(stream('a'))
  at(0, 0)
  expect(at(250, 40)).toBe('tuning') // to the live edge, with no picture yet
  expect(at(500, 40.25)).toBe('playing')
  let time = 40.25
  let state = ''
  for (let t = 750; t <= 25_000; t += 250) {
    if (t % 10_000 === 0) time += 10 // the window slides and the player follows it
    state = at(t, time)
  }
  expect(state).toBe('failed')
})

it('does not take going backwards for playing', () => {
  const { tuner, at } = setup()
  tuner.tune(stream('a'))
  at(0, 30)
  expect(at(250, 10)).toBe('tuning')
  expect(at(500, 10.25)).toBe('playing')
})

it('starts counting afresh after a moment with nothing to see', () => {
  const { tuner, at } = setup()
  tuner.tune(stream('a'))
  at(0, 1)
  at(250, 1.25)
  at(500, null)
  expect(at(10_000, 9)).not.toBe('playing')
})

it('keeps up when the device is busy and looks less often', () => {
  const { tuner, at } = setup()
  tuner.tune(stream('a'))
  at(0, 1)
  at(250, 1.25)
  expect(at(4250, 5.25)).toBe('playing')
})

it('a pause before the first picture moved counts as started, not as tuning', () => {
  const { tuner, at } = setup()
  tuner.tune(stream('a'))
  at(0, 1, { paused: true })
  expect(at(500, 1)).toBe('playing')
  expect(at(1500, 1)).toBe('buffering')
})

it('says when a recording has ended, and when playing was stopped', () => {
  const { tuner, at } = setup()
  tuner.tune(stream('a'))
  at(0, 1)
  at(1000, 2)
  expect(at(2000, 2, { ended: true })).toBe('ended')
  expect(at(90_000, 2, { ended: true })).toBe('ended')
  tuner.tune(stream('b'))
  expect(at(91_000, 0, { stopped: true })).toBe('idle')
  expect(tuner.view().channel).toBeNull()
})

it('a stop while it is loading is a stop, whatever becomes of the load', async () => {
  const { tuner, loads, at } = setup()
  tuner.tune(stream('a'))
  expect(at(500, 0, { stopped: true })).toBe('idle')
  loads[0].reject('load_cancelled')
  await Promise.resolve()
  await Promise.resolve()
  expect(tuner.view()).toEqual({ channel: null, state: 'idle', reason: null })
})

it('fails at once on an error or a refused load', async () => {
  const one = setup()
  one.tuner.tune(stream('a'))
  one.error()
  expect(one.tuner.view().state).toBe('failed')

  const two = setup()
  two.tuner.tune(stream('a'))
  two.loads[0].reject(new Error('no'))
  await Promise.resolve()
  await Promise.resolve()
  expect(two.tuner.view().state).toBe('failed')
})

it('ignores the old channel’s late failure', async () => {
  const { tuner, loads } = setup()
  tuner.tune(stream('a'))
  tuner.tune(stream('b'))
  loads[0].reject(new Error('late'))
  await Promise.resolve()
  await Promise.resolve()
  expect(tuner.view()).toEqual({ channel: stream('b'), state: 'tuning', reason: null })
})

it('starts each tune afresh: the last one’s movement does not count', () => {
  const { tuner, at } = setup()
  tuner.tune(stream('a'))
  at(0, 1)
  expect(at(1000, 2)).toBe('playing')
  tuner.tune(stream('b'))
  expect(at(1250, 500)).toBe('tuning')
})

it('takes over a load the sender made without loading it again', () => {
  const { tuner, loads, at } = setup()
  tuner.adopt(stream('a'))
  expect(loads).toHaveLength(0)
  expect(tuner.view().state).toBe('tuning')
  at(0, 1)
  expect(at(1000, 2)).toBe('playing')
})

it('tells listeners once per change', () => {
  const { tuner, at } = setup()
  const seen: string[] = []
  const off = tuner.subscribe(() => seen.push(tuner.view().state))
  tuner.tune(stream('a'))
  at(0, 1)
  at(1000, 2)
  at(1250, 3)
  off()
  at(5000, 3)
  expect(seen).toEqual(['tuning', 'playing'])
})

describe('one tuner over three players', () => {
  const TWITCH = (login: string): CastChannel => ({ kind: 'twitch', login, name: login, logo: null })
  const YT = (videoId: string): CastChannel => ({ kind: 'youtube', videoId, name: videoId, live: false, logo: null, at: 0 })

  function three() {
    let clock = 0
    let streamSample: EngineSample | null = null
    const stream: CastEngine = {
      load: vi.fn(async () => {}),
      stop: vi.fn(),
      sample: () => streamSample,
      report: () => ({ engine: 'shaka', step: null }),
      onError: () => () => {},
      onSenderLoad: () => () => {},
      control: vi.fn(),
    }
    const twitch = fakeEmbed()
    const youtube = fakeEmbed()
    const tuner = createTuner({ stream, twitch: twitch.engine, youtube: youtube.engine }, () => clock)
    const tick = (ms: number) => {
      clock = ms
      tuner.tick(ms)
      return tuner.view()
    }
    return { tuner, stream, twitch, youtube, tick, streamSays: (s: EngineSample | null) => (streamSample = s) }
  }

  it('stops the old player and starts the new one when the kind changes', async () => {
    const t = three()
    t.tuner.tune(stream('news'))
    t.tuner.tune(TWITCH('vio'))
    expect(t.stream.stop).toHaveBeenCalledTimes(1)
    expect(t.twitch.load).toHaveBeenCalledWith(TWITCH('vio'))
  })

  it('keeps one player when the kind stays the same', () => {
    const t = three()
    t.tuner.tune(TWITCH('audrareins'))
    t.tuner.tune(TWITCH('denims'))
    expect(t.twitch.stop).not.toHaveBeenCalled()
    expect(t.twitch.load).toHaveBeenCalledTimes(2)
  })

  it('starts a channel on a new player when asked: the old one is stopped first, once', () => {
    const t = three()
    t.tuner.tune(TWITCH('audrareins'))
    t.tuner.tune(TWITCH('denims'), { fresh: true })
    expect(t.twitch.stop).toHaveBeenCalledTimes(1)
    expect(t.twitch.stop.mock.invocationCallOrder[0]).toBeLessThan(t.twitch.load.mock.invocationCallOrder[1])
    expect(t.twitch.load).toHaveBeenLastCalledWith(TWITCH('denims'))
    expect(t.tuner.view()).toEqual({ channel: TWITCH('denims'), state: 'tuning', reason: null })
  })

  it('builds a new player after an embed that stopped moving with no word from its player, and keeps one that said why', () => {
    const t = three()
    t.tuner.tune(TWITCH('audrareins'))
    expect(t.tick(EMBED_FAIL_AFTER_MS + 250)).toMatchObject({ state: 'failed', reason: null })
    t.tuner.tune(TWITCH('denims'))
    expect(t.twitch.stop).toHaveBeenCalledTimes(1)
    expect(t.twitch.stop.mock.invocationCallOrder[0]).toBeLessThan(t.twitch.load.mock.invocationCallOrder[1])
    // Offline is the player speaking: it is alive, so the next pick goes to it.
    t.twitch.fail('offline')
    t.tuner.tune(TWITCH('vio'))
    expect(t.twitch.stop).toHaveBeenCalledTimes(1)
    // A stream that stalls is Cast's own player, never rebuilt this way.
    t.tuner.tune(stream('news'))
    expect(t.tick(2 * EMBED_FAIL_AFTER_MS)).toMatchObject({ state: 'failed', reason: null })
    const stops = vi.mocked(t.stream.stop).mock.calls.length
    t.tuner.tune(stream('weather'))
    expect(t.stream.stop).toHaveBeenCalledTimes(stops)
  })

  it('never shows the start screen for a stop it made itself (Cast says STOPPED on a hand-over)', () => {
    const t = three()
    t.tuner.tune(stream('news'))
    t.tuner.tune(TWITCH('vio'))
    t.streamSays({ time: 0, paused: false, ended: false, stopped: true })
    expect(t.tick(250).channel).toEqual(TWITCH('vio'))
  })

  it('keeps the reason a player gives, and clears it on the next tune', () => {
    const t = three()
    t.tuner.tune(TWITCH('hasanabi'))
    t.twitch.fail('offline')
    expect(t.tuner.view()).toMatchObject({ state: 'failed', reason: 'offline' })
    t.tuner.tune(TWITCH('vio'))
    expect(t.tuner.view()).toMatchObject({ state: 'tuning', reason: null })
  })

  it('ignores an error from a player that is no longer the one playing', () => {
    const t = three()
    t.tuner.tune(TWITCH('vio'))
    t.tuner.tune(stream('news'))
    t.twitch.fail('offline')
    expect(t.tuner.view().state).toBe('tuning')
  })

  it('gives Twitch and YouTube 60 s to start, and streams 20 s', () => {
    expect([FAIL_AFTER_MS, EMBED_FAIL_AFTER_MS]).toEqual([20_000, 60_000])
    const s = three()
    s.tuner.tune(stream('news'))
    expect(s.tick(20_000).state).toBe('failed')
    const t = three()
    t.tuner.tune(TWITCH('vio'))
    expect(t.tick(59_000).state).toBe('tuning')
    expect(t.tick(60_000).state).toBe('failed')
  })

  it('sends play, pause and seek to the player that plays', () => {
    const t = three()
    t.tuner.tune(YT('aqz-KE-bpKQ'))
    t.tuner.control('seek', 90)
    t.tuner.control('pause')
    expect(t.youtube.control).toHaveBeenCalledWith('seek', 90)
    expect(t.youtube.control).toHaveBeenCalledWith('pause', undefined)
    expect(t.twitch.control).not.toHaveBeenCalled()
  })

  it('never calls a playing Twitch picture buffering: its clock moves in steps of about 1 s', () => {
    // Measured 2026-12-03 on a live channel, read every 250 ms: getCurrentTime() stood still for 1000 to 1259 ms between
    // steps of about 1 s, 27 times in 55 s. Each one put the banner up for a tick (the picture squeezed and grew back).
    const t = three()
    t.tuner.tune(TWITCH('chess'))
    let time = 100
    const seen = new Set<string>()
    for (let ms = 250; ms <= 30_000; ms += 250) {
      if (ms % 1250 === 0) time += 1
      t.twitch.set({ time, paused: false, ended: false, stopped: false })
      const { state } = t.tick(ms)
      if (state !== 'tuning' || seen.size > 0) seen.add(state)
    }
    expect([...seen]).toEqual(['playing'])
  })

  it('still says buffering when an embed\'s clock really stops, after 3 s instead of 1', () => {
    expect(EMBED_BUFFERING_AFTER_MS).toBe(3_000)
    const t = three()
    t.tuner.tune(YT('aqz-KE-bpKQ'))
    t.youtube.set({ time: 10, paused: false, ended: false, stopped: false })
    t.tick(250)
    t.youtube.set({ time: 10.25, paused: false, ended: false, stopped: false })
    expect(t.tick(500).state).toBe('playing')
    expect(t.tick(3_499).state).toBe('playing')
    expect(t.tick(3_500).state).toBe('buffering')
  })

  it('plays once the embed\'s clock moves', () => {
    const t = three()
    t.tuner.tune(TWITCH('vio'))
    t.twitch.set({ time: 10, paused: false, ended: false, stopped: false })
    t.tick(250)
    t.twitch.set({ time: 10.3, paused: false, ended: false, stopped: false })
    expect(t.tick(500).state).toBe('playing')
  })
})
