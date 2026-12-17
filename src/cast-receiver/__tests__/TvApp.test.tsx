import { Resvg } from '@resvg/resvg-js'
import { act, render, screen, within } from '@testing-library/react'
import jsQR from 'jsqr'
import { shareUrl } from '../../lib/cast/qrCode'
import type { CastChannel, CastLoadData, CastStream, FailReason, NowMessage, ToTv } from '../../lib/cast/messages'
import { EMBED_FAIL_AFTER_MS, type CastEngine, type EngineReport, type EngineSample, type PlayEngine } from '../../lib/cast/tuner'
import { loadStreamSnapshot, refreshStreamSnapshot, type StreamEntry, type StreamSnapshot } from '../../lib/streamsApi'
import { fetchTvSettings } from '../../lib/tvSettingsApi'
import TvApp, { FOLLOW_AFTER_MS, HOP_REBUILD_MS, type TvAppProps } from '../TvApp'
import { createRaidWatch, EVENTSUB_URL, type Raid, type RaidStatus, type RaidWatch, type SocketLike } from '../raids'
import { createTwitchSignIn, type FetchFn, type SignInView, type TwitchSignIn } from '../twitchSignIn'

vi.mock('../../lib/streamsApi', async (original) => ({ ...(await original<object>()), loadStreamSnapshot: vi.fn(), refreshStreamSnapshot: vi.fn() }))
vi.mock('../../lib/tvSettingsApi', () => ({ fetchTvSettings: vi.fn() }))

const entry = (id: string, name: string, groups: number[] = [0]): StreamEntry => ({ id, name, groups, country: 'us', logo: null, kind: 'hls', pinned: false, state: 'working', url: `https://secret-host.test/${id}.m3u8?token=hunter2` })
const NEWS = entry('news', 'News One')
const SPORTS = entry('sports', 'Sports Live', [1])
const FILMS = entry('films', 'Retro Films', [1])
const LIST: StreamSnapshot = { generated: '', defaultId: null, groups: ['News', 'Fun'], streams: [NEWS, SPORTS, FILMS] }
const SENT: CastStream = { id: 'news', name: 'News One', url: NEWS.url, kind: 'hls', live: true, logo: null }
const DATA: CastLoadData = { v: 1, id: 'news', kind: 'hls', live: true, favorites: ['news', 'films'], group: null }

let sample: EngineSample | null
let report: EngineReport
let reportCalls: number
let loads: CastStream[]
let senderLoad: (stream: CastStream, data: CastLoadData | null) => void
let sendMessage: (message: ToTv, senderId: string) => void
let engineError: (reason: FailReason | null) => void
let sent: NowMessage[]
const leave = vi.fn()

const engine: CastEngine = {
  load: (stream) => {
    loads.push(stream as CastStream)
    return Promise.resolve()
  },
  stop: () => {},
  control: () => {},
  sample: () => sample,
  report: () => {
    reportCalls += 1
    return report
  },
  onError: (l) => {
    engineError = l
    return () => {}
  },
  onSenderLoad: (l) => {
    senderLoad = l
    return () => {}
  },
}

const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms))

/** A Twitch or YouTube player the test drives: what it plays, its clock and its length are set by hand. */
function embedFake(name: string) {
  const errors = new Set<(reason: FailReason | null) => void>()
  const fake = {
    sample: null as EngineSample | null,
    report: { engine: name, step: null } as EngineReport,
    fail: (reason: FailReason | null) => act(() => errors.forEach((l) => l(reason))),
    engine: undefined as unknown as PlayEngine & { load: ReturnType<typeof vi.fn>; control: ReturnType<typeof vi.fn> },
  }
  fake.engine = {
    load: vi.fn<(channel: CastChannel) => Promise<void>>(async () => {}),
    stop: vi.fn(),
    sample: () => fake.sample,
    report: () => fake.report,
    onError: (l) => {
      errors.add(l)
      return () => errors.delete(l)
    },
    control: vi.fn(),
  } as typeof fake.engine
  return fake
}
let twitch: ReturnType<typeof embedFake>
let youtube: ReturnType<typeof embedFake>
const send = (message: ToTv, from = 'computer') => act(() => sendMessage(message, from))

/** The TV's Twitch sign-in, standing in: what it shows is set by hand. */
function fakeSignIn(start: Partial<SignInView> = {}) {
  let view: SignInView = { given: false, signedIn: false, user: null, own: null, failing: false, ids: new Map(), warnings: new Map(), ...start }
  const listeners = new Set<() => void>()
  const signIn = {
    give: vi.fn(),
    forget: vi.fn<TwitchSignIn['forget']>(),
    wentOffline: vi.fn(),
    lookUp: vi.fn(),
    helix: vi.fn(async () => ({ status: 0, body: null })),
    view: () => view,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    dispose: vi.fn(),
  } satisfies TwitchSignIn
  const set = (change: Partial<SignInView>) =>
    act(() => {
      view = { ...view, ...change }
      listeners.forEach((listener) => listener())
    })
  return { signIn, set }
}

/** A key with its own time, as the device stamps it. */
function key(name: string, type: 'keydown' | 'keyup' = 'keydown') {
  const event = new KeyboardEvent(type, { key: name, bubbles: true, cancelable: true })
  Object.defineProperty(event, 'timeStamp', { value: performance.now() })
  act(() => {
    document.body.dispatchEvent(event)
  })
  return event
}
/** A press of its own: far enough from the last. */
function press(name: string) {
  wait(700)
  return key(name)
}

/** The picture moves for this long. */
function plays(ms: number) {
  for (let t = 0; t < ms; t += 250) {
    sample = { time: (sample?.time ?? 0) + 0.25, paused: false, ended: false, stopped: false }
    wait(250)
  }
}

async function open(list: StreamSnapshot | null = LIST, more: Partial<TvAppProps> = {}) {
  vi.mocked(loadStreamSnapshot).mockResolvedValue(list ? { kind: 'ready', snapshot: list } : { kind: 'unavailable' })
  vi.mocked(refreshStreamSnapshot).mockResolvedValue({ kind: 'unavailable' })
  twitch = embedFake('twitch')
  youtube = embedFake('youtube')
  const utils = render(
    <TvApp
      engines={{ stream: engine, twitch: twitch.engine, youtube: youtube.engine }}
      sendNow={(m) => sent.push(m)}
      leave={leave}
      onMessage={(l) => {
        sendMessage = l
        return () => {}
      }}
      {...more}
    />,
  )
  await act(async () => {})
  return utils
}

async function playing() {
  const utils = await open()
  act(() => senderLoad(SENT, DATA))
  plays(1000)
  return utils
}

const banner = () => screen.queryByTestId('tv-banner')
const card = () => screen.queryByTestId('tv-card')
const clock = () => screen.queryByTestId('tv-clock')
const now = () => screen.queryByTestId('tv-now')
const SHARE = 'Scan to watch it on your phone, star it or share it'
const guide = () => screen.queryByRole('listbox')
const highlighted = () => within(screen.getByRole('listbox')).getByRole('option', { selected: true })

