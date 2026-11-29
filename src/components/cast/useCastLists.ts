import { useEffect, useRef, useState } from 'react'
import { STORAGE_KEYS } from '../../config/storageKeys'
import { useFollowedChannels } from '../../hooks/useFollowedChannels'
import { isLogin, isYoutubeId, MAX_LIST, nameOf, safeLogo, type TwitchListEntry, type YoutubeListEntry } from '../../lib/cast/messages'
import { recordWatched } from '../../lib/catchupStore'
import type { EnrichedFollow } from '../../lib/followsStore'
import { sortNewestLiveFirst } from '../../lib/sortLiveFollows'
import { readQueueSnapshot, type ContextItem } from '../../lib/videoContext'
import { useCast } from './castContext'

/** A YouTube video the TV plays this long counts as watched here, as on the YouTube page (it feeds Catch up). */
const WATCHED_AFTER_MS = 30_000

/** What the TV surfs for Twitch and YouTube: the viewer's live follows (newest live first) and the saved Catch up queue. */
export function toLists(follows: EnrichedFollow[], queue: ContextItem[]): { twitchLive: TwitchListEntry[]; youtube: YoutubeListEntry[] } {
  const twitchLive = sortNewestLiveFirst(follows.filter((follow) => follow.isLive))
    .map((follow): TwitchListEntry | null => {
      const login = follow.broadcaster_login.toLowerCase()
      const name = nameOf(follow.broadcaster_name) ?? login
      const picture = follow.thumbnailUrl ? follow.thumbnailUrl.replace('{width}', '320').replace('{height}', '180') : null
      return isLogin(login) ? { login, name, game: nameOf(follow.gameName), logo: safeLogo(picture) } : null
    })
    .filter((entry): entry is TwitchListEntry => entry !== null)
    .slice(0, MAX_LIST)
  const youtube = queue
    .map((item): YoutubeListEntry | null => {
      const name = nameOf(item.title)
      return isYoutubeId(item.id) && name !== null ? { videoId: item.id, name, live: false, logo: safeLogo(item.thumbnail) } : null
    })
    .filter((entry): entry is YoutubeListEntry => entry !== null)
    .slice(0, MAX_LIST)
  return { twitchLive, youtube }
}

/**
 * While casting to a TV that plays Twitch and YouTube, keep its lists up to date: on connecting, when the follows change
 * (the rail's store refreshes who is live every 60 s), and when Catch up saves its queue in another tab. Empty lists are
 * never sent (the sender drops them), so a signed-out computer never wipes the TV's.
 */
export function useCastLists(userId: string | null): void {
  const cast = useCast()
  const { data } = useFollowedChannels(userId)
  const [queueSaved, setQueueSaved] = useState(0)
  const { connected, tvKinds, sendLists, now } = cast
  const playsEmbeds = connected && tvKinds !== null && tvKinds.includes('twitch')

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEYS.LOCAL_CATCHUP_QUEUE) setQueueSaved((n) => n + 1)
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  useEffect(() => {
    if (!playsEmbeds) return
    sendLists(toLists(data, readQueueSnapshot()))
  }, [playsEmbeds, data, queueSaved, sendLists])

  // A YouTube video the TV keeps playing is recorded as watched once.
  const recorded = useRef<string | null>(null)
  const watching = now && now.kind === 'youtube' && now.state === 'playing' ? now.id : null
  useEffect(() => {
    if (watching === null || watching === recorded.current) return
    const timer = setTimeout(() => {
      recorded.current = watching
      recordWatched(watching)
    }, WATCHED_AFTER_MS)
    return () => clearTimeout(timer)
  }, [watching])
}
