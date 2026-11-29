import { logoUrl, type StreamEntry } from '../streamsApi'

/**
 * What PRISM and the TV page say to each other. Anyone on the viewer's network can send such messages, so both sides parse
 * strictly and ignore what they do not know. No message carries a stream's address: that travels only in Cast's own load.
 */

export const CAST_NAMESPACE = 'urn:x-cast:tv.nooroticx.prism'
export const CAST_APP_ID: string = (import.meta.env.VITE_CAST_APP_ID as string | undefined) || '10E81A1E'

const TV_STATES = ['tuning', 'playing', 'buffering', 'paused', 'failed', 'ended', 'idle'] as const
export type TvState = (typeof TV_STATES)[number]

/** TV to PRISM: what is on. */
export interface NowMessage {
  v: 1
  type: 'now'
  id: string | null
  name: string
  state: TvState
}

/** PRISM to TV: the viewer's stars changed. */
export interface ContextMessage {
  v: 1
  type: 'context'
  favorites: string[]
}

/** What a load carries beside the address: which channel it is, and what Up and Down should move through. */
export interface CastLoadData {
  v: 1
  id: string | null
  kind: 'hls' | 'dash'
  live: boolean
  favorites: string[]
  group: string | null
}

/** One stream as both sides play it. */
export interface CastStream {
  id: string | null
  name: string
  url: string
  kind: 'hls' | 'dash'
  live: boolean
  /** An address of PRISM's own copy of the channel picture, or null. */
  logo: string | null
}

export type ChannelKind = 'hls' | 'dash' | 'twitch' | 'twitch-vod' | 'youtube'

/** What the TV plays in a player of its own, with no address: a Twitch channel or recording, or a YouTube video. */
export type EmbedChannel =
  | { kind: 'twitch'; login: string; name: string; logo: string | null }
  /** `at`: seconds into the recording. */
  | { kind: 'twitch-vod'; videoId: string; name: string; login: string | null; at: number }
  | { kind: 'youtube'; videoId: string; name: string; live: boolean; logo: string | null; at: number }

export type CastChannel = CastStream | EmbedChannel

/** One of the viewer's Twitch follows that is live, as the computer lists them for the TV. */
export interface TwitchListEntry {
  login: string
  name: string
  game: string | null
  logo: string | null
}

/** One YouTube video in the list the computer sends the TV (Catch up's queue). */
export interface YoutubeListEntry {
  videoId: string
  name: string
  live: boolean
  logo: string | null
}

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/
const MAX_FAVORITES = 1000
const LOGIN_PATTERN = /^[a-z0-9_]{3,25}$/
const VOD_PATTERN = /^[0-9]{6,12}$/
const YOUTUBE_PATTERN = /^[A-Za-z0-9_-]{11}$/
const MAX_NAME = 100
/** The only places a Twitch or YouTube picture may come from. */
const LOGO_HOSTS: ReadonlySet<string> = new Set(['static-cdn.jtvnw.net', 'i.ytimg.com', 'yt3.ggpht.com'])

export const isEmbed = (channel: CastChannel): channel is EmbedChannel => channel.kind !== 'hls' && channel.kind !== 'dash'

/** A stream's id, a Twitch login, or a video id. */
export function channelId(channel: CastChannel): string | null {
  if (channel.kind === 'twitch') return channel.login
  if (channel.kind === 'twitch-vod' || channel.kind === 'youtube') return channel.videoId
  return channel.id
}

/** A picture address from Twitch's or YouTube's own image hosts, over https; anything else is none. */
export function safeLogo(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  try {
    const url = new URL(raw)
    return url.protocol === 'https:' && LOGO_HOSTS.has(url.hostname) ? url.href : null
  } catch {
    return null
  }
}

/** A name to show: trimmed, not empty, not longer than 100 characters. */
export function nameOf(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const name = raw.trim()
  return name.length > 0 && name.length <= MAX_NAME ? name : null
}

const positionOf = (raw: unknown): number => (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : 0)
export const isLogin = (value: unknown): value is string => typeof value === 'string' && LOGIN_PATTERN.test(value)
export const isVodId = (value: unknown): value is string => typeof value === 'string' && VOD_PATTERN.test(value)
export const isYoutubeId = (value: unknown): value is string => typeof value === 'string' && YOUTUBE_PATTERN.test(value)

/** A Twitch or YouTube channel as an object (inside a message): never an address, so never an HLS or DASH stream. */
export function parseChannel(raw: unknown): EmbedChannel | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const rec = raw as Record<string, unknown>
  const name = nameOf(rec.name)
  if (name === null) return null
  if (rec.kind === 'twitch') return isLogin(rec.login) ? { kind: 'twitch', login: rec.login, name, logo: safeLogo(rec.logo) } : null
  if (rec.kind === 'twitch-vod') {
    if (!isVodId(rec.videoId)) return null
    return { kind: 'twitch-vod', videoId: rec.videoId, name, login: isLogin(rec.login) ? rec.login : null, at: positionOf(rec.at) }
  }
  if (rec.kind === 'youtube') {
    if (!isYoutubeId(rec.videoId)) return null
    return { kind: 'youtube', videoId: rec.videoId, name, live: rec.live === true, logo: safeLogo(rec.logo), at: positionOf(rec.at) }
  }
  return null
}

/** Cast hands over an object or, from some senders, its JSON text. */
function record(raw: unknown): Record<string, unknown> | null {
  let value = raw
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw)
    } catch {
      return null
    }
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const rec = value as Record<string, unknown>
  return rec.v === 1 ? rec : null
}

const isId = (value: unknown): value is string => typeof value === 'string' && ID_PATTERN.test(value)
const isIdOrNull = (value: unknown): value is string | null => value === null || isId(value)

function favoriteIds(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null
  return [...new Set(value.filter(isId))].slice(0, MAX_FAVORITES)
}

export function parseNow(raw: unknown): NowMessage | null {
  const rec = record(raw)
  if (!rec || rec.type !== 'now' || !isIdOrNull(rec.id) || typeof rec.name !== 'string') return null
  const state = TV_STATES.find((known) => known === rec.state)
  return state ? { v: 1, type: 'now', id: rec.id, name: rec.name, state } : null
}

export function parseContext(raw: unknown): ContextMessage | null {
  const rec = record(raw)
  if (!rec || rec.type !== 'context') return null
  const favorites = favoriteIds(rec.favorites)
  return favorites ? { v: 1, type: 'context', favorites } : null
}

export function parseLoadData(raw: unknown): CastLoadData | null {
  const rec = record(raw)
  if (!rec || !isIdOrNull(rec.id) || typeof rec.live !== 'boolean') return null
  if (rec.kind !== 'hls' && rec.kind !== 'dash') return null
  if (rec.group !== null && typeof rec.group !== 'string') return null
  const favorites = favoriteIds(rec.favorites)
  return favorites ? { v: 1, id: rec.id, kind: rec.kind, live: rec.live, favorites, group: rec.group } : null
}

export function contentType(kind: 'hls' | 'dash'): string {
  return kind === 'dash' ? 'application/dash+xml' : 'application/x-mpegurl'
}

/** A listed stream: the list is of live channels. */
export function fromEntry(entry: StreamEntry): CastStream {
  return { id: entry.id, name: entry.name, url: entry.url, kind: entry.kind, live: true, logo: entry.logo === null ? null : logoUrl(entry.logo) }
}
