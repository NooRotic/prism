import { logoUrl, type StreamEntry } from '../streamsApi'
import { MAX_MARKER_TITLE, MAX_MARKERS, type Marker } from './chapters'

/**
 * What PRISM and the TV page say to each other. Anyone on the viewer's network can send such messages, so both sides parse
 * strictly and ignore what they do not know. No message carries a stream's address: that travels only in Cast's own load.
 */

export const CAST_NAMESPACE = 'urn:x-cast:tv.nooroticx.prism'
export const CAST_APP_ID: string = (import.meta.env.VITE_CAST_APP_ID as string | undefined) || '10E81A1E'

const TV_STATES = ['tuning', 'playing', 'buffering', 'paused', 'failed', 'ended', 'idle'] as const
export type TvState = (typeof TV_STATES)[number]

/** Why a channel is not playing, when the TV knows. */
export type FailReason = 'offline' | 'not-embeddable' | 'blocked'
const FAIL_REASONS: readonly FailReason[] = ['offline', 'not-embeddable', 'blocked']

/** Which list Up and Down move through. */
export type SurfListKey = 'favorites' | 'group' | 'all' | 'twitch-live' | 'youtube'
const SURF_LISTS: readonly SurfListKey[] = ['favorites', 'group', 'all', 'twitch-live', 'youtube']

/** A key of the computer's remote panel. */
export type RemoteKey = 'up' | 'down' | 'left' | 'right' | 'ok' | 'back' | 'guide'
const REMOTE_KEYS: readonly RemoteKey[] = ['up', 'down', 'left', 'right', 'ok', 'back', 'guide']

/** What is open on the TV over the picture, as PRISM's remote panel mirrors it. */
export type TvUi = 'guide' | 'bar' | 'card'
const TV_UIS: readonly TvUi[] = ['guide', 'bar', 'card']

/** Every kind a phase 2 TV plays. */
export const TV_KINDS: ChannelKind[] = ['hls', 'dash', 'twitch', 'twitch-vod', 'youtube']
/** Entries per list in a `lists` message: about 20 KB, well under Cast's 64 KB. */
export const MAX_LIST = 200
/** The extra messages a TV can say it takes, in its caps; a sender sends one only to a TV that names it. */
export const TV_ACCEPTS = ['twitch-sign-in', 'forget'] as const
export type TvAccept = (typeof TV_ACCEPTS)[number]

/** TV to PRISM: what is on. A phase 1 TV sends only v, type, id, name and state. */
export interface NowMessage {
  v: 1
  type: 'now'
  /** The stream's id, the Twitch login, or the video id, depending on the kind. */
  id: string | null
  name: string
  state: TvState
  kind: ChannelKind
  /** A VOD's channel. */
  login: string | null
  reason: FailReason | null
  surf: { list: SurfListKey; name: string; count: number } | null
  /** Such as '1080p60'. */
  quality: string | null
  /** Seconds into a VOD or a video, and its length. */
  at: number | null
  duration: number | null
  /** What is open over the picture; a phase 1 TV says nothing, read as nothing open. */
  ui: TvUi | null
}

/** PRISM to TV: play this Twitch channel, recording or YouTube video. */
export interface WatchMessage {
  v: 1
  type: 'watch'
  channel: EmbedChannel
}

/** PRISM to TV: the lists Up and Down move through for Twitch and YouTube. A list left out is kept as it was. */
export interface ListsMessage {
  v: 1
  type: 'lists'
  twitchLive?: TwitchListEntry[]
  youtube?: YoutubeListEntry[]
  browser?: string
}

/** PRISM to TV: a key of the remote panel, taken as one press. */
export interface KeyMessage {
  v: 1
  type: 'key'
  key: RemoteKey
}

/** PRISM to TV: play, pause or seek what is on. Volume and mute are Cast's own, not a message. */
export interface ControlMessage {
  v: 1
  type: 'control'
  action: 'play' | 'pause' | 'seek'
  /** Seconds, for seek. */
  value?: number
}

/** TV to PRISM: what this TV plays. A TV that never says so is a phase 1 TV. */
export interface CapsMessage {
  v: 1
  type: 'caps'
  tv: 2
  kinds: ChannelKind[]
  /** The extra messages this TV takes; a TV that does not say takes none of them. */
  accepts?: TvAccept[]
}

/**
 * PRISM to TV: the computer's Twitch access token, for the TV to keep Twitch Live current by itself; null when the computer
 * signed out. Sent only to a TV whose caps accept it, and never sent back.
 */
export interface TwitchSignInMessage {
  v: 1
  type: 'twitch-sign-in'
  token: string | null
  browser?: string
}