beforeEach(() => {
  vi.useFakeTimers()
  sample = null
  report = { engine: 'shaka', step: null }
  reportCalls = 0
  vi.mocked(fetchTvSettings).mockReset().mockResolvedValue(null)
  loads = []
  sent = []
  leave.mockReset()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('with nothing to play', () => {
  it('says where to pick', async () => {
    await open()
    expect(screen.getByText('Pick a stream in PRISM')).toBeInTheDocument()
    expect(sent.at(-1)).toMatchObject({ id: null, state: 'idle' })
  })
})

describe('the banner', () => {
  it('names the channel while it tunes, and goes 4 s after the picture starts', async () => {
    await open()
    act(() => senderLoad(SENT, DATA))
    expect(banner()).toHaveTextContent('News One')
    expect(banner()).toHaveTextContent('Tuning…')
    plays(1000)
    expect(banner()).not.toHaveTextContent('Tuning…')
    plays(2500)
    expect(banner()).not.toBeNull()
    plays(1500)
    expect(banner()).toBeNull()
  })

  it('names the group the channel is in', async () => {
    await open()
    act(() => senderLoad({ ...SENT, id: 'sports', name: 'Sports Live' }, { ...DATA, id: 'sports' }))
    expect(banner()).toHaveTextContent('Fun')
  })

  it('says Paused for as long as it is, and Buffering… while it waits', async () => {
    await playing()
    plays(5000)
    sample = { time: 50, paused: true, ended: false, stopped: false }
    wait(250)
    expect(banner()).toHaveTextContent('Paused')
    wait(60_000)
    expect(banner()).toHaveTextContent('Paused')
    sample = { time: 50, paused: false, ended: false, stopped: false }
    wait(1500)
    expect(banner()).toHaveTextContent('Buffering…')
    plays(5000)
    expect(banner()).toBeNull()
  })

  it('stays 4 s after a stall ends, so the picture squeezes once and grows back once', async () => {
    // The owner, 2026-12-03: closing the moment the picture moved again flashed the banner and the squeeze.
    await playing()
    plays(5000)
    expect(banner()).toBeNull()
    wait(1500)
    expect(banner()).toHaveTextContent('Buffering…')
    expect(document.documentElement.dataset.picture).toBe('banner')
    plays(500)
    expect(banner()).not.toHaveTextContent('Buffering…')
    plays(3000)
    expect(banner()).toHaveTextContent('News One')
    expect(document.documentElement.dataset.picture).toBe('banner')
    plays(1000)
    expect(banner()).toBeNull()
    expect(document.documentElement.dataset.picture).toBe('full')
  })
})

describe('flipping with the guide closed', () => {
  it('shows the next favorite at once and tunes it 600 ms later', async () => {
    await playing()
    plays(6000)
    press('ArrowDown')
    expect(banner()).toHaveTextContent('Retro Films')
    expect(loads).toHaveLength(0)
    plays(1000)
    expect(loads.map((s) => s.id)).toEqual(['films'])
    expect(loads[0]).toMatchObject({ name: 'Retro Films', live: true })
  })

  it('moves through the favorites of the latest star on the computer', async () => {
    await playing()
    act(() => sendMessage({ v: 1, type: 'context', favorites: ['news', 'sports'] }, 'computer'))
    press('ArrowDown')
    expect(banner()).toHaveTextContent('Sports Live')
  })

  it('moves through the group the page showed when there are no favorites', async () => {
    await open()
    act(() => senderLoad({ ...SENT, id: 'sports', name: 'Sports Live' }, { ...DATA, id: 'sports', favorites: [], group: 'Fun' }))
    press('ArrowUp')
    expect(banner()).toHaveTextContent('Retro Films')
  })

  it('drops a waiting flip when the computer picks a channel', async () => {
    await playing()
    press('ArrowDown')
    act(() => senderLoad({ ...SENT, id: 'sports', name: 'Sports Live' }, { ...DATA, id: 'sports' }))
    plays(2000)
    expect(loads).toHaveLength(0)
    expect(sent.at(-1)).toMatchObject({ id: 'sports' })
  })
})

describe('the guide', () => {
  it('opens on the playing channel with OK, and watches another with OK', async () => {
    await playing()
    press('Enter')
    expect(highlighted()).toHaveTextContent('News One')
    expect(highlighted()).toHaveAttribute('aria-current', 'true')
    expect(screen.getByText('Favorites')).toBeInTheDocument()
    press('ArrowDown')
    expect(highlighted()).toHaveTextContent('Retro Films')
    press('Enter')
    expect(guide()).toBeNull()
    expect(loads.map((s) => s.id)).toEqual(['films'])
  })

  it('changes group with Left and Right, and closes with Back', async () => {
    await playing()
    press('Enter')
    press('ArrowRight')
    expect(screen.getByText('All')).toBeInTheDocument()
    expect(within(screen.getByRole('listbox')).getAllByRole('option')).toHaveLength(3)
    press('BrowserBack')
    expect(guide()).toBeNull()
    expect(leave).not.toHaveBeenCalled()
  })

  it('shows what is on beside it, in place of the big banner', async () => {
    await playing()
    expect(banner()).not.toBeNull()
    press('Enter')
    expect(banner()).toBeNull()
    expect(now()).toHaveTextContent('News One')
    expect(guide()).not.toBeNull()
  })

  it('names the platform above the group', async () => {
    await playing()
    press('Enter')
    expect(screen.getByText('HLS / DASH')).toBeInTheDocument()
  })

  it('closes after 15 s', async () => {
    await playing()
    press('Enter')
    plays(14_500)
    expect(guide()).not.toBeNull()
    plays(1000)
    expect(guide()).toBeNull()
  })

  it('draws only the rows in view of a long group, with the highlighted one among them', async () => {
    const many = Array.from({ length: 2000 }, (_, i) => entry(`s${i}`, `Channel ${i}`))
    await open({ ...LIST, streams: many })
    act(() => senderLoad({ ...SENT, id: 's1500', name: 'Channel 1500' }, { ...DATA, id: 's1500', favorites: [] }))
    press('Enter')
    expect(within(screen.getByRole('listbox')).getAllByRole('option').length).toBeLessThan(40)
    expect(highlighted()).toHaveTextContent('Channel 1500')
    press('ArrowDown')
    expect(highlighted()).toHaveTextContent('Channel 1501')
  })

  it('keeps saying there is no list while a key is held', async () => {
    await open(null)
    act(() => senderLoad(SENT, DATA))
    plays(1000)
    press('ArrowDown')
    for (let i = 0; i < 6; i++) {
      wait(i === 0 ? 400 : 50)
      key('ArrowDown')
      expect(screen.getByText('The channel list is not available right now')).toBeInTheDocument()
    }
  })

  it('stays up, on the same channel, when the list changes under it', async () => {
    await playing()
    press('Enter')
    press('ArrowLeft') // the last group: Fun
    press('ArrowDown')
    expect(highlighted()).toHaveTextContent('Retro Films')
    act(() => sendMessage({ v: 1, type: 'context', favorites: [] }, 'computer')) // Favorites goes: one group fewer
    expect(highlighted()).toHaveTextContent('Retro Films')
    press('Enter')
    expect(loads.map((s) => s.id)).toEqual(['films'])
  })

  it('says there is no list, plays on,, and fills on a later try', async () => {
    await open(null)
    act(() => senderLoad(SENT, DATA))
    plays(1000)
    press('Enter')
    expect(guide()).toBeNull()
    expect(screen.getByText('The channel list is not available right now')).toBeInTheDocument()
    await act(async () => {})
    plays(500)
    expect(sent.at(-1)).toMatchObject({ id: 'news', state: 'playing' })
    vi.mocked(refreshStreamSnapshot).mockResolvedValue({ kind: 'ready', snapshot: LIST })
    press('Enter')
    await act(async () => {})
    press('Enter')
    expect(highlighted()).toHaveTextContent('News One')
  })
})

describe('when it does not play', () => {
  const FAILED = 'News One is not available right now. Press Up or Down for another channel.'

  it('says so 20 s after tuning, and it stays', async () => {
    await open()
    act(() => senderLoad(SENT, DATA))
    wait(19_500)
    expect(screen.queryByText(FAILED)).toBeNull()
    wait(750)
    expect(screen.getByText(FAILED)).toBeInTheDocument()
    wait(60_000)
    expect(screen.getByText(FAILED)).toBeInTheDocument()
    expect(sent.at(-1)).toMatchObject({ id: 'news', state: 'failed' })
  })

  /** A channel whose picture never started: it keeps the message, so Up and Down keep flipping. */
  async function neverPlayed() {
    await open()
    act(() => senderLoad(SENT, DATA))
    wait(250)
    act(() => engineError(null))
  }

  it('says so at once on an error before the picture started, and tunes it again on OK, OK', async () => {
    await neverPlayed()
    expect(screen.getByText(FAILED)).toBeInTheDocument()
    expect(guide()).toBeNull()
    press('Enter')
    press('Enter')
    expect(loads.map((s) => s.id)).toEqual(['news'])
    expect(screen.queryByText(FAILED)).toBeNull()
    expect(banner()).toHaveTextContent('Tuning…')
  })

  it('steps aside for the names of a flip', async () => {
    await neverPlayed()
    press('ArrowDown')
    expect(screen.queryByText(FAILED)).toBeNull()
    expect(banner()).toHaveTextContent('Retro Films')
  })

  it('opens the guide when a recording has finished, and Back gives the message', async () => {
    await playing()
    sample = { time: 60, paused: false, ended: true, stopped: false }
    wait(250)
    expect(guide()).toBeInTheDocument()
    expect(now()).toHaveTextContent('News One has finished')
    expect(screen.queryByRole('alert')).toBeNull()
    press('BrowserBack')
    expect(guide()).toBeNull()
    expect(screen.getByText('News One has finished. Press Up or Down for another channel.')).toBeInTheDocument()
  })

  it('keeps the guide open for a recording that finishes after 20 s with no key pressed', async () => {
    await playing()
    plays(20_000)
    sample = { time: 60, paused: false, ended: true, stopped: false }
    wait(250)
    expect(guide()).toBeInTheDocument()
    wait(1_000)
    expect(guide()).toBeInTheDocument()
    expect(sent[sent.length - 1]).toMatchObject({ state: 'ended', ui: 'guide' })
  })

  it('goes back to the start screen when playing is stopped', async () => {
    await playing()
    sample = { time: 60, paused: false, ended: false, stopped: true }
    wait(250)
    expect(screen.getByText('Pick a stream in PRISM')).toBeInTheDocument()
  })
})

describe('the share card', () => {
  it('its code opens the channel’s page in PRISM', async () => {
    await playing()
    press('ArrowRight')
    const svg = card()?.querySelector('svg')?.outerHTML ?? ''
    const image = new Resvg(svg, { fitTo: { mode: 'width', value: 400 }, background: '#6a7a8a' }).render()
    expect(jsQR(new Uint8ClampedArray(image.pixels), image.width, image.height, { inversionAttempts: 'attemptBoth' })?.data).toBe(shareUrl('news'))
  })

  it('names the country, and shows the picture the computer sent when there is no list', async () => {
    await playing()
    press('ArrowRight')
    expect(card()?.querySelector('img[src*="us"]')).not.toBeNull()
    press('ArrowLeft')
    await open(null)
    act(() => senderLoad({ ...SENT, id: 'abc123def456', logo: 'https://d.test/pic.png' }, { ...DATA, id: 'abc123def456' }))
    plays(1000)
    press('ArrowRight')
    expect(screen.getAllByTestId('tv-card').at(-1)?.querySelector('img[src="https://d.test/pic.png"]')).not.toBeNull()
  })

  it('says a channel that is not working is not working', async () => {
    await open()
    act(() => senderLoad(SENT, DATA))
    act(() => engineError(null))
    press('ArrowRight')
    expect(card()).toHaveTextContent('Not available right now')
  })

  it('Right shows it with the channel’s code, Left takes it away', async () => {
    await playing()
    press('ArrowRight')
    expect(card()).toHaveTextContent('News One')
    expect(card()).toHaveTextContent(SHARE)
    expect(card()?.querySelector('svg')).not.toBeNull()
    expect(banner()).toBeNull()
    press('ArrowLeft')
    expect(card()).toBeNull()
  })

  it('a stream without an id has no code', async () => {
    await open()
    act(() => senderLoad({ ...SENT, id: null, name: 'p.test' }, { ...DATA, id: null }))
    plays(1000)
    press('ArrowRight')
    expect(card()).toHaveTextContent("Only channels from PRISM's list can be shared from the TV")
    expect(card()?.querySelector('svg')).toBeNull()
  })

  it('a channel the TV has no list for still gets its code', async () => {
    await open(null)
    act(() => senderLoad({ ...SENT, id: 'abc123def456', name: 'Mystery Channel' }, { ...DATA, id: 'abc123def456' }))
    plays(1000)
    press('ArrowRight')
    expect(card()).toHaveTextContent('Mystery Channel')
    expect(card()?.querySelector('svg')).not.toBeNull()
  })

  it('asks which style to draw at the start and each time it opens', async () => {
    await playing()
    expect(fetchTvSettings).toHaveBeenCalledTimes(1)
    press('ArrowRight')
    expect(fetchTvSettings).toHaveBeenCalledTimes(2)
  })

  it('goes away after 30 s', async () => {
    await playing()
    press('ArrowRight')
    plays(29_000)
    expect(card()).not.toBeNull()
    plays(1500)
    expect(card()).toBeNull()
  })
})

describe('the clock', () => {
  it('shows only with the guide, the banner or the card', async () => {
    await open()
    expect(clock()).toBeNull()
    act(() => senderLoad(SENT, DATA))
    expect(clock()).not.toBeNull()
    plays(6000)
    expect(banner()).toBeNull()
    expect(clock()).toBeNull()
    press('Enter')
    expect(clock()).not.toBeNull()
    press('BrowserBack')
    press('ArrowRight')
    expect(clock()).not.toBeNull()
  })

  it('is not over a channel that does not play', async () => {
    await open()
    act(() => senderLoad(SENT, DATA))
    act(() => engineError(null))
    expect(clock()).toBeNull()
  })
})

describe('the debug line', () => {
  it('follows the player while a channel tunes', async () => {
    report = { engine: 'shaka', step: 'PLAYER_LOADING' }
    await open()
    act(() => senderLoad(SENT, DATA))
    wait(250)
    expect(banner()).toHaveTextContent('PLAYER_LOADING')
    expect(banner()).toHaveTextContent('ch 1/2')
  })

  it('puts the player’s error under a channel that does not play', async () => {
    await open()
    act(() => senderLoad(SENT, DATA))
    report = { engine: 'shaka', step: 'ERROR 905' }
    act(() => engineError(null))
    wait(1000)
    expect(document.querySelector('.tv-message')).toHaveTextContent(/ERROR 905/)
  })

  it('a new channel’s banner never shows the last one’s step', async () => {
    report = { engine: 'shaka', step: 'PLAYING' }
    await playing()
    report = { engine: 'shaka', step: null }
    act(() => senderLoad({ ...SENT, id: 'sports', name: 'Sports Live' }, { ...DATA, id: 'sports' }))
    expect(banner()).not.toHaveTextContent('PLAYING')
  })

  it('a channel tuned on the TV itself never shows the last one’s step either', async () => {
    report = { engine: 'shaka', step: 'PLAYING' }
    await playing()
    press('Enter')
    press('ArrowDown')
    key('Enter') // OK in the guide: tuned here, not by the computer
    expect(banner()).not.toHaveTextContent('PLAYING')
  })

  it('asks the player nothing while none of its words are on screen', async () => {
    await playing()
    plays(6000)
    expect(banner()).toBeNull()
    reportCalls = 0
    plays(5000)
    expect(reportCalls).toBe(0)
    press('ArrowRight') // the share card shows no debug line
    reportCalls = 0
    plays(5000)
    expect(reportCalls).toBe(0)
    press('Enter') // the guide's now card does
    plays(2000)
    expect(reportCalls).toBeGreaterThan(0)
  })
})

describe('the screen', () => {
  it('never shows a stream’s address, in its text or its markup', async () => {
    await playing()
    expect(document.body.innerHTML).not.toMatch(/secret-host|hunter2/)
    press('ArrowRight')
    expect(document.body.innerHTML).not.toMatch(/secret-host|hunter2/)
    press('Enter')
    expect(document.body.innerHTML).not.toMatch(/secret-host|hunter2/)
  })
})

describe('leaving', () => {
  it('asks once and leaves on the second Back', async () => {
    await playing()
    press('BrowserBack')
    expect(screen.getByText('Press Back again to leave')).toBeInTheDocument()
    press('BrowserBack')
    expect(leave).toHaveBeenCalledTimes(1)
  })

  it('keeps asking while Back is held: leaving is still one press away', async () => {
    await playing()
    press('BrowserBack')
    wait(400)
    key('BrowserBack')
    wait(50)
    key('BrowserBack')
    expect(screen.getByText('Press Back again to leave')).toBeInTheDocument()
    expect(leave).not.toHaveBeenCalled()
  })

  it('takes the question away after 3 s', async () => {
    await playing()
    press('BrowserBack')
    plays(3250)
    expect(screen.queryByText('Press Back again to leave')).toBeNull()
  })
})

describe('keys', () => {
  it('are taken from Cast when PRISM uses them, their release too, and left alone otherwise', async () => {
    await playing()
    expect(press('ArrowDown').defaultPrevented).toBe(true)
    expect(key('ArrowDown', 'keyup').defaultPrevented).toBe(true)
    expect(press('MediaPlayPause').defaultPrevented).toBe(false)
    expect(key('MediaPlayPause', 'keyup').defaultPrevented).toBe(false)
  })

  it('are timed by the device, so a busy moment does not turn a held Back into two', async () => {
    await playing()
    const held = (stamp: number) => {
      const event = new KeyboardEvent('keydown', { key: 'BrowserBack', bubbles: true, cancelable: true })
      Object.defineProperty(event, 'timeStamp', { value: stamp })
      act(() => {
        document.body.dispatchEvent(event)
      })
    }
    const t = performance.now()
    held(t)
    held(t + 400)
    held(t + 450)
    wait(1500) // the page could not look at the keys for a while
    held(t + 500)
    held(t + 550)
    expect(leave).not.toHaveBeenCalled()
  })
})

describe('what it tells PRISM', () => {
  it('is each state once', async () => {
    await playing()
    plays(3000)
    expect(sent.map((m) => m.state)).toEqual(['idle', 'tuning', 'playing'])
    expect(sent.at(-1)).toEqual({
      v: 1, type: 'now', id: 'news', name: 'News One', state: 'playing', kind: 'hls', login: null, reason: null, surf: { list: 'favorites', name: 'Favorites', count: 2 }, quality: null, at: null, duration: null, ui: null,
    })
  })
})

it('never shows an address', async () => {
  const { container } = await playing()
  press('Enter')
  press('ArrowRight')
  expect(container.innerHTML).not.toContain('hunter2')
  expect(container.innerHTML).not.toContain('secret-host')
  expect(JSON.stringify(sent)).not.toContain('secret-host')
})

describe('squeeze-back', () => {
  it('puts the picture box first inside the layer, full size while nothing is shown', async () => {
    const { container } = await playing()
    const layer = container.querySelector('.tv') as HTMLElement
    expect(layer.firstElementChild).toHaveClass('tv-picture')
    plays(5000)
    expect(document.documentElement.dataset.picture).toBe('full')
  })

  it('shrinks the picture, Cast\'s player too, and sets the guide beside it when the guide opens', async () => {
    const { container } = await playing()
    plays(5000)
    press('Enter')
    expect(document.documentElement.dataset.picture).toBe('guide')
    const picture = container.querySelector('.tv-picture') as HTMLElement
    expect(picture.style).toMatchObject({ left: '37%', top: '5%', width: '58%', height: '58%' })
    const slot = (container.querySelector('.tv-guide') as HTMLElement).parentElement as HTMLElement
    expect(slot).toHaveClass('tv-slot')
    expect(slot.style).toMatchObject({ left: '5%', top: '13%', width: '29%', height: '82%' })
  })

  it('keeps the picture full when nothing plays, so a failure message may sit over it', async () => {
    await playing()
    act(() => engineError(null))
    expect(guide()).toBeInTheDocument()
    expect(document.documentElement.dataset.picture).toBe('full')
  })
})

describe('closing when idle', () => {
  it('leaves after 10 quiet minutes on the start screen, and a key starts the count again', async () => {
    await open()
    wait(9 * 60_000)
    press('ArrowLeft')
    wait(9 * 60_000)
    expect(leave).not.toHaveBeenCalled()
    wait(61_000)
    expect(leave).toHaveBeenCalled()
  })

  it('never leaves while a picture plays', async () => {
    await playing()
    plays(11 * 60_000)
    expect(leave).not.toHaveBeenCalled()
  })

  it('hides everything but the picture after 10 minutes paused, and leaves after 30', async () => {
    await playing()
    sample = { time: sample?.time ?? 0, paused: true, ended: false, stopped: false }
    wait(1000)
    expect(banner()).toBeInTheDocument()
    wait(10 * 60_000)
    expect(banner()).toBeNull()
    expect(leave).not.toHaveBeenCalled()
    wait(20 * 60_000)
    expect(leave).toHaveBeenCalled()
  })
})

describe('Twitch and YouTube on the TV', () => {
  const TW = (login: string, game: string | null = null) => ({ login, name: login, game, logo: null })
  const TWITCH = (login: string): CastChannel => ({ kind: 'twitch', login, name: login, logo: null })
  const VOD = (videoId: string): CastChannel => ({ kind: 'twitch-vod', videoId, name: 'Last night', login: 'vio', at: 0 })
  const YT = (videoId: string): CastChannel => ({ kind: 'youtube', videoId, name: 'Big Buck Bunny', live: false, logo: null, at: 0 })
  const LISTS: ToTv = { v: 1, type: 'lists', twitchLive: [TW('audrareins'), TW('denims', 'Fortnite'), TW('vio', 'Just Chatting')] }
  const watch = (channel: CastChannel): ToTv => ({ v: 1, type: 'watch', channel }) as ToTv
  const lastNow = () => sent[sent.length - 1]
  const embedPlays = (fake: ReturnType<typeof embedFake>, time: number) => {
    fake.sample = { time, paused: false, ended: false, stopped: false }
    wait(250)
    fake.sample = { time: time + 0.3, paused: false, ended: false, stopped: false }
    wait(250)
  }

  it('plays what the computer sends with watch', async () => {
    await open()
    send(watch(TWITCH('vio')))
    expect(twitch.engine.load).toHaveBeenCalledWith(TWITCH('vio'))
  })

  it('keeps the follows it has when a message brings only another list', async () => {
    await open()
    send(LISTS)
    send({ v: 1, type: 'lists', youtube: [{ videoId: 'aqz-KE-bpKQ', name: 'Big Buck Bunny', live: false, logo: null }] })
    send(watch(TWITCH('denims')))
    press('Enter')
    expect(document.querySelector('.tv-guide-label')).toHaveTextContent('Twitch Live')
    expect(highlighted()).toHaveTextContent('denims')
  })

  it('turns a key from the computer into the same press as the remote', async () => {
    await playing()
    send({ v: 1, type: 'key', key: 'ok' })
    expect(guide()).toBeInTheDocument()
  })

  it('opens and closes the guide with the computer\'s Guide key', async () => {
    await playing()
    send({ v: 1, type: 'key', key: 'guide' })
    expect(guide()).toBeInTheDocument()
    wait(700)
    send({ v: 1, type: 'key', key: 'guide' })
    expect(guide()).toBeNull()
  })

  it('tells the computer the kind, the reason and what Up / Down go through', async () => {
    await open()
    send(LISTS)
    send(watch(TWITCH('denims')))
    twitch.fail('offline')
    expect(lastNow()).toMatchObject({ kind: 'twitch', id: 'denims', state: 'failed', reason: 'offline', surf: { list: 'twitch-live', name: 'Twitch Live', count: 3 } })
  })

  it('says a follow is offline, and Up moves on', async () => {
    await open()
    send(LISTS)
    send(watch(TWITCH('denims')))
    twitch.fail('offline')
    expect(screen.getByRole('alert')).toHaveTextContent('denims is offline. Press Up or Down for another channel.')
    press('ArrowUp')
    wait(1000)
    expect(twitch.engine.load).toHaveBeenLastCalledWith(expect.objectContaining({ login: 'audrareins' }))
  })

  it('says a refused video cannot be played on a TV', async () => {
    await open()
    send(watch(YT('aqz-KE-bpKQ')))
    youtube.fail('not-embeddable')
    expect(screen.getByRole('alert')).toHaveTextContent("Big Buck Bunny can't be played on a TV. Press Up or Down for another channel.")
  })

  it('passes play, pause and seek to the player that plays', async () => {
    await open()
    send(watch(YT('aqz-KE-bpKQ')))
    send({ v: 1, type: 'control', action: 'pause' })
    expect(youtube.engine.control).toHaveBeenCalledWith('pause', undefined)
  })

  it('shows a Twitch row with its game, in Twitch\'s colour', async () => {
    await open()
    send(LISTS)
    send(watch(TWITCH('vio')))
    press('Enter')
    const row = highlighted()
    expect(row).toHaveClass('tv-row-twitch')
    expect(row).toHaveTextContent('Just Chatting')
  })

  it('shows the player bar on a VOD with OK, and seeks from where the picture is', async () => {
    await open()
    send(watch(VOD('2231234567')))
    twitch.report = { engine: 'twitch', step: null, duration: 3600 }
    embedPlays(twitch, 100)
    press('Enter')
    expect(screen.getByRole('status', { name: 'Player' })).toHaveTextContent('1:40 / 1:00:00')
    expect(document.documentElement.dataset.picture).toBe('banner')
    press('ArrowRight')
    expect(twitch.engine.control).toHaveBeenCalledWith('seek', expect.closeTo(130.3, 0))
    press('Enter')
    expect(twitch.engine.control).toHaveBeenCalledWith('pause', undefined)
  })

  it('opens the guide with OK on a live Twitch channel', async () => {
    await open()
    send(LISTS)
    send(watch(TWITCH('vio')))
    embedPlays(twitch, 10)
    press('Enter')
    expect(guide()).toBeInTheDocument()
  })
  /** The player's clock runs on from `from` for `ms`, a quarter second at a time. */
  const runs = (fake: ReturnType<typeof embedFake>, from: number, ms: number) => {
    for (let t = 250; t <= ms; t += 250) {
      fake.sample = { time: from + t / 1000, paused: false, ended: false, stopped: false }
      wait(250)
    }
  }

  it('tells PRISM the bar is open and the position every second while it is', async () => {
    await open()
    send(watch(VOD('2231234567')))
    twitch.report = { engine: 'twitch', step: null, duration: 3600 }
    embedPlays(twitch, 99)
    wait(700)
    twitch.sample = { time: 100, paused: false, ended: false, stopped: false }
    key('Enter')
    expect(lastNow()).toMatchObject({ ui: 'bar', at: 100, duration: 3600 })
    const told = sent.length
    runs(twitch, 100, 1000)
    expect(sent.length).toBe(told + 1)
    expect(lastNow()).toMatchObject({ ui: 'bar', at: 101 })
  })

  it('tells the position every 10 s while a VOD plays and nothing is open', async () => {
    await open()
    send(watch(VOD('2231234567')))
    twitch.report = { engine: 'twitch', step: null, duration: 3600 }
    embedPlays(twitch, 100)
    const told = sent.length
    runs(twitch, 100.3, 5000)
    expect(sent.length).toBe(told)
    runs(twitch, 105.3, 5000)
    expect(sent.length).toBe(told + 1)
    expect(lastNow()).toMatchObject({ ui: null, state: 'playing' })
    expect(lastNow().at).toBeGreaterThan(109)
  })

  it('tells nothing on a timer while a live Twitch channel plays', async () => {
    await open()
    send(watch(TWITCH('vio')))
    embedPlays(twitch, 10)
    const told = sent.length
    runs(twitch, 10.3, 12_000)
    expect(sent.length).toBe(told)
  })

  it("shows a tick per chapter and the current chapter's name in the bar", async () => {
    await open()
    send(watch({ ...YT('aqz-KE-bpKQ'), markers: [{ at: 0, title: 'Start' }, { at: 90, title: 'Part one' }, { at: 725, title: 'Part two' }] } as CastChannel))
    youtube.report = { engine: 'youtube', step: null, duration: 3600 }
    embedPlays(youtube, 100)
    press('Enter')
    const bar = screen.getByRole('status', { name: 'Player' })
    expect(bar).toHaveTextContent('Part one')
    expect(bar.querySelectorAll('.tv-bar-tick')).toHaveLength(3)
  })

  it("opens the guide with the computer's Guide key while the bar is open, and does not pause", async () => {
    await open()
    send(watch(VOD('2231234567')))
    twitch.report = { engine: 'twitch', step: null, duration: 3600 }
    embedPlays(twitch, 100)
    press('Enter')
    expect(screen.getByRole('status', { name: 'Player' })).toBeInTheDocument()
    wait(700)
    send({ v: 1, type: 'key', key: 'guide' })
    expect(guide()).toBeInTheDocument()
    expect(twitch.engine.control).not.toHaveBeenCalled()
  })

  it('gives the band to a notice while a picture plays: the banner steps aside, and comes back', async () => {
    await open()
    send(watch(TWITCH('vio')))
    embedPlays(twitch, 10)
    expect(banner()).toBeInTheDocument()
    send({ v: 1, type: 'key', key: 'back' })
    expect(screen.getByText('Press Back again to leave')).toBeInTheDocument()
    expect(banner()).toBeNull()
  })

  it('tells no position or length for a live YouTube video', async () => {
    await open()
    send(watch({ ...YT('aqz-KE-bpKQ'), live: true } as CastChannel))
    youtube.report = { engine: 'youtube', step: null, duration: 7200 }
    embedPlays(youtube, 5000)
    expect(lastNow()).toMatchObject({ kind: 'youtube', state: 'playing', at: null, duration: null })
  })

  describe('when the picture stops', () => {
    it('opens the guide on Twitch Live, on the next channel, saying the streamer is offline', async () => {
      await open()
      send(LISTS)
      send(watch(TWITCH('denims')))
      embedPlays(twitch, 10)
      twitch.fail('offline')
      expect(guide()).toBeInTheDocument()
      expect(document.querySelector('.tv-guide-label')).toHaveTextContent('Twitch Live')
      expect(highlighted()).toHaveTextContent('vio')
      expect(now()).toHaveTextContent('denims is offline')
      expect(screen.queryByRole('alert')).toBeNull()
      expect(lastNow()).toMatchObject({ state: 'failed', reason: 'offline', ui: 'guide' })
    })

    it('stands on the first of Twitch Live when the channel is not in it', async () => {
      await open()
      send(LISTS)
      send(watch(TWITCH('raided')))
      embedPlays(twitch, 10)
      twitch.fail('offline')
      expect(highlighted()).toHaveTextContent('audrareins')
    })

    it('keeps the message for a channel that never played, so Up and Down keep flipping', async () => {
      await open()
      send(LISTS)
      send(watch(TWITCH('denims')))
      twitch.fail('offline')
      expect(guide()).toBeNull()
      expect(screen.getByRole('alert')).toHaveTextContent('denims is offline. Press Up or Down for another channel.')
    })

    it('stays open while nothing plays, and the TV still leaves after 10 quiet minutes', async () => {
      await open()
      send(LISTS)
      send(watch(TWITCH('denims')))
      embedPlays(twitch, 10)
      twitch.fail('offline')
      wait(60_000)
      expect(guide()).toBeInTheDocument()
      expect(leave).not.toHaveBeenCalled()
      wait(10 * 60_000)
      expect(leave).toHaveBeenCalled()
    })

    it('tunes the channel picked in it, and the stopped one again on OK', async () => {
      await open()
      send(LISTS)
      send(watch(TWITCH('denims')))
      embedPlays(twitch, 10)
      twitch.fail('offline')
      press('Enter')
      expect(twitch.engine.load).toHaveBeenLastCalledWith(expect.objectContaining({ login: 'vio' }))
      expect(guide()).toBeNull()
    })

    it('says an ended stream from the list is not available, in its own group', async () => {
      await playing()
      act(() => engineError(null))
      expect(guide()).toBeInTheDocument()
      expect(now()).toHaveTextContent('News One is not available right now')
    })

    it('leaves a flip that waits alone', async () => {
      await playing()
      key('ArrowDown')
      sample = null
      act(() => engineError(null))
      expect(guide()).toBeNull()
      expect(banner()).toHaveTextContent('Retro Films')
    })
  })

  describe('with the computer’s Twitch sign-in', () => {
    const TOKEN = 'abcdefghij0123456789abcdefghij'
    const OWN = [TW('own_new'), TW('own_old')]

    it('asks the sign-in about a Twitch channel it tunes, once signed in, and about no other kind', async () => {
      const { signIn, set } = fakeSignIn({ given: true })
      await open(LIST, { twitch: signIn })
      send(watch(TWITCH('denims')))
      expect(signIn.lookUp).not.toHaveBeenCalled()
      set({ signedIn: true })
      expect(signIn.lookUp).toHaveBeenCalledWith('denims')
      signIn.lookUp.mockClear()
      send(watch(YT('aqz-KE-bpKQ')))
      expect(signIn.lookUp).not.toHaveBeenCalled()
    })

    it('hands the token to the TV’s sign-in, with the computer it came from', async () => {
      const { signIn } = fakeSignIn()
      await open(LIST, { twitch: signIn })
      send({ v: 1, type: 'twitch-sign-in', token: TOKEN }, 'laptop')
      expect(signIn.give).toHaveBeenCalledWith(TOKEN, 'laptop', undefined)
      send({ v: 1, type: 'twitch-sign-in', token: null }, 'phone')
      expect(signIn.give).toHaveBeenLastCalledWith(null, 'phone', undefined)
    })

    it('shows the TV’s own Twitch Live while its fetch works, whatever the computer sends', async () => {
      const { signIn } = fakeSignIn({ given: true, signedIn: true, own: { entries: OWN, at: Date.now() } })
      await open(LIST, { twitch: signIn })
      wait(1000)
      send(LISTS)
      send(watch(TWITCH('own_new')))
      press('Enter')
      expect(guide()).toHaveTextContent('own_old')
      expect(guide()).not.toHaveTextContent('audrareins')
    })

    it('shows the computer’s newer list while the TV’s fetch fails, and the TV’s again when it is newer', async () => {
      const { signIn, set } = fakeSignIn({ given: true, signedIn: true, failing: true, own: { entries: OWN, at: Date.now() } })
      await open(LIST, { twitch: signIn })
      wait(1000)
      send(LISTS)
      send(watch(TWITCH('denims')))
      press('Enter')
      expect(guide()).toHaveTextContent('audrareins')
      wait(1000)
      set({ signedIn: false, failing: false, own: { entries: OWN, at: Date.now() } })
      expect(guide()).toHaveTextContent('own_old')
    })

    it('asks for an early fetch when a Twitch channel answers offline, and only then', async () => {
      const { signIn } = fakeSignIn({ given: true, signedIn: true })
      await open(LIST, { twitch: signIn })
      send(LISTS)
      send(watch(TWITCH('denims')))
      twitch.fail(null)
      expect(signIn.wentOffline).not.toHaveBeenCalled()
      send(watch(TWITCH('vio')))
      twitch.fail('offline')
      expect(signIn.wentOffline).toHaveBeenCalledTimes(1)
    })

    it('says in the debug line where Twitch Live came from, only once a token was given', async () => {
      const { signIn, set } = fakeSignIn()
      await open(LIST, { twitch: signIn })
      send(LISTS)
      send(watch(TWITCH('denims')))
      wait(250)
      expect(banner()).not.toHaveTextContent('Twitch Live:')
      set({ given: true, signedIn: true, own: { entries: OWN, at: Date.now() } })
      wait(250)
      expect(banner()).toHaveTextContent(/Twitch Live: TV, \d+ s/)
    })
  })

  describe('when a computer takes its account off the TV', () => {
    const FORGET: ToTv = { v: 1, type: 'forget' }
    const BUNNY: ToTv = { v: 1, type: 'lists', youtube: [{ videoId: 'aqz-KE-bpKQ', name: 'Big Buck Bunny', live: false, logo: null }] }
    const label = () => document.querySelector('.tv-guide-label')?.textContent ?? ''
    /** Every group of the guide, from the one it opens on round to it again. */
    function groupsInGuide(): string[] {
      press('Enter')
      const names = [label()]
      for (press('ArrowRight'); label() !== names[0]; press('ArrowRight')) names.push(label())
      press('BrowserBack')
      return names.sort()
    }

    it('both lists it sent go, Up and Down fall back to the streams, and the picture plays on', async () => {
      await open()
      send(LISTS, 'laptop')
      send(BUNNY, 'laptop')
      send(watch(TWITCH('denims')), 'laptop')
      expect(groupsInGuide()).toEqual(['All', 'Fun', 'News', 'Twitch Live', 'YouTube'])
      send(FORGET, 'laptop')
      expect(groupsInGuide()).toEqual(['All', 'Fun', 'News'])
      expect(twitch.engine.load).toHaveBeenCalledTimes(1)
      expect(twitch.engine.stop).not.toHaveBeenCalled()
      press('ArrowDown')
      wait(1000)
      expect(loads.map((stream) => stream.name)).toEqual(['News One'])
    })

    it('another viewer’s lists stay', async () => {
      await open()
      send(LISTS, 'laptop')
      send(BUNNY, 'phone')
      send(watch(TWITCH('denims')), 'laptop')
      send(FORGET, 'phone')
      expect(groupsInGuide()).toEqual(['All', 'Fun', 'News', 'Twitch Live'])
      send(BUNNY, 'phone')
      send(FORGET, 'laptop')
      expect(groupsInGuide()).toEqual(['All', 'Fun', 'News', 'YouTube'])
    })

    it('what the same browser sent before a reload goes too, and nothing of a viewer who has left', async () => {
      await open()
      send({ ...LISTS, browser: 'laptop-0123456789' } as ToTv, 'laptop before the reload')
      send({ ...BUNNY, browser: 'phone-0123456789a' } as ToTv, 'phone, gone since')
      send(watch(TWITCH('denims')), 'laptop')
      send({ ...FORGET, browser: 'laptop-0123456789' } as ToTv, 'laptop')
      expect(groupsInGuide()).toEqual(['All', 'Fun', 'News', 'YouTube'])
    })

    it('an open guide standing on Twitch Live moves to a list that is there', async () => {
      await open()
      send(LISTS, 'laptop')
      send(watch(TWITCH('denims')), 'laptop')
      press('Enter')
      expect(highlighted()).toHaveTextContent('denims')
      send(FORGET, 'laptop')
      expect(highlighted()).toHaveTextContent(/News One|Sports Live|Retro Films/)
      press('ArrowDown')
      expect(highlighted()).toHaveTextContent(/News One|Sports Live|Retro Films/)
    })

    it('a guide with nothing left to list closes', async () => {
      await open(null)
      send(LISTS, 'laptop')
      send(watch(TWITCH('denims')), 'laptop')
      press('Enter')
      expect(guide()).not.toBeNull()
      send(FORGET, 'laptop')
      expect(guide()).toBeNull()
    })

    it('the TV’s sign-in is told whose to forget, as it was told whose it was', async () => {
      const { signIn } = fakeSignIn({ given: true, signedIn: true })
      await open(LIST, { twitch: signIn })
      send({ v: 1, type: 'twitch-sign-in', token: 'abcdefghij0123456789abcdefghij', browser: 'laptop-0123456789' }, 'laptop')
      expect(signIn.give).toHaveBeenLastCalledWith('abcdefghij0123456789abcdefghij', 'laptop', 'laptop-0123456789')
      send({ v: 1, type: 'forget', browser: 'laptop-0123456789' }, 'laptop again')
      expect(signIn.forget.mock.calls).toEqual([['laptop again', 'laptop-0123456789']])
    })
  })

  describe('a channel with a content warning', () => {
    const WARNED = "denims has a content warning that Twitch asks you to accept on screen, and the TV remote can't reach it. Watch it on your phone or computer, or press Up or Down for another channel."
    async function warned() {
      const at = Date.now()
      const fake = fakeSignIn({ given: true, signedIn: true, user: 'u1', warnings: new Map([['denims', { warned: true, at }], ['vio', { warned: false, at }]]) })
      await open(LIST, { twitch: fake.signIn })
      return fake
    }

    it('says Content warning in place of Tuning…, then why, after the same 60 s', async () => {
      await warned()
      send(watch(TWITCH('denims')))
      expect(banner()).toHaveTextContent('Content warning')
      expect(banner()).not.toHaveTextContent('Tuning…')
      wait(EMBED_FAIL_AFTER_MS - 1000)
      expect(screen.queryByText(WARNED)).toBeNull()
      wait(2000)
      expect(screen.getByText(WARNED)).toBeInTheDocument()
    })

    it('leaves a channel without one as it was', async () => {
      await warned()
      send(watch(TWITCH('vio')))
      expect(banner()).toHaveTextContent('Tuning…')
      expect(banner()).not.toHaveTextContent('Content warning')
      wait(EMBED_FAIL_AFTER_MS + 1000)
      expect(screen.getByText('vio is not available right now. Press Up or Down for another channel.')).toBeInTheDocument()
    })

    it('says offline when Twitch says so', async () => {
      await warned()
      send(watch(TWITCH('denims')))
      twitch.fail('offline')
      expect(screen.getByText('denims is offline. Press Up or Down for another channel.')).toBeInTheDocument()
    })

    it('shows Live, and nothing more, when it plays anyway', async () => {
      await warned()
      send(watch(TWITCH('denims')))
      embedPlays(twitch, 10)
      expect(banner()).toHaveTextContent('Live')
      expect(banner()).not.toHaveTextContent('Content warning')
    })

    it('marks its row in the guide, after its game', async () => {
      await warned()
      send(LISTS)
      send(watch(TWITCH('vio')))
      press('Enter')
      const row = (login: string) => within(guide()!).getAllByRole('option').find((option) => option.textContent?.includes(login))!
      expect(row('denims')).toHaveTextContent('Fortnite · ⚠ Content warning')
      // The game can shorten in the squeezed guide; the mark is its own piece, kept whole.
      expect(row('denims').querySelector('.tv-row-game')).toHaveTextContent('Fortnite')
      expect(row('denims').querySelector('.tv-row-warning')).toHaveTextContent('· ⚠ Content warning')
      expect(row('vio')).toHaveTextContent('Just Chatting')
      expect(row('vio')).not.toHaveTextContent('Content warning')
      expect(row('audrareins')).not.toHaveTextContent('Content warning')
    })

    it('gives a warned channel that played, then stopped, the ordinary words', async () => {
      await warned()
      send(watch(TWITCH('denims')))
      for (let t = 0; t < 10_000; t += 250) {
        twitch.sample = { time: (twitch.sample?.time ?? 0) + 0.25, paused: false, ended: false, stopped: false }
        wait(250)
      }
      wait(65_000)
      expect(now()).toHaveTextContent('denims is not available right now')
      expect(now()).not.toHaveTextContent('has a content warning')
      press('BrowserBack')
      expect(screen.getByText('denims is not available right now. Press Up or Down for another channel.')).toBeInTheDocument()
    })

    it('says so beside the open guide too, while it tunes and once it has failed', async () => {
      await warned()
      send(LISTS)
      send(watch(TWITCH('denims')))
      press('Enter')
      expect(now()).toHaveTextContent('Content warning')
      press('BrowserBack')
      wait(EMBED_FAIL_AFTER_MS)
      press('Enter')
      expect(now()).toHaveTextContent('denims has a content warning')
    })
  })

  describe('following a raid', () => {
    const AUDRA = TWITCH('audrareins')
    const COHH: CastChannel = { kind: 'twitch', login: 'cohhcarnage', name: 'CohhCarnage', logo: null }
    const RAID: Raid = { fromLogin: 'audrareins', fromName: 'AudraReins', toLogin: 'cohhcarnage', toName: 'CohhCarnage', toId: '22' }

    /** The raid watch, standing in: which channel it is told to follow, and a raid sent by hand. */
    function fakeRaids() {
      let onRaid: ((raid: Raid) => void) | null = null
      let status: RaidStatus = 'off'
      const listeners = new Set<() => void>()
      const follow = vi.fn<(login: string | null) => void>()
      const watch: RaidWatch = {
        follow,
        status: () => status,
        subscribe: (listener) => {
          listeners.add(listener)
          return () => {
            listeners.delete(listener)
          }
        },
        dispose: vi.fn(),
      }
      const factory = vi.fn((given: (raid: Raid) => void) => {
        onRaid = given
        return watch
      })
      const raid = (r: Raid) => act(() => onRaid?.(r))
      const setStatus = (next: RaidStatus) =>
        act(() => {
          status = next
          listeners.forEach((listener) => listener())
        })
      return { factory, follow, watch, raid, setStatus }
    }

    async function signedIn() {
      const fake = fakeSignIn({ given: true, signedIn: true, user: 'u1' })
      const raids = fakeRaids()
      await open(LIST, { twitch: fake.signIn, raids: raids.factory })
      return { ...fake, raids }
    }

    it('follows a live Twitch channel’s raids once it has been on 5 s, and says so in the debug line', async () => {
      const { raids } = await signedIn()
      send(watch(AUDRA))
      wait(FOLLOW_AFTER_MS - 1)
      expect(raids.follow).not.toHaveBeenCalledWith('audrareins')
      wait(1)
      expect(raids.follow).toHaveBeenLastCalledWith('audrareins')
      raids.setStatus('on')
      wait(250)
      expect(banner()).toHaveTextContent('raids: on')
    })

    it('follows nothing at once for a stream from the list, or when the sign-in is dropped', async () => {
      const { raids, set } = await signedIn()
      send(watch(AUDRA))
      wait(FOLLOW_AFTER_MS)
      act(() => senderLoad(SENT, DATA))
      expect(raids.follow).toHaveBeenLastCalledWith(null)
      send(watch(TWITCH('vio')))
      wait(FOLLOW_AFTER_MS)
      expect(raids.follow).toHaveBeenLastCalledWith('vio')
      set({ signedIn: false })
      expect(raids.follow).toHaveBeenLastCalledWith(null)
    })

    it('never follows a channel flipped past within 5 s', async () => {
      const { raids } = await signedIn()
      send(watch(AUDRA))
      wait(3_000)
      send(watch(TWITCH('denims')))
      wait(FOLLOW_AFTER_MS)
      expect(raids.follow).not.toHaveBeenCalledWith('audrareins')
      expect(raids.follow).toHaveBeenLastCalledWith('denims')
    })

    it('a raid from the playing channel tunes the raided one, says who raided, and opens no guide', async () => {
      const { raids } = await signedIn()
      send(watch(AUDRA))
      embedPlays(twitch, 10)
      raids.raid(RAID)
      expect(twitch.engine.load).toHaveBeenLastCalledWith(COHH)
      expect(banner()).toHaveTextContent('CohhCarnage')
      expect(banner()).toHaveTextContent('Raid from AudraReins')
      expect(guide()).toBeNull()
      expect(lastNow()).toMatchObject({ name: 'CohhCarnage', kind: 'twitch', state: 'tuning' })
    })

    it('asks the sign-in about the raid’s target, with the raid’s id', async () => {
      const { signIn, raids } = await signedIn()
      send(watch(AUDRA))
      embedPlays(twitch, 10)
      raids.raid(RAID)
      expect(signIn.lookUp).toHaveBeenCalledWith('cohhcarnage', '22')
    })

    it('a raid to a channel with a content warning says so, in place of who raided', async () => {
      const { raids, set } = await signedIn()
      set({ warnings: new Map([['cohhcarnage', { warned: true, at: Date.now() }]]) })
      send(watch(AUDRA))
      embedPlays(twitch, 10)
      raids.raid(RAID)
      expect(banner()).toHaveTextContent('Content warning')
      expect(banner()).not.toHaveTextContent('Raid from')
    })

    it('a raid to a channel with a content warning that never starts says why, after its new player’s wait', async () => {
      const { raids, set } = await signedIn()
      set({ warnings: new Map([['cohhcarnage', { warned: true, at: Date.now() }]]) })
      send(watch(AUDRA))
      embedPlays(twitch, 10)
      raids.raid(RAID)
      wait(HOP_REBUILD_MS)
      wait(EMBED_FAIL_AFTER_MS + 1000)
      expect(
        screen.getByText("CohhCarnage has a content warning that Twitch asks you to accept on screen, and the TV remote can't reach it. Watch it on your phone or computer, or press Up or Down for another channel."),
      ).toBeInTheDocument()
    })

    it('a raid from a channel the viewer has left is ignored', async () => {
      const { raids } = await signedIn()
      send(watch(AUDRA))
      embedPlays(twitch, 10)
      send(watch(TWITCH('denims')))
      raids.raid(RAID)
      expect(twitch.engine.load).not.toHaveBeenCalledWith(COHH)
      expect(twitch.engine.load).toHaveBeenLastCalledWith(TWITCH('denims'))
    })

    it('a raid while the stopped channel’s guide is open closes it and tunes the raided channel', async () => {
      const { raids } = await signedIn()
      send(LISTS)
      send(watch(AUDRA))
      embedPlays(twitch, 10)
      twitch.fail('offline')
      expect(guide()).toBeInTheDocument()
      raids.raid(RAID)
      expect(guide()).toBeNull()
      expect(twitch.engine.load).toHaveBeenLastCalledWith(COHH)
    })

    it('builds a new player for a hop still starting after 15 s, once', async () => {
      const { raids } = await signedIn()
      send(watch(AUDRA))
      embedPlays(twitch, 10)
      raids.raid(RAID)
      twitch.sample = null // the old player died following the raid: it says nothing more
      const loadsBefore = twitch.engine.load.mock.calls.length
      wait(HOP_REBUILD_MS - 1)
      expect(twitch.engine.stop).not.toHaveBeenCalled()
      wait(1)
      expect(twitch.engine.stop).toHaveBeenCalledTimes(1)
      expect(twitch.engine.load).toHaveBeenCalledTimes(loadsBefore + 1)
      expect(twitch.engine.load).toHaveBeenLastCalledWith(COHH)
      expect(banner()).toHaveTextContent('raid: new player')
      wait(HOP_REBUILD_MS)
      expect(twitch.engine.stop).toHaveBeenCalledTimes(1)
    })

    it('builds a new player at once when the hop fails with no reason, once', async () => {
      const { raids } = await signedIn()
      send(watch(AUDRA))
      embedPlays(twitch, 10)
      raids.raid(RAID)
      twitch.fail(null)
      expect(twitch.engine.stop).toHaveBeenCalledTimes(1)
      expect(twitch.engine.load).toHaveBeenLastCalledWith(COHH)
      twitch.fail(null)
      expect(twitch.engine.stop).toHaveBeenCalledTimes(1)
      expect(screen.getByRole('alert')).toHaveTextContent('CohhCarnage is not available right now')
    })

    it('a hop that says offline before it plays gets a new player once: the raider’s own late offline may have answered it', async () => {
      const { raids } = await signedIn()
      send(watch(AUDRA))
      embedPlays(twitch, 10)
      raids.raid(RAID)
      twitch.fail('offline')
      expect(twitch.engine.stop).toHaveBeenCalledTimes(1)
      expect(twitch.engine.load).toHaveBeenLastCalledWith(COHH)
      twitch.fail('offline')
      expect(twitch.engine.stop).toHaveBeenCalledTimes(1)
      expect(screen.getByRole('alert')).toHaveTextContent('CohhCarnage is offline')
    })

    it('a hop that has played is done: a later failure opens the stop guide and builds no new player', async () => {
      const { raids } = await signedIn()
      send(LISTS)
      send(watch(AUDRA))
      embedPlays(twitch, 10)
      raids.raid(RAID)
      embedPlays(twitch, 0)
      twitch.fail(null)
      expect(twitch.engine.stop).not.toHaveBeenCalled()
      expect(guide()).toBeInTheDocument()
      expect(now()).toHaveTextContent('CohhCarnage is not available right now')
      expect(now()).not.toHaveTextContent('raid: new player')
    })

    it('a raid while a flip the viewer pressed is waiting is not followed: the flip is tuned', async () => {
      const { raids } = await signedIn()
      send(LISTS)
      send(watch(AUDRA))
      embedPlays(twitch, 10)
      press('ArrowDown')
      wait(200)
      raids.raid(RAID)
      wait(1_000)
      expect(twitch.engine.load).not.toHaveBeenCalledWith(COHH)
      expect(twitch.engine.load).toHaveBeenLastCalledWith(expect.objectContaining({ login: 'denims' }))
    })

    it('says who raided beside the guide too, while the hop starts', async () => {
      const { raids } = await signedIn()
      send(LISTS)
      send(watch(AUDRA))
      embedPlays(twitch, 10)
      raids.raid(RAID)
      press('Enter')
      expect(guide()).toBeInTheDocument()
      expect(now()).toHaveTextContent('Raid from AudraReins')
    })

    it('another account’s token follows the same channel again at once, as that account', async () => {
      const { raids, set } = await signedIn()
      send(watch(AUDRA))
      wait(FOLLOW_AFTER_MS)
      expect(raids.follow).toHaveBeenLastCalledWith('audrareins')
      raids.follow.mockClear()
      set({ failing: true })
      expect(raids.follow).not.toHaveBeenCalled()
      set({ user: 'u2' })
      expect(raids.follow.mock.calls).toEqual([[null], ['audrareins']])
    })

    it('a hop that plays needs no new player', async () => {
      const { raids } = await signedIn()
      send(watch(AUDRA))
      embedPlays(twitch, 10)
      raids.raid(RAID)
      embedPlays(twitch, 0)
      wait(HOP_REBUILD_MS)
      expect(twitch.engine.stop).not.toHaveBeenCalled()
    })

    it('without a raid watch, nothing is followed and the TV works as before', async () => {
      const { signIn } = fakeSignIn({ given: true, signedIn: true })
      await open(LIST, { twitch: signIn })
      send(watch(AUDRA))
      wait(FOLLOW_AFTER_MS)
      expect(banner()).not.toHaveTextContent('raids:')
    })

    it('the token is in nothing the TV shows, tells, logs or opens, through sign-in, fetch, failure, raid and drop', async () => {
      const TOKEN = 'abcdefghij0123456789abcdefghij'
      const consoles = (['log', 'info', 'warn', 'error', 'debug'] as const).map((name) => vi.spyOn(console, name).mockImplementation(() => {}))
      let liveAnswers = 0
      const answer = (status: number, body: unknown) => ({ status, json: async () => body })
      const fetchFn = vi.fn<FetchFn>(async (url, init) => {
        if (url === 'https://id.twitch.tv/oauth2/validate') return answer(200, { client_id: 'cid', user_id: 'u1', login: 'viewer', scopes: ['user:read:follows'], expires_in: 3600 })
        if (url.includes('/helix/streams/followed')) {
          liveAnswers += 1
          // The first fetch fails; the next brings the list.
          return liveAnswers === 1
            ? answer(500, { message: `bad ${TOKEN}` })
            : answer(200, { data: [{ user_id: '11', user_login: 'audrareins', user_name: 'AudraReins', game_name: 'Art', thumbnail_url: null, started_at: '2026-12-03T10:00:00Z' }], pagination: {} })
        }
        if (url.includes('/helix/users?login=')) return answer(200, { data: [{ id: '11', login: 'audrareins' }] })
        // Content warnings: both channels carry a label.
        if (url.includes('/helix/channels?')) {
          return answer(200, {
            data: [
              { broadcaster_id: '11', broadcaster_login: 'audrareins', content_classification_labels: ['MatureGame'] },
              { broadcaster_id: '22', broadcaster_login: 'cohhcarnage', content_classification_labels: ['Gambling'] },
            ],
          })
        }
        if (url.endsWith('/helix/eventsub/subscriptions') && init?.method === 'POST') return answer(202, { data: [{ id: 'sub1' }] })
        return answer(204, null)
      })
      const sockets: (SocketLike & { url: string })[] = []
      const signIn = createTwitchSignIn(fetchFn)
      const flush = () =>
        act(async () => {
          for (let i = 0; i < 20; i += 1) await Promise.resolve()
        })
      await open(LIST, {
        twitch: signIn,
        raids: (onRaid) =>
          createRaidWatch({
            helix: signIn.helix,
            idOf: (login) => signIn.view().ids.get(login) ?? null,
            open: (url) => {
              const socket = { url, onmessage: null, onclose: null, close: () => {} }
              sockets.push(socket)
              return socket
            },
            onRaid,
          }),
      })
      send({ v: 1, type: 'twitch-sign-in', token: TOKEN }, 'laptop')
      await flush()
      expect(signIn.view()).toMatchObject({ signedIn: true, failing: true })
      send(watch(AUDRA))
      embedPlays(twitch, 10)
      wait(FOLLOW_AFTER_MS)
      await flush()
      expect(sockets.map((s) => s.url)).toEqual([EVENTSUB_URL])
      act(() => sockets[0].onmessage?.({ data: JSON.stringify({ metadata: { message_type: 'session_welcome' }, payload: { session: { id: 'session1', keepalive_timeout_seconds: 30 } } }) }))
      await flush()
      act(() =>
        sockets[0].onmessage?.({
          data: JSON.stringify({
            metadata: { message_type: 'notification' },
            payload: {
              subscription: { id: 'sub1', type: 'channel.raid' },
              event: { from_broadcaster_user_id: '11', from_broadcaster_user_login: 'audrareins', from_broadcaster_user_name: 'AudraReins', to_broadcaster_user_id: '22', to_broadcaster_user_login: 'cohhcarnage', to_broadcaster_user_name: 'CohhCarnage', viewers: 5 },
            },
          }),
        }),
      )
      expect(twitch.engine.load).toHaveBeenLastCalledWith(COHH)
      wait(60_000)
      await flush()
      expect(signIn.view().failing).toBe(false)
      // The lookups ran, for the channel tuned and for the raid's target.
      expect(signIn.view().warnings.get('audrareins')?.warned).toBe(true)
      expect(signIn.view().warnings.get('cohhcarnage')?.warned).toBe(true)
      expect(fetchFn.mock.calls.some(([url]) => url.includes('/helix/channels?broadcaster_id=22'))).toBe(true)
      send({ v: 1, type: 'twitch-sign-in', token: null }, 'laptop')
      expect(signIn.view().signedIn).toBe(false)
      wait(1_000)

      expect(liveAnswers).toBeGreaterThanOrEqual(2)
      expect(JSON.stringify(sent)).not.toContain(TOKEN)
      // Every argument as it could be read: an object's fields and an error's message too, not "[object Object]".
      const shown = (arg: unknown): string => {
        if (arg instanceof Error) return `${arg.message} ${arg.stack ?? ''}`
        if (typeof arg === 'string') return arg
        try {
          return JSON.stringify(arg) ?? String(arg)
        } catch {
          return String(arg)
        }
      }
      for (const spy of consoles) for (const call of spy.mock.calls) expect(call.map(shown).join(' ')).not.toContain(TOKEN)
      // The markup, so an attribute (a title, a data- field, a frame's address) counts as much as the text.
      expect(document.body.innerHTML).not.toContain(TOKEN)
      expect(document.title).not.toContain(TOKEN)
      for (const socket of sockets) expect(socket.url).not.toContain(TOKEN)
      for (const [url, init] of fetchFn.mock.calls) {
        expect(url).not.toContain(TOKEN)
        if (JSON.stringify(init ?? {}).includes(TOKEN)) expect(url.startsWith('https://id.twitch.tv/oauth2/validate') || url.startsWith('https://api.twitch.tv/helix/')).toBe(true)
      }
      consoles.forEach((spy) => spy.mockRestore())
      signIn.dispose()
    })
  })
})
