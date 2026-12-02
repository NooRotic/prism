import type { StreamEntry } from '../../streamsApi'
import { entryId, fromStreamEntry, fromTwitchList, fromYoutubeList } from '../entries'

const STREAM: StreamEntry = { id: 'news', name: 'News One', groups: [0], country: 'us', logo: null, kind: 'hls', pinned: false, state: 'working', url: 'https://a.example/news.m3u8' }

describe('guide entries', () => {
  it('gives every kind its own row id, and HLS rows keep the stream id', () => {
    expect(entryId({ kind: 'twitch', login: 'vio', name: 'vio', logo: null })).toBe('twitch:vio')
    expect(entryId({ kind: 'twitch-vod', videoId: '2231234567', name: 'v', login: 'vio', at: 0 })).toBe('twitch-vod:2231234567')
    expect(entryId({ kind: 'youtube', videoId: 'aqz-KE-bpKQ', name: 'b', live: false, logo: null, at: 0 })).toBe('youtube:aqz-KE-bpKQ')
    expect(fromStreamEntry(STREAM).id).toBe('news')
  })

  it('makes a row from a stream, keeping the list row', () => {
    const entry = fromStreamEntry(STREAM)
    expect(entry).toMatchObject({ id: 'news', name: 'News One', detail: null, stream: STREAM })
    expect(entry.channel).toMatchObject({ kind: 'hls', id: 'news', url: STREAM.url })
  })

  it('makes a row from a Twitch follow, with its game', () => {
    expect(fromTwitchList({ login: 'vio', name: 'Vio', game: 'Just Chatting', logo: null })).toEqual({
      id: 'twitch:vio', name: 'Vio', logo: null, detail: 'Just Chatting', stream: null, channel: { kind: 'twitch', login: 'vio', name: 'Vio', logo: null },
    })
  })

  it('makes a row from a YouTube video, from its start', () => {
    expect(fromYoutubeList({ videoId: 'aqz-KE-bpKQ', name: 'Big Buck Bunny', live: false, logo: 'https://i.ytimg.com/vi/aqz-KE-bpKQ/mq.jpg' })).toEqual({
      id: 'youtube:aqz-KE-bpKQ', name: 'Big Buck Bunny', logo: 'https://i.ytimg.com/vi/aqz-KE-bpKQ/mq.jpg', detail: null, stream: null,
      channel: { kind: 'youtube', videoId: 'aqz-KE-bpKQ', name: 'Big Buck Bunny', live: false, logo: 'https://i.ytimg.com/vi/aqz-KE-bpKQ/mq.jpg', at: 0 },
    })
  })
})
