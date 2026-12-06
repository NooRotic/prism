import type { StreamEntry, StreamSnapshot } from '../streamsApi'
import { fromStreamEntry, fromTwitchList, fromYoutubeList, type TvEntry } from './entries'
import type { CastChannel, SurfListKey, TwitchListEntry, YoutubeListEntry } from './messages'

export interface GuideGroup {
  /** What the group is, not where it is: the list can change while the guide is open. */
  key: string
  label: string
  entries: TvEntry[]
}

/** The lists the computer sends for Twitch and YouTube. */
export interface PushedLists {
  twitchLive: TwitchListEntry[]
  youtube: YoutubeListEntry[]
}

export const NO_LISTS: PushedLists = { twitchLive: [], youtube: [] }

/** What Up and Down move through, and what to call it. */
export interface SurfList {
  key: SurfListKey
  name: string
  entries: TvEntry[]
}

const inFavorites = (list: StreamSnapshot, favorites: readonly string[]): StreamEntry[] => {
  const wanted = new Set(favorites)
  return list.streams.filter((stream) => wanted.has(stream.id))
}

/** One channel is nothing to move through. */
const isChoice = (items: readonly unknown[]): boolean => items.length > 1

/**
 * What Up and Down move through among the streams: the viewer's favorites that are still in the list; with fewer than two,
 * the group they cast from; with fewer than two of those either, everything. Always in the list's own order.
 */
export function surfList(list: StreamSnapshot | null, favorites: readonly string[], group: string | null): StreamEntry[] {
  return streamSurf(list, favorites, group).streams
}

function streamSurf(list: StreamSnapshot | null, favorites: readonly string[], group: string | null): { key: SurfListKey; name: string; streams: StreamEntry[] } {
  if (list === null) return { key: 'all', name: 'All', streams: [] }
  const starred = inFavorites(list, favorites)
  if (isChoice(starred)) return { key: 'favorites', name: 'Favorites', streams: starred }
  const index = group === null ? -1 : list.groups.indexOf(group)
  const grouped = index === -1 ? [] : list.streams.filter((stream) => stream.groups.includes(index))
  if (isChoice(grouped) && group !== null) return { key: 'group', name: group, streams: grouped }
  return { key: 'all', name: 'All', streams: list.streams }
}

/**
 * What Up and Down move through for what is playing: Twitch Live for a Twitch channel or recording, the YouTube list for a
 * video, the streams for the rest. They never cross into another kind; a kind's list with fewer than two falls back to the
 * streams.
 */
export function surfFor(playing: CastChannel | null, list: StreamSnapshot | null, favorites: readonly string[], group: string | null, pushed: PushedLists): SurfList {
  const kind = playing?.kind
  if ((kind === 'twitch' || kind === 'twitch-vod') && isChoice(pushed.twitchLive)) {
    return { key: 'twitch-live', name: 'Twitch Live', entries: pushed.twitchLive.map(fromTwitchList) }
  }
  if (kind === 'youtube' && isChoice(pushed.youtube)) return { key: 'youtube', name: 'YouTube', entries: pushed.youtube.map(fromYoutubeList) }
  const streams = streamSurf(list, favorites, group)
  return { key: streams.key, name: streams.name, entries: streams.streams.map(fromStreamEntry) }
}

/**
 * The guide group a channel belongs to: Twitch Live for Twitch (even when Up and Down fell back to the streams), YouTube for
 * a video, and for a stream the group of what Up and Down go through.
 */
export function guideKeyFor(channel: CastChannel, surf: SurfList): string {
  if (channel.kind === 'twitch' || channel.kind === 'twitch-vod') return 'twitch-live'
  if (channel.kind === 'youtube') return 'youtube'
  return surf.key === 'group' ? `group:${surf.name}` : surf.key
}

/** The channel `by` places on from the current one, round both ends. A current one that is not in the list starts at an end. */
export function step<T extends { id: string }>(list: T[], currentId: string | null, by: number): T | null {
  if (list.length === 0) return null
  const at = currentId === null ? -1 : list.findIndex((item) => item.id === currentId)
  if (at === -1) return by > 0 ? list[0] : list[list.length - 1]
  return list[(((at + by) % list.length) + list.length) % list.length]
}

/** The guide's groups: Favorites, Twitch Live, YouTube, All, then the list's own. Empty ones are left out. */
export function guideGroups(list: StreamSnapshot | null, favorites: readonly string[], pushed: PushedLists = NO_LISTS): GuideGroup[] {
  const groups: GuideGroup[] = [
    { key: 'favorites', label: 'Favorites', entries: list === null ? [] : inFavorites(list, favorites).map(fromStreamEntry) },
    { key: 'twitch-live', label: 'Twitch Live', entries: pushed.twitchLive.map(fromTwitchList) },
    { key: 'youtube', label: 'YouTube', entries: pushed.youtube.map(fromYoutubeList) },
    { key: 'all', label: 'All', entries: list === null ? [] : list.streams.map(fromStreamEntry) },
    ...(list === null
      ? []
      : list.groups.map((label, index): GuideGroup => ({ key: `group:${label}`, label, entries: list.streams.filter((stream) => stream.groups.includes(index)).map(fromStreamEntry) }))),
  ]
  return groups.filter((group) => group.entries.length > 0)
}
