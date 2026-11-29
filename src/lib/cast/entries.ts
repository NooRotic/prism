import type { StreamEntry } from '../streamsApi'
import { fromEntry, type CastChannel, type TwitchListEntry, type YoutubeListEntry } from './messages'

/** One row of the TV's guide, of any kind. */
export interface TvEntry {
  /** The stream's id for HLS / DASH (as in phase 1); 'twitch:<login>', 'twitch-vod:<id>', 'youtube:<id>' otherwise. */
  id: string
  name: string
  logo: string | null
  /** Twitch's game; null for the rest. */
  detail: string | null
  channel: CastChannel
  /** The list row for HLS / DASH (flag, groups); null for Twitch and YouTube. */
  stream: StreamEntry | null
}

/** The guide row id of a channel: its stream id, or the kind and its id. A pasted stream has none. */
export function entryId(channel: CastChannel): string | null {
  if (channel.kind === 'twitch') return `twitch:${channel.login}`
  if (channel.kind === 'twitch-vod') return `twitch-vod:${channel.videoId}`
  if (channel.kind === 'youtube') return `youtube:${channel.videoId}`
  return channel.id
}

export function fromStreamEntry(entry: StreamEntry): TvEntry {
  const channel = fromEntry(entry)
  return { id: entry.id, name: entry.name, logo: channel.logo, detail: null, channel, stream: entry }
}

export function fromTwitchList(item: TwitchListEntry): TvEntry {
  return {
    id: `twitch:${item.login}`,
    name: item.name,
    logo: item.logo,
    detail: item.game,
    stream: null,
    channel: { kind: 'twitch', login: item.login, name: item.name, logo: item.logo },
  }
}

export function fromYoutubeList(item: YoutubeListEntry): TvEntry {
  return {
    id: `youtube:${item.videoId}`,
    name: item.name,
    logo: item.logo,
    detail: null,
    stream: null,
    channel: { kind: 'youtube', videoId: item.videoId, name: item.name, live: item.live, logo: item.logo, at: 0 },
  }
}