/**
 * PRISM to TV: this browser has no yes (any more) for its viewer's account on a TV. Everything it gave of the account goes: the
 * sign-in, the live list the TV fetched with it, and the two lists it sent; nobody else's. What plays goes on.
 *
 * `browser`, here and on the two messages that give, is the browser's random name (castBrowser.ts): a reloaded page or another
 * tab is another Cast sender, and the name is how the TV knows it again. Without one, only the same sender's things go.
 */
export interface ForgetMessage {
  v: 1
  type: 'forget'
  browser?: string
}

/** Everything the TV accepts from PRISM on the namespace. */
export type ToTv = ContextMessage | WatchMessage | ListsMessage | KeyMessage | ControlMessage | TwitchSignInMessage | ForgetMessage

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
  | { kind: 'twitch-vod'; videoId: string; name: string; login: string | null; at: number; markers?: Marker[] }
  /** `markers`: the video's chapters, from its description (the TV shows them on its player bar). */
  | { kind: 'youtube'; videoId: string; name: string; live: boolean; logo: string | null; at: number; markers?: Marker[] }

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
/** Twitch's tokens are 30 lowercase letters and digits today; the range leaves room for a change. */
const TOKEN_PATTERN = /^[A-Za-z0-9]{20,64}$/
const YOUTUBE_PATTERN = /^[A-Za-z0-9_-]{11}$/
const BROWSER_PATTERN = /^[0-9a-f]{32}$/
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

/** A name cut to what `nameOf` takes, at a whole character (an emoji is two UTF-16 units and is never split). */
export function fitName(raw: string): string {
  let out = ''
  for (const character of raw.trim()) {
    if (out.length + character.length > MAX_NAME) break
    out += character
  }
  return out
}

const positionOf = (raw: unknown): number => (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : 0)
export const isLogin = (value: unknown): value is string => typeof value === 'string' && LOGIN_PATTERN.test(value)
export const isVodId = (value: unknown): value is string => typeof value === 'string' && VOD_PATTERN.test(value)
export const isYoutubeId = (value: unknown): value is string => typeof value === 'string' && YOUTUBE_PATTERN.test(value)
export const isBrowserName = (value: unknown): value is string => typeof value === 'string' && BROWSER_PATTERN.test(value)
/** The browser a message names, as a part of that message; a malformed one is left out. */
const browserOf = (value: unknown): { browser?: string } => (isBrowserName(value) ? { browser: value } : {})

/** A Twitch or YouTube channel as an object (inside a message): never an address, so never an HLS or DASH stream. */
export function parseChannel(raw: unknown): EmbedChannel | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const rec = raw as Record<string, unknown>
  const name = nameOf(rec.name)
  if (name === null) return null
  if (rec.kind === 'twitch') return isLogin(rec.login) ? { kind: 'twitch', login: rec.login, name, logo: safeLogo(rec.logo) } : null
  if (rec.kind === 'twitch-vod') {
    if (!isVodId(rec.videoId)) return null
    return { kind: 'twitch-vod', videoId: rec.videoId, name, login: isLogin(rec.login) ? rec.login : null, at: positionOf(rec.at), ...markersOf(rec.markers) }
  }
  if (rec.kind === 'youtube') {
    if (!isYoutubeId(rec.videoId)) return null
    return { kind: 'youtube', videoId: rec.videoId, name, live: rec.live === true, logo: safeLogo(rec.logo), at: positionOf(rec.at), ...markersOf(rec.markers) }
  }
  return null
}

/** A channel's chapters, each with a time and a title; none at all is no `markers` key. */
function markersOf(raw: unknown): { markers?: Marker[] } {
  if (!Array.isArray(raw)) return {}
  const markers: Marker[] = []
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue
    const rec = item as Record<string, unknown>
    if (typeof rec.at !== 'number' || !Number.isFinite(rec.at) || rec.at < 0 || typeof rec.title !== 'string') continue
    const title = rec.title.trim().slice(0, MAX_MARKER_TITLE)
    if (!title) continue
    markers.push({ at: rec.at, title })
    if (markers.length === MAX_MARKERS) break
  }
  return markers.length > 0 ? { markers } : {}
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

const oneOf = <T extends string>(known: readonly T[], value: unknown): T | null => known.find((k) => k === value) ?? null
const numberOrNull = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null)

function surfOf(raw: unknown): NowMessage['surf'] {
  if (typeof raw !== 'object' || raw === null) return null
  const rec = raw as Record<string, unknown>
  const list = oneOf(SURF_LISTS, rec.list)
  const name = nameOf(rec.name)
  const count = typeof rec.count === 'number' && Number.isInteger(rec.count) && rec.count >= 0 ? rec.count : null
  return list && name !== null && count !== null ? { list, name, count } : null
}

