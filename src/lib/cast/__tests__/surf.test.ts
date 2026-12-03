import type { StreamEntry, StreamSnapshot } from '../../streamsApi'
import { fromEntry } from '../messages'
import { guideGroups, guideKeyFor, NO_LISTS, step, surfFor, surfList } from '../surf'

const entry = (id: string, groups: number[]): StreamEntry => ({ id, name: id.toUpperCase(), groups, country: null, logo: null, kind: 'hls', pinned: false, state: 'working', url: `https://h.test/${id}.m3u8` })
const A = entry('a', [0])
const B = entry('b', [1])
const C = entry('c', [0, 1])
const LIST: StreamSnapshot = { generated: '', defaultId: null, groups: ['News', 'Sports', 'Empty'], streams: [A, B, C] }
const ids = (list: { id: string }[]) => list.map((s) => s.id)

describe('surfList', () => {
  it('is the favorites, in the order of the list', () => {
    expect(ids(surfList(LIST, ['c', 'a'], 'Sports'))).toEqual(['a', 'c'])
  })

  it('skips a favorite that has left the list', () => {
    expect(ids(surfList(LIST, ['gone', 'b', 'c'], null))).toEqual(['b', 'c'])
  })

  it('is never a single channel while there are others: Up and Down would go nowhere', () => {
    expect(ids(surfList(LIST, ['b'], null))).toEqual(['a', 'b', 'c'])
    expect(ids(surfList(LIST, ['gone', 'b'], 'News'))).toEqual(['a', 'c'])
    const one: StreamSnapshot = { ...LIST, groups: [...LIST.groups, 'Just one'], streams: [A, B, entry('d', [3])] }
    expect(ids(surfList(one, [], 'Just one'))).toEqual(['a', 'b', 'd'])
    expect(ids(surfList({ ...LIST, streams: [A] }, ['a'], 'News'))).toEqual(['a'])
  })

  it('is the group when no favorite is left, and everything when there is no such group', () => {
    expect(ids(surfList(LIST, ['gone'], 'Sports'))).toEqual(['b', 'c'])
    expect(ids(surfList(LIST, [], 'Gone group'))).toEqual(['a', 'b', 'c'])
    expect(ids(surfList(LIST, [], 'Empty'))).toEqual(['a', 'b', 'c'])
    expect(ids(surfList(LIST, [], null))).toEqual(['a', 'b', 'c'])
  })

  it('is empty without a list', () => {
    expect(surfList(null, ['a'], 'News')).toEqual([])
  })
})

describe('step', () => {
  it('moves and wraps at both ends', () => {
    expect(step([A, B, C], 'a', 1)).toBe(B)
    expect(step([A, B, C], 'c', 1)).toBe(A)
    expect(step([A, B, C], 'a', -1)).toBe(C)
    expect(step([A, B, C], 'b', 3)).toBe(B)
    expect(step([A, B, C], 'b', -4)).toBe(A)
  })

  it('starts at an end when the current channel is not in the list', () => {
    expect(step([A, B, C], 'zzz', 1)).toBe(A)
    expect(step([A, B, C], null, -1)).toBe(C)
  })

  it('has nowhere to go in an empty list', () => {
    expect(step([], 'a', 1)).toBeNull()
  })
})

describe('guideGroups', () => {
  it('is Favorites, All and the list’s groups, leaving empty ones out', () => {
    const groups = guideGroups(LIST, ['b', 'gone'])
    expect(groups.map((g) => [g.key, g.label, ids(g.entries)])).toEqual([
      ['favorites', 'Favorites', ['b']],
      ['all', 'All', ['a', 'b', 'c']],
      ['group:News', 'News', ['a', 'c']],
      ['group:Sports', 'Sports', ['b', 'c']],
    ])
    expect(guideGroups(LIST, []).map((g) => g.key)[0]).toBe('all')
  })

  it('is empty without a list', () => {
    expect(guideGroups(null, ['a'])).toEqual([])
  })
})

