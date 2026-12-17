import { act, renderHook } from '@testing-library/react'
import type { EnrichedFollow } from '../../../lib/followsStore'
import { NO_CAST } from '../../../lib/cast/castSender'
import { tvNow } from '../../../lib/cast/__tests__/tvNow'
import { useFollowedChannels } from '../../../hooks/useFollowedChannels'
import { recordWatched } from '../../../lib/catchupStore'
import { readQueueSnapshot } from '../../../lib/videoContext'
import { useCast, type CastApi } from '../castContext'
import { toLists, useCastLists } from '../useCastLists'

vi.mock('../castContext', async (original) => ({ ...(await original<object>()), useCast: vi.fn() }))
vi.mock('../../../hooks/useFollowedChannels', () => ({ useFollowedChannels: vi.fn() }))
vi.mock('../../../lib/catchupStore', () => ({ recordWatched: vi.fn() }))
vi.mock('../../../lib/videoContext', () => ({ readQueueSnapshot: vi.fn(() => []) }))

const follow = (login: string, more: Partial<EnrichedFollow> = {}): EnrichedFollow =>
  ({ broadcaster_id: login, broadcaster_login: login, broadcaster_name: login, followed_at: '', isLive: false, ...more }) as EnrichedFollow
const TV_KINDS = ['hls', 'dash', 'twitch', 'twitch-vod', 'youtube'] as const

function castWith(view: Partial<CastApi>) {
  const sendLists = vi.fn()
  vi.mocked(useCast).mockReturnValue({ ...NO_CAST, sendLists, ...view } as CastApi)
  return sendLists
}
const follows = (data: EnrichedFollow[]) => vi.mocked(useFollowedChannels).mockReturnValue({ data } as ReturnType<typeof useFollowedChannels>)

afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('toLists', () => {
  it('lists live follows, newest live first, with game and a 320x180 picture', () => {
    const lists = toLists(
      [
        follow('vio', { isLive: true, startedAt: '2026-11-29T10:00:00Z', gameName: 'Just Chatting', thumbnailUrl: 'https://static-cdn.jtvnw.net/x-{width}x{height}.jpg' }),
        follow('hasanabi', { isLive: false }),
        follow('denims', { isLive: true, startedAt: '2026-11-29T12:00:00Z' }),
      ],
      [],
    )
    expect(lists.twitchLive).toEqual([
      { login: 'denims', name: 'denims', game: null, logo: null },
      { login: 'vio', name: 'vio', game: 'Just Chatting', logo: 'https://static-cdn.jtvnw.net/x-320x180.jpg' },
    ])
  })

  it('lists the Catch up queue as YouTube videos that are not live', () => {
    expect(toLists([], [{ id: 'aqz-KE-bpKQ', title: 'Big Buck Bunny', thumbnail: 'https://i.ytimg.com/vi/aqz-KE-bpKQ/mq.jpg' }]).youtube).toEqual([
      { videoId: 'aqz-KE-bpKQ', name: 'Big Buck Bunny', live: false, logo: 'https://i.ytimg.com/vi/aqz-KE-bpKQ/mq.jpg' },
    ])
  })

  it('leaves out what the TV would refuse', () => {
    const lists = toLists([follow('Not A Login', { isLive: true })], [{ id: 'short', title: 'x', thumbnail: '' }])
    expect(lists).toEqual({ twitchLive: [], youtube: [] })
  })
})