/** A phase 1 TV's `now` has no kind: it is an HLS one, with nothing new. An unknown reason is read as none. */
export function parseNow(raw: unknown): NowMessage | null {
  const rec = record(raw)
  if (!rec || rec.type !== 'now' || !isIdOrNull(rec.id) || typeof rec.name !== 'string') return null
  const state = TV_STATES.find((known) => known === rec.state)
  const kind = rec.kind === undefined ? 'hls' : oneOf(TV_KINDS, rec.kind)
  if (!state || !kind) return null
  return {
    v: 1,
    type: 'now',
    id: rec.id,
    name: rec.name,
    state,
    kind,
    login: isLogin(rec.login) ? rec.login : null,
    reason: oneOf(FAIL_REASONS, rec.reason),
    surf: surfOf(rec.surf),
    quality: typeof rec.quality === 'string' && /^[0-9]{3,4}p(60)?$/.test(rec.quality) ? rec.quality : null,
    at: numberOrNull(rec.at),
    duration: numberOrNull(rec.duration),
    ui: oneOf(TV_UIS, rec.ui),
  }
}

function listOf<T>(raw: unknown, read: (item: unknown) => T | null, key: (item: T) => string): T[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const seen = new Set<string>()
  const out: T[] = []
  for (const item of raw) {
    const entry = read(item)
    if (entry === null || seen.has(key(entry))) continue
    seen.add(key(entry))
    out.push(entry)
    if (out.length === MAX_LIST) break
  }
  return out.length > 0 ? out : undefined
}

function twitchEntry(raw: unknown): TwitchListEntry | null {
  if (typeof raw !== 'object' || raw === null) return null
  const rec = raw as Record<string, unknown>
  const name = nameOf(rec.name)
  if (!isLogin(rec.login) || name === null) return null
  return { login: rec.login, name, game: nameOf(rec.game), logo: safeLogo(rec.logo) }
}

function youtubeEntry(raw: unknown): YoutubeListEntry | null {
  if (typeof raw !== 'object' || raw === null) return null
  const rec = raw as Record<string, unknown>
  const name = nameOf(rec.name)
  if (!isYoutubeId(rec.videoId) || name === null) return null
  return { videoId: rec.videoId, name, live: rec.live === true, logo: safeLogo(rec.logo) }
}

/** Everything PRISM sends the TV on the namespace, parsed strictly; anything else is null and ignored. */
export function parseToTv(raw: unknown): ToTv | null {
  const rec = record(raw)
  if (!rec) return null
  if (rec.type === 'context') return parseContext(rec)
  if (rec.type === 'watch') {
    const channel = parseChannel(rec.channel)
    return channel ? { v: 1, type: 'watch', channel } : null
  }
  if (rec.type === 'lists') {
    const twitchLive = listOf(rec.twitchLive, twitchEntry, (e) => e.login)
    const youtube = listOf(rec.youtube, youtubeEntry, (e) => e.videoId)
    if (!twitchLive && !youtube) return null
    return { v: 1, type: 'lists', ...(twitchLive ? { twitchLive } : {}), ...(youtube ? { youtube } : {}), ...browserOf(rec.browser) }
  }
  if (rec.type === 'key') {
    const key = oneOf(REMOTE_KEYS, rec.key)
    return key ? { v: 1, type: 'key', key } : null
  }
  if (rec.type === 'control') {
    if (rec.action === 'play' || rec.action === 'pause') return { v: 1, type: 'control', action: rec.action }
    const value = numberOrNull(rec.value)
    return rec.action === 'seek' && value !== null ? { v: 1, type: 'control', action: 'seek', value } : null
  }
  if (rec.type === 'twitch-sign-in') {
    const { token } = rec
    return token === null || (typeof token === 'string' && TOKEN_PATTERN.test(token)) ? { v: 1, type: 'twitch-sign-in', token, ...browserOf(rec.browser) } : null
  }
  if (rec.type === 'forget') return { v: 1, type: 'forget', ...browserOf(rec.browser) }
  return null
}

export function parseCaps(raw: unknown): CapsMessage | null {
  const rec = record(raw)
  if (!rec || rec.type !== 'caps' || rec.tv !== 2 || !Array.isArray(rec.kinds)) return null
  const kinds = TV_KINDS.filter((kind) => (rec.kinds as unknown[]).includes(kind))
  if (!Array.isArray(rec.accepts)) return { v: 1, type: 'caps', tv: 2, kinds }
  const accepts = TV_ACCEPTS.filter((name) => (rec.accepts as unknown[]).includes(name))
  return { v: 1, type: 'caps', tv: 2, kinds, accepts }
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
