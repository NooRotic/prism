import { channelId, contentType, fromEntry, isEmbed, parseChannel, parseContext, parseLoadData, parseNow, safeLogo } from '../messages'

const NOW = { v: 1, type: 'now', id: 'abc123', name: 'News One', state: 'playing' }
const CONTEXT = { v: 1, type: 'context', favorites: ['a', 'b'] }
const LOAD = { v: 1, id: 'abc123', kind: 'hls', live: true, favorites: ['a'], group: 'News' }

describe('parseNow', () => {
  it('reads an object and a JSON string', () => {
    expect(parseNow(NOW)).toEqual(NOW)
    expect(parseNow(JSON.stringify(NOW))).toEqual(NOW)
  })

  it('reads a channel with no id', () => {
    expect(parseNow({ ...NOW, id: null })?.id).toBeNull()
  })

  it.each([
    ['another version', { ...NOW, v: 2 }],
    ['another type', { ...NOW, type: 'context' }],
    ['a bad id', { ...NOW, id: 'a b' }],
    ['an unknown state', { ...NOW, state: 'dancing' }],
    ['no name', { v: 1, type: 'now', id: 'a', state: 'idle' }],
    ['text that is not JSON', '{oops'],
    ['null', null],
    ['a list', [NOW]],
  ])('refuses %s', (_what, raw) => {
    expect(parseNow(raw)).toBeNull()
  })
})

describe('parseContext', () => {
  it('reads favorites, dropping bad and repeated ids', () => {
    expect(parseContext(CONTEXT)).toEqual(CONTEXT)
    expect(parseContext({ ...CONTEXT, favorites: ['a', 'x y', 5, 'a', 'b'] })?.favorites).toEqual(['a', 'b'])
  })

  it('keeps at most 1000', () => {
    const many = Array.from({ length: 1500 }, (_, i) => `s${i}`)
    expect(parseContext({ ...CONTEXT, favorites: many })?.favorites).toHaveLength(1000)
  })

  it.each([{ ...CONTEXT, v: 2 }, { ...CONTEXT, type: 'now' }, { v: 1, type: 'context' }, { ...CONTEXT, favorites: 'a' }, undefined])('refuses %j', (raw) => {
    expect(parseContext(raw)).toBeNull()
  })
})

describe('parseLoadData', () => {
  it('reads what a load carries', () => {
    expect(parseLoadData(LOAD)).toEqual(LOAD)
    expect(parseLoadData({ ...LOAD, id: null, group: null, kind: 'dash', live: false })).toEqual({ ...LOAD, id: null, group: null, kind: 'dash', live: false })
  })

  it.each([{ ...LOAD, v: 2 }, { ...LOAD, kind: 'mp4' }, { ...LOAD, live: 'yes' }, { ...LOAD, id: 'a b' }, { ...LOAD, group: 4 }, { ...LOAD, favorites: null }, null])('refuses %j', (raw) => {
    expect(parseLoadData(raw)).toBeNull()
  })
})

it('names the content types', () => {
  expect(contentType('hls')).toBe('application/x-mpegurl')
  expect(contentType('dash')).toBe('application/dash+xml')
})

it('makes a live stream of a listed one, with PRISM’s copy of its picture', () => {
  const entry = { id: 'a', name: 'A', groups: [0], country: null, logo: null, kind: 'dash' as const, pinned: false, state: 'working' as const, url: 'https://h.test/a.mpd' }
  expect(fromEntry(entry)).toEqual({ id: 'a', name: 'A', url: 'https://h.test/a.mpd', kind: 'dash', live: true, logo: null })
})

describe('channels of every kind', () => {
  it('takes a Twitch channel, a VOD and a YouTube video', () => {
    expect(parseChannel({ kind: 'twitch', login: 'audrareins', name: 'AudraReins', logo: null })).toEqual({ kind: 'twitch', login: 'audrareins', name: 'AudraReins', logo: null })
    expect(parseChannel({ kind: 'twitch-vod', videoId: '2231234567', name: 'last night', login: 'vio', at: 125 })).toEqual({ kind: 'twitch-vod', videoId: '2231234567', name: 'last night', login: 'vio', at: 125 })
    expect(parseChannel({ kind: 'youtube', videoId: 'aqz-KE-bpKQ', name: 'Big Buck Bunny', live: false, logo: null, at: 0 })).toEqual({ kind: 'youtube', videoId: 'aqz-KE-bpKQ', name: 'Big Buck Bunny', live: false, logo: null, at: 0 })
  })

  it('refuses ids that break their pattern, long names and stream addresses', () => {
    expect(parseChannel({ kind: 'twitch', login: 'Audra Reins', name: 'x', logo: null })).toBeNull()
    expect(parseChannel({ kind: 'twitch-vod', videoId: '12', name: 'x', login: null, at: 0 })).toBeNull()
    expect(parseChannel({ kind: 'youtube', videoId: 'short', name: 'x', live: false, logo: null, at: 0 })).toBeNull()
    expect(parseChannel({ kind: 'hls', url: 'https://a.example/b.m3u8' })).toBeNull()
    expect(parseChannel({ kind: 'twitch', login: 'vio', name: 'x'.repeat(101), logo: null })).toBeNull()
    expect(parseChannel({ kind: 'twitch', login: 'vio', name: '   ', logo: null })).toBeNull()
  })

  it('reads a missing or bad position as the start, and a bad logo as none', () => {
    expect(parseChannel({ kind: 'twitch-vod', videoId: '2231234567', name: 'v', login: null, at: -5 })).toMatchObject({ at: 0 })
    expect(parseChannel({ kind: 'youtube', videoId: 'aqz-KE-bpKQ', name: 'b', live: true, logo: 'https://evil.example/a.jpg' })).toMatchObject({ at: 0, logo: null })
  })

  it('keeps a logo only from Twitch and YouTube image hosts over https', () => {
    expect(safeLogo('https://static-cdn.jtvnw.net/a.jpg')).toBe('https://static-cdn.jtvnw.net/a.jpg')
    expect(safeLogo('https://i.ytimg.com/vi/x/hq.jpg')).toBe('https://i.ytimg.com/vi/x/hq.jpg')
    expect(safeLogo('https://yt3.ggpht.com/a.jpg')).toBe('https://yt3.ggpht.com/a.jpg')
    expect(safeLogo('http://i.ytimg.com/a.jpg')).toBeNull()
    expect(safeLogo('https://evil.example/a.jpg')).toBeNull()
    expect(safeLogo(42)).toBeNull()
  })

  it('names a channel by its stream id, login or video id, and tells embeds apart', () => {
    expect(channelId({ kind: 'twitch', login: 'vio', name: 'vio', logo: null })).toBe('vio')
    expect(channelId({ kind: 'youtube', videoId: 'aqz-KE-bpKQ', name: 'b', live: false, logo: null, at: 0 })).toBe('aqz-KE-bpKQ')
    expect(channelId({ id: null, name: 'pasted', url: 'https://a/b.m3u8', kind: 'hls', live: true, logo: null })).toBeNull()
    expect(isEmbed({ kind: 'twitch', login: 'vio', name: 'vio', logo: null })).toBe(true)
    expect(isEmbed({ id: 'news', name: 'News', url: 'https://a/b.m3u8', kind: 'hls', live: true, logo: null })).toBe(false)
  })
})