describe('surfing within the playing kind', () => {
  const tw = (login: string) => ({ login, name: login, game: null, logo: null })
  const yt = (videoId: string) => ({ videoId, name: videoId, live: false, logo: null })
  const TWITCH = (login: string) => ({ kind: 'twitch' as const, login, name: login, logo: null })
  const VOD = (videoId: string) => ({ kind: 'twitch-vod' as const, videoId, name: videoId, login: null, at: 0 })
  const YT = (videoId: string) => ({ kind: 'youtube' as const, videoId, name: videoId, live: false, logo: null, at: 0 })
  const HLS = (id: string) => ({ id, name: id, url: `https://h.test/${id}.m3u8`, kind: 'hls' as const, live: true, logo: null })
  const PUSHED = { twitchLive: [tw('audrareins'), tw('denims'), tw('vio')], youtube: [yt('aqz-KE-bpKQ'), yt('M7lc1UVf-VE')] }

  it('surfs Twitch Live on a Twitch channel or VOD, YouTube on a video, and phase 1\'s list on a stream', () => {
    expect(surfFor(TWITCH('denims'), LIST, [], null, PUSHED)).toMatchObject({ key: 'twitch-live', name: 'Twitch Live' })
    expect(surfFor(TWITCH('denims'), LIST, [], null, PUSHED).entries.map((e) => e.id)).toEqual(['twitch:audrareins', 'twitch:denims', 'twitch:vio'])
    expect(surfFor(VOD('2231234567'), LIST, [], null, PUSHED).key).toBe('twitch-live')
    expect(surfFor(YT('aqz-KE-bpKQ'), LIST, [], null, PUSHED)).toMatchObject({ key: 'youtube', name: 'YouTube' })
    expect(surfFor(HLS('a'), LIST, ['c', 'a'], null, PUSHED)).toMatchObject({ key: 'favorites', name: 'Favorites' })
    expect(surfFor(HLS('a'), LIST, [], 'Sports', PUSHED)).toMatchObject({ key: 'group', name: 'Sports' })
    expect(surfFor(null, LIST, [], null, PUSHED)).toMatchObject({ key: 'all', name: 'All' })
  })

  it('falls back to the stream list when a kind\'s list holds fewer than two', () => {
    expect(surfFor(TWITCH('vio'), LIST, [], null, { twitchLive: [tw('vio')], youtube: [] }).key).toBe('all')
    expect(surfFor(YT('aqz-KE-bpKQ'), LIST, [], null, NO_LISTS).key).toBe('all')
  })

  it('orders the guide Favorites, Twitch Live, YouTube, All, then the list\'s groups, leaving empty ones out', () => {
    expect(guideGroups(LIST, ['a'], { twitchLive: [tw('vio')], youtube: [] }).map((g) => g.key)).toEqual(['favorites', 'twitch-live', 'all', 'group:News', 'group:Sports'])
    expect(guideGroups(LIST, [], PUSHED).map((g) => g.label)).toEqual(['Twitch Live', 'YouTube', 'All', 'News', 'Sports'])
  })
})

describe('guideKeyFor', () => {
  const twitch = { kind: 'twitch' as const, login: 'vio', name: 'Vio', logo: null }

  it('is Twitch Live for a Twitch channel, even when Up and Down fell back to the streams', () => {
    expect(guideKeyFor(twitch, surfFor(twitch, LIST, [], null, NO_LISTS))).toBe('twitch-live')
    expect(guideKeyFor({ kind: 'twitch-vod', login: 'vio', videoId: '1234567', name: 'Vio', at: 0 }, surfFor(null, LIST, [], null, NO_LISTS))).toBe('twitch-live')
  })

  it('is YouTube for a video, and the guide’s key of the stream’s own list for the rest', () => {
    expect(guideKeyFor({ kind: 'youtube', videoId: 'abcdefghijk', name: 'V', logo: null, live: false, at: 0 }, surfFor(null, LIST, [], null, NO_LISTS))).toBe('youtube')
    const stream = fromEntry(A)
    expect(guideKeyFor(stream, { key: 'group', name: 'News', entries: [] })).toBe('group:News')
    expect(guideKeyFor(stream, { key: 'all', name: 'All', entries: [] })).toBe('all')
  })
})
