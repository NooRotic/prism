import { render, screen, fireEvent, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { vi } from 'vitest'
import { CastContext, type CastApi } from '../../components/cast/castContext'
import { NO_CAST } from '../../lib/cast/castSender'
import TwitchPlayerPage from '../TwitchPlayerPage'
import { tvNow } from '../../lib/cast/__tests__/tvNow'
import { makeMetrics, setPlayerMetrics } from '../../lib/playerMetrics'
import { detectTwitchURL, type URLDetectionResult } from '../../lib/urlDetection'

// Fill mode hides everything outside the dock row with a CSS class, so each
// section under the player must carry it. The heavy children and hooks are
// replaced: only the wrappers this page owns are under test.
const app = vi.hoisted(() => ({ player: { currentUrl: null as string | null, detection: null as URLDetectionResult | null } }))
vi.mock('../../contexts/AppContext', () => ({
  useApp: () => ({
    state: {
      player: app.player,
      // Signed out with nothing loaded: the page keeps today's layout, which is what this test is about.
      auth: { isAuthenticated: false, user: null },
      channel: { profile: null, isLive: false, videos: [] },
      loading: false,
    },
    dispatch: vi.fn(),
  }),
}))
vi.mock('../../hooks/useChannelData', () => ({ useChannelData: vi.fn() }))
vi.mock('../../hooks/useTwitchAuth', () => ({
  useTwitchAuth: () => ({ handleAuthError: vi.fn(), isAuthenticated: false }),
}))
vi.mock('../../components/chat/ChatDock', () => ({
  default: ({ player }: { player?: import('react').ReactNode }) => <div data-testid="chat-dock">{player}</div>,
}))
vi.mock('../../components/player/PlayerHost', () => ({ default: () => <div data-testid="player-host" /> }))
vi.mock('../../components/channel/ProfileSidebar', () => ({
  default: () => <div data-testid="profile-sidebar" />,
}))
vi.mock('../../components/channel/StatsRow', () => ({
  default: () => <div data-testid="stats-row" />,
}))
vi.mock('../../components/channel/ClipGrid', () => ({
  default: () => <div data-testid="clip-grid" />,
}))
vi.mock('../../components/channel/VODGrid', () => ({
  default: () => <div data-testid="vod-grid" />,
}))
vi.mock('../../components/layout/DebugPanel', () => ({
  default: () => <div data-testid="debug-panel" />,
}))

describe('TwitchPlayerPage in fill mode', () => {
  beforeEach(() => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    render(
      <MemoryRouter initialEntries={['/twitch/streamer']}>
        <Routes>
          <Route path="/twitch/:channel" element={<TwitchPlayerPage />} />
        </Routes>
      </MemoryRouter>,
    )
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each([
    ['profile sidebar', 'profile-sidebar', 1],
    ['stats row', 'stats-row', 1],
    ['debug panel', 'debug-panel', 1],
    ['clips and VODs row', 'clip-grid', 2],
  ])('marks the %s section fill-hide', (_label, testId, depth) => {
    let section: HTMLElement | null = screen.getByTestId(testId)
    for (let i = 0; i < depth; i++) section = section?.parentElement ?? null
    expect(section).toHaveClass('fill-hide')
  })

  it('shares one hidden wrapper between the clip and VOD grids', () => {
    const clips = screen.getByTestId('clip-grid').parentElement?.parentElement
    const vods = screen.getByTestId('vod-grid').parentElement?.parentElement
    expect(clips).toBe(vods)
  })

  it('does not hide the dock itself', () => {
    expect(screen.getByTestId('chat-dock').closest('.fill-hide')).toBeNull()
  })
})

const CASTING = { ...NO_CAST, connected: true, device: 'TV', now: tvNow('a', 'News One', 'playing'), load: () => {}, start: () => {}, tune: () => {}, togglePause: () => {}, stop: () => {}, clearEnded: () => {}, offer: () => {}, watch: () => {}, sendLists: () => {}, sendKey: () => {}, control: () => {}, signIn: () => {}, forget: () => {} } satisfies CastApi

it('says above the dock, while casting, what the TV plays', () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  render(
    <CastContext value={CASTING}>
      <MemoryRouter initialEntries={['/twitch/streamer']}>
        <Routes>
          <Route path="/twitch/:channel" element={<TwitchPlayerPage />} />
        </Routes>
      </MemoryRouter>
    </CastContext>,
  )
  const line = screen.getByText('Your TV is playing News One.')
  const dock = screen.getByTestId('chat-dock')
  expect(Boolean(line.compareDocumentPosition(dock) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true)
  expect(dock.contains(line)).toBe(false)
})

it('puts this channel on the TV and shows the cast panel where the player was', () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  const watch = vi.fn()
  render(
    <CastContext value={{ ...CASTING, watch, tvKinds: ['hls', 'dash', 'twitch', 'twitch-vod', 'youtube'] }}>
      <MemoryRouter initialEntries={['/twitch/streamer']}>
        <Routes>
          <Route path="/twitch/:channel" element={<TwitchPlayerPage />} />
        </Routes>
      </MemoryRouter>
    </CastContext>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Put this on the TV' }))
  expect(watch).toHaveBeenCalledWith({ kind: 'twitch', login: 'streamer', name: 'streamer', logo: null })
  expect(within(screen.getByTestId('chat-dock')).getByTestId('cast-panel')).toBeInTheDocument()
})

const TV_KINDS: CastApi['tvKinds'] = ['hls', 'dash', 'twitch', 'twitch-vod', 'youtube']
const page = (cast: CastApi) => (
  <CastContext value={cast}>
    <MemoryRouter initialEntries={['/twitch/streamer']}>
      <Routes>
        <Route path="/twitch/:channel" element={<TwitchPlayerPage />} />
      </Routes>
    </MemoryRouter>
  </CastContext>
)
const plays = (url: string) => {
  app.player = { currentUrl: url, detection: detectTwitchURL(url) }
}

describe('putting the page on the TV', () => {
  beforeEach(() => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  })
  afterEach(() => {
    app.player = { currentUrl: null, detection: null }
    setPlayerMetrics(null)
    vi.restoreAllMocks()
  })

  it('sends the recording the page plays, from where it is', () => {
    plays('https://www.twitch.tv/videos/2231234567')
    setPlayerMetrics(makeMetrics('twitch-sdk', { currentTime: 125.7 }))
    const watch = vi.fn()
    render(page({ ...CASTING, watch, tvKinds: TV_KINDS }))
    fireEvent.click(screen.getByRole('button', { name: 'Put this on the TV' }))
    expect(watch).toHaveBeenCalledWith({ kind: 'twitch-vod', videoId: '2231234567', name: 'streamer', login: 'streamer', at: 125 })
  })

  it('takes the player away while the TV plays it, and brings it back on Stop', () => {
    plays('https://twitch.tv/streamer')
    const casting = { ...CASTING, tvKinds: TV_KINDS }
    const { rerender } = render(page(casting))
    expect(screen.getByTestId('player-host')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Put this on the TV' }))
    expect(screen.queryByTestId('player-host')).toBeNull()
    rerender(page({ ...casting, connected: false, device: null, now: null, tvKinds: null }))
    expect(screen.getByTestId('player-host')).toBeInTheDocument()
  })

  it('stays silent after a cast that ended by itself, until Play here', () => {
    plays('https://twitch.tv/streamer')
    const casting = { ...CASTING, tvKinds: TV_KINDS }
    const { rerender } = render(page(casting))
    fireEvent.click(screen.getByRole('button', { name: 'Put this on the TV' }))
    const ended = { ...casting, connected: false, device: null, now: null, tvKinds: null, endedBySelf: true }
    rerender(page(ended))
    expect(screen.queryByTestId('player-host')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Play here' }))
    rerender(page({ ...ended, endedBySelf: false }))
    expect(screen.getByTestId('player-host')).toBeInTheDocument()
  })
})