describe('useCastLists', () => {
  it('sends only to a TV that plays Twitch and YouTube', () => {
    follows([follow('vio', { isLive: true })])
    const old = castWith({ connected: true, tvKinds: null })
    renderHook(() => useCastLists('u1', true))
    expect(old).not.toHaveBeenCalled()
    const fresh = castWith({ connected: true, tvKinds: [...TV_KINDS] })
    renderHook(() => useCastLists('u1', true))
    expect(fresh).toHaveBeenCalledWith({ twitchLive: [{ login: 'vio', name: 'vio', game: null, logo: null }], youtube: [] })
  })

  it('sends again when the follows change', () => {
    follows([follow('vio', { isLive: true })])
    const sendLists = castWith({ connected: true, tvKinds: [...TV_KINDS] })
    const { rerender } = renderHook(() => useCastLists('u1', true))
    follows([follow('vio', { isLive: true }), follow('denims', { isLive: true })])
    rerender()
    expect(sendLists).toHaveBeenCalledTimes(2)
  })

  it('reads the queue again when Catch up saves it in another tab', () => {
    follows([])
    castWith({ connected: true, tvKinds: [...TV_KINDS] })
    renderHook(() => useCastLists(null, true))
    const before = vi.mocked(readQueueSnapshot).mock.calls.length
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'prism_catchup_queue' }))
    })
    expect(vi.mocked(readQueueSnapshot).mock.calls.length).toBeGreaterThan(before)
  })

  it('sends nothing while the account may not go to the TV, and takes back what the sender kept for the next one', () => {
    follows([follow('vio', { isLive: true })])
    const sendLists = castWith({ connected: true, tvKinds: [...TV_KINDS] })
    const { rerender } = renderHook(({ share }) => useCastLists('u1', share), { initialProps: { share: false } })
    expect(sendLists.mock.calls).toEqual([[null]])
    rerender({ share: true })
    expect(sendLists).toHaveBeenLastCalledWith({ twitchLive: [{ login: 'vio', name: 'vio', game: null, logo: null }], youtube: [] })
    rerender({ share: false })
    expect(sendLists).toHaveBeenLastCalledWith(null)
  })

  describe('a YouTube video the TV plays', () => {
    const BUNNY = { id: 'aqz-KE-bpKQ', title: 'Big Buck Bunny', thumbnail: '' }
    const onTv = (view: Partial<CastApi> = {}) => castWith({ connected: true, tvKinds: [...TV_KINDS], now: tvNow('aqz-KE-bpKQ', 'Big Buck Bunny', 'playing', { kind: 'youtube' }), ...view })
    const sentHere = (videoId: string): Partial<CastApi> => ({ sent: { kind: 'youtube', videoId, name: 'Big Buck Bunny', live: false, logo: null, at: 0 } })
    beforeEach(() => {
      vi.useFakeTimers()
      follows([])
    })
    afterEach(() => {
      vi.mocked(readQueueSnapshot).mockReturnValue([])
    })

    it('counts as watched when this page put it on, account or not', () => {
      onTv(sentHere('aqz-KE-bpKQ'))
      renderHook(() => useCastLists(null, false))
      vi.advanceTimersByTime(30_000)
      expect(recordWatched).toHaveBeenCalledWith('aqz-KE-bpKQ')
    })

    it('counts when the TV took it from the queue this browser shares', () => {
      onTv(sentHere('dQw4w9WgXcQ'))
      vi.mocked(readQueueSnapshot).mockReturnValue([BUNNY])
      renderHook(() => useCastLists(null, true))
      vi.advanceTimersByTime(30_000)
      expect(recordWatched).toHaveBeenCalledWith('aqz-KE-bpKQ')
    })

    it('does not when it is somebody else’s: not put on here, and not from a queue shared with the TV', () => {
      onTv()
      vi.mocked(readQueueSnapshot).mockReturnValue([BUNNY])
      renderHook(() => useCastLists(null, false))
      vi.advanceTimersByTime(60_000)
      vi.mocked(readQueueSnapshot).mockReturnValue([])
      renderHook(() => useCastLists(null, true))
      vi.advanceTimersByTime(60_000)
      expect(recordWatched).not.toHaveBeenCalled()
    })
  })

  it('records a YouTube video the TV has played for 30 s as watched, once', () => {
    vi.useFakeTimers()
    follows([])
    castWith({ connected: true, tvKinds: [...TV_KINDS], now: tvNow('aqz-KE-bpKQ', 'Big Buck Bunny', 'playing', { kind: 'youtube' }), sent: { kind: 'youtube', videoId: 'aqz-KE-bpKQ', name: 'Big Buck Bunny', live: false, logo: null, at: 0 } })
    const { rerender } = renderHook(() => useCastLists(null, true))
    vi.advanceTimersByTime(29_999)
    expect(recordWatched).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    rerender()
    vi.advanceTimersByTime(60_000)
    expect(recordWatched).toHaveBeenCalledTimes(1)
    expect(recordWatched).toHaveBeenCalledWith('aqz-KE-bpKQ')
  })
})
