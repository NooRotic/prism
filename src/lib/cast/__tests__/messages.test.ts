import { channelId, contentType, fromEntry, isEmbed, MAX_LIST, parseCaps, parseChannel, parseContext, parseLoadData, parseNow, parseToTv, safeLogo, TV_KINDS, type ListsMessage } from '../messages'

const NOW = { v: 1, type: 'now', id: 'abc123', name: 'News One', state: 'playing' }
const CONTEXT = { v: 1, type: 'context', favorites: ['a', 'b'] }
const LOAD = { v: 1, id: 'abc123', kind: 'hls', live: true, favorites: ['a'], group: 'News' }

describe('parseNow', () => {
  it('reads an object and a JSON string', () => {
    expect(parseNow(NOW)).toMatchObject(NOW)
    expect(parseNow(JSON.stringify(NOW))).toMatchObject(NOW)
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

describe('the phase 2 messages', () => {
  const tw = (i: number) => ({ login: `user_${i}`, name: `U${i}`, game: null, logo: null })

  it('reads a phase 1 TV\'s now as an HLS one, with nothing new', () => {
    expect(parseNow({ v: 1, type: 'now', id: 'news', name: 'News', state: 'playing' })).toEqual({
      v: 1, type: 'now', id: 'news', name: 'News', state: 'playing', kind: 'hls', login: null, reason: null, surf: null, quality: null, at: null, duration: null, ui: null,
    })
  })

  it('reads the kind, a VOD\'s login, the reason, what Up / Down go through, the quality and the position', () => {
    expect(parseNow({ v: 1, type: 'now', kind: 'twitch-vod', id: '2231234567', login: 'vio', name: 'last night', state: 'playing', surf: { list: 'twitch-live', name: 'Twitch Live', count: 3 }, quality: '1080p60', at: 125.5, duration: 3600 }))
      .toMatchObject({ kind: 'twitch-vod', id: '2231234567', login: 'vio', surf: { list: 'twitch-live', name: 'Twitch Live', count: 3 }, quality: '1080p60', at: 125.5, duration: 3600 })
  })

  it('reads an unknown reason as none, and keeps the rest of the message', () => {
    expect(parseNow({ v: 1, type: 'now', kind: 'twitch', id: 'vio', name: 'vio', state: 'failed', reason: 'mature' })).toMatchObject({ kind: 'twitch', state: 'failed', reason: null })
    expect(parseNow({ v: 1, type: 'now', kind: 'twitch', id: 'vio', name: 'vio', state: 'failed', reason: 'offline' })).toMatchObject({ reason: 'offline' })
  })

  it('refuses a now of a kind it does not know', () => {
    expect(parseNow({ v: 1, type: 'now', kind: 'kick', id: 'x', name: 'x', state: 'playing' })).toBeNull()
  })

  it('caps each list at 200, drops bad entries and duplicates', () => {
    const m = parseToTv({ v: 1, type: 'lists', twitchLive: [...Array.from({ length: 250 }, (_, i) => tw(i)), { login: 'BAD LOGIN', name: 'x' }, tw(1)] }) as ListsMessage
    expect(m.twitchLive).toHaveLength(MAX_LIST)
    expect(new Set(m.twitchLive!.map((e) => e.login)).size).toBe(MAX_LIST)
  })

  it('leaves out a list that is missing or empty, so a signed-out sender cannot wipe the TV\'s', () => {
    const m = parseToTv({ v: 1, type: 'lists', twitchLive: [], youtube: [{ videoId: 'aqz-KE-bpKQ', name: 'b', live: false, logo: null }] }) as ListsMessage
    expect(m.twitchLive).toBeUndefined()
    expect(m.youtube).toEqual([{ videoId: 'aqz-KE-bpKQ', name: 'b', live: false, logo: null }])
    expect(parseToTv({ v: 1, type: 'lists' })).toBeNull()
    expect(parseToTv({ v: 1, type: 'lists', twitchLive: [{ login: 'BAD LOGIN', name: 'x' }] })).toBeNull()
  })

  it('takes the keys, controls and watches it knows, and nothing else', () => {
    expect(parseToTv({ v: 1, type: 'key', key: 'guide' })).toEqual({ v: 1, type: 'key', key: 'guide' })
    expect(parseToTv({ v: 1, type: 'key', key: 'ArrowUp' })).toBeNull()
    expect(parseToTv({ v: 1, type: 'control', action: 'seek', value: 90 })).toEqual({ v: 1, type: 'control', action: 'seek', value: 90 })
    expect(parseToTv({ v: 1, type: 'control', action: 'pause', value: 7 })).toEqual({ v: 1, type: 'control', action: 'pause' })
    expect(parseToTv({ v: 1, type: 'control', action: 'seek', value: -1 })).toBeNull()
    expect(parseToTv({ v: 1, type: 'control', action: 'volume', value: 0.5 })).toBeNull()
    expect(parseToTv({ v: 1, type: 'watch', channel: { kind: 'twitch', login: 'vio', name: 'vio', logo: null } })).toEqual({ v: 1, type: 'watch', channel: { kind: 'twitch', login: 'vio', name: 'vio', logo: null } })
    expect(parseToTv({ v: 1, type: 'watch', channel: { kind: 'hls', url: 'https://x' } })).toBeNull()
    expect(parseToTv({ v: 2, type: 'key', key: 'up' })).toBeNull()
    expect(parseToTv(JSON.stringify({ v: 1, type: 'context', favorites: ['a'] }))).toEqual({ v: 1, type: 'context', favorites: ['a'] })
  })

  it('reads caps, keeping only the kinds it knows', () => {
    expect(parseCaps({ v: 1, type: 'caps', tv: 2, kinds: ['hls', 'twitch', 'kick'] })).toEqual({ v: 1, type: 'caps', tv: 2, kinds: ['hls', 'twitch'] })
    expect(parseCaps({ v: 1, type: 'caps', kinds: ['hls'] })).toBeNull()
    expect(TV_KINDS).toEqual(['hls', 'dash', 'twitch', 'twitch-vod', 'youtube'])
  })
})

describe('chapters and what is open on the TV', () => {
  const YT = { kind: 'youtube', videoId: 'aqz-KE-bpKQ', name: 'Big Buck Bunny', live: false, logo: null, at: 0 }

  it('keeps markers on a YouTube watch and caps them', () => {
    const markers = Array.from({ length: 150 }, (_, i) => ({ at: i * 20, title: `part ${i}` }))
    const channel = parseChannel({ ...YT, markers })
    expect(channel && 'markers' in channel ? channel.markers : null).toHaveLength(100)
  })

  it('drops a marker with a bad time or no title, and cuts a long title', () => {
    const channel = parseChannel({ ...YT, markers: [{ at: 0, title: 'Start' }, { at: -5, title: 'Before' }, { at: 'soon', title: 'Text' }, { at: 60, title: '  ' }, { at: 90, title: 'y'.repeat(150) }] })
    expect(channel && 'markers' in channel ? channel.markers : null).toEqual([{ at: 0, title: 'Start' }, { at: 90, title: 'y'.repeat(100) }])
  })

  it('keeps markers on a Twitch recording, and leaves them out when there are none', () => {
    const vod = parseChannel({ kind: 'twitch-vod', videoId: '2231234567', name: 'Last night', login: 'vio', at: 0, markers: [{ at: 0, title: 'Start' }] })
    expect(vod).toMatchObject({ markers: [{ at: 0, title: 'Start' }] })
    expect(parseChannel(YT)).not.toHaveProperty('markers')
    expect(parseChannel({ ...YT, markers: 'lots' })).not.toHaveProperty('markers')
  })

  it('reads what is open on the TV, and a phase 1 TV as nothing', () => {
    expect(parseNow({ ...NOW, ui: 'bar' })?.ui).toBe('bar')
    expect(parseNow({ ...NOW, ui: 'guide' })?.ui).toBe('guide')
    expect(parseNow({ ...NOW, ui: 'menu' })?.ui).toBeNull()
    expect(parseNow(NOW)?.ui).toBeNull()
  })
})

describe('the Twitch sign-in', () => {
  const TOKEN = 'abcdefghij0123456789abcdefghij'

  it('takes a token of 20 to 64 letters and digits, or null', () => {
    expect(parseToTv({ v: 1, type: 'twitch-sign-in', token: TOKEN })).toEqual({ v: 1, type: 'twitch-sign-in', token: TOKEN })
    expect(parseToTv({ v: 1, type: 'twitch-sign-in', token: null })).toEqual({ v: 1, type: 'twitch-sign-in', token: null })
    expect(parseToTv(JSON.stringify({ v: 1, type: 'twitch-sign-in', token: 'A1'.repeat(32) }))).toMatchObject({ token: 'A1'.repeat(32) })
  })

  it('ignores anything else', () => {
    for (const token of ['a'.repeat(19), 'a'.repeat(65), 'abcdefghij-0123456789', 'abcdefghij 0123456789', 42, undefined, {}]) {
      expect(parseToTv({ v: 1, type: 'twitch-sign-in', token })).toBeNull()
    }
    expect(parseToTv({ v: 1, type: 'twitch-sign-in' })).toBeNull()
    expect(parseToTv({ v: 2, type: 'twitch-sign-in', token: TOKEN })).toBeNull()
  })
})

describe('forget', () => {
  it('carries the browser that asks, as the account and the lists do: only a well-formed one', () => {
    const browser = '0123456789abcdef0123456789abcdef'
    const youtube = [{ videoId: 'aqz-KE-bpKQ', name: 'Big Buck Bunny', live: false, logo: null }]
    const sent = [{ v: 1, type: 'forget' }, { v: 1, type: 'twitch-sign-in', token: null }, { v: 1, type: 'lists', youtube }]
    for (const message of sent) {
      expect(parseToTv({ ...message, browser })).toEqual({ ...message, browser })
      for (const bad of ['', 'abc', 'a'.repeat(65), '<b>0123456789abcdef</b>', 42, null]) expect(parseToTv({ ...message, browser: bad })).toEqual(message)
    }
  })

  it('leaves out anything else sent with it', () => {
    expect(parseToTv({ v: 1, type: 'forget', token: 'abcdefghij0123456789abcdefghij' })).toEqual({ v: 1, type: 'forget' })
    expect(parseToTv({ v: 2, type: 'forget' })).toBeNull()
  })

  it('is one of the messages a TV can say it takes', () => {
    expect(parseCaps({ v: 1, type: 'caps', tv: 2, kinds: ['hls'], accepts: ['twitch-sign-in', 'forget'] })?.accepts).toEqual(['twitch-sign-in', 'forget'])
  })
})

describe('caps.accepts', () => {
  it('keeps only the messages PRISM knows', () => {
    expect(parseCaps({ v: 1, type: 'caps', tv: 2, kinds: ['hls'], accepts: ['twitch-sign-in', 'other', 7] })).toEqual({ v: 1, type: 'caps', tv: 2, kinds: ['hls'], accepts: ['twitch-sign-in'] })
  })

  it('is left out for a TV that does not say, which still parses', () => {
    const caps = parseCaps({ v: 1, type: 'caps', tv: 2, kinds: ['hls'] })
    expect(caps).toEqual({ v: 1, type: 'caps', tv: 2, kinds: ['hls'] })
    expect(caps).not.toHaveProperty('accepts')
    expect(parseCaps({ v: 1, type: 'caps', tv: 2, kinds: ['hls'], accepts: 'twitch-sign-in' })).not.toHaveProperty('accepts')
  })
})
