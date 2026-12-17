import { useEffect, useRef, useState } from 'react'
import { STORAGE_KEYS } from '../../config/storageKeys'
import { useFollowedChannels } from '../../hooks/useFollowedChannels'
import { isYoutubeId, MAX_LIST, nameOf, safeLogo, type TwitchListEntry, type YoutubeListEntry } from '../../lib/cast/messages'
import { toTwitchLive } from '../../lib/cast/twitchLive'
import { recordWatched } from '../../lib/catchupStore'
import type { EnrichedFollow } from '../../lib/followsStore'
import { readQueueSnapshot, type ContextItem } from '../../lib/videoContext'
import { useCast } from './castContext'

/** A YouTube video the TV plays this long counts as watched here, as on the YouTube page (it feeds Catch up). */
const WATCHED_AFTER_MS = 30_000

/** What the TV surfs for Twitch and YouTube: the viewer's live follows (newest live first) and the saved Catch up queue. */
export function toLists(follows: EnrichedFollow[], queue: ContextItem[]): { twitchLive: TwitchListEntry[]; youtube: YoutubeListEntry[] } {
  const twitchLive: TwitchListEntry[] = toTwitchLive(
    follows
      .filter((follow) => follow.isLive)
      .map((follow) => ({ login: follow.broadcaster_login, name: follow.broadcaster_name, game: follow.gameName ?? null, thumbnail: follow.thumbnailUrl ?? null, startedAt: follow.startedAt ?? null })),
  )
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
 * never sent (the sender drops them), so a signed-out computer never wipes the TV's. Nothing goes unless `share` is true: the
 * viewer said yes for the account in use.
 */
export function useCastLists(userId: string | null, share: boolean): void {
  const cast = useCast()
  const { data } = useFollowedChannels(userId)
  const [queueSaved, setQueueSaved] = useState(0)
  const { connected, tvKinds, sendLists, now, sent } = cast
  const playsEmbeds = connected && tvKinds !== null && tvKinds.includes('twitch')

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEYS.LOCAL_CATCHUP_QUEUE) setQueueSaved((n) => n + 1)
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  useEffect(() => {
    if (!share) return sendLists(null)
    if (!playsEmbeds) return
    sendLists(toLists(data, readQueueSnapshot()))
  }, [share, playsEmbeds, data, queueSaved, sendLists])

  // A YouTube video the TV keeps playing is recorded as watched once, if it is this viewer's: put on from this page, or out of
  // the queue this browser shares with the TV. A TV can be playing what somebody else in the room picked.
  const recorded = useRef<string | null>(null)
  const watching = now && now.kind === 'youtube' && now.state === 'playing' ? now.id : null
  const putOnHere = sent?.kind === 'youtube' && sent.videoId === watching
  useEffect(() => {
    if (watching === null || watching === recorded.current) return
    const timer = setTimeout(() => {
      if (!putOnHere && !(share && readQueueSnapshot().some((item) => item.id === watching))) return
      recorded.current = watching
      recordWatched(watching)
    }, WATCHED_AFTER_MS)
    return () => clearTimeout(timer)
  }, [watching, putOnHere, share])
}
