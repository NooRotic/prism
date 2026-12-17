import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useLocation, useNavigate, useNavigationType, useParams, useSearchParams } from 'react-router-dom'
import { useApp } from '../contexts/AppContext'
import { demoToEntry, getHlsDashDemo } from '../config/demoContent'
import { STORAGE_KEYS } from '../config/storageKeys'
import { useFavoriteCounts, useFavoriteIds, useToggleFavorite } from '../hooks/useFavorites'
import { useStayed } from '../hooks/useStayed'
import { useStreamSnapshot } from '../hooks/useStreamSnapshot'
import { PASTED_STREAM, trackEvent } from '../lib/analytics'
import { castReason, toCastStream } from '../lib/cast/castable'
import { getFavorites } from '../lib/favorites'
import { buildStreamPath, CUSTOM_STREAM_ID } from '../lib/routes'
import { filterStreams, groupCounts } from '../lib/streamFilter'
import { resolveSnapshotStream, resolveStreamSource, type StreamSource } from '../lib/streamSource'
import type { StreamEntry } from '../lib/streamsApi'
import type { FramedSource } from '../lib/floatingVideo'
import { useCastAccount } from '../components/cast/castAccountContext'
import CastButton from '../components/cast/CastButton'
import CastConsentDialog from '../components/cast/CastConsentDialog'
import CastPanel, { CastEndedPanel } from '../components/cast/CastPanel'
import { useCast } from '../components/cast/castContext'
import FloatingPanel from '../components/chat/FloatingPanel'
import { useFloatingPageSource, useFloatingVideo } from '../components/chat/floatingVideoContext'
import VideoPopoutBar from '../components/chat/VideoPopoutBar'
import StreamPlayerPanel from '../components/player/StreamPlayerPanel'
import AboutPanel from '../components/streams/AboutPanel'
import FavoritesFilter from '../components/streams/FavoritesFilter'
import GroupPills from '../components/streams/GroupPills'
import StreamCard from '../components/streams/StreamCard'
import StreamGrid from '../components/streams/StreamGrid'
import StreamSearch from '../components/streams/StreamSearch'

/** The demo the page opens on when the server's list has no default of its own (or there is no list). */
const DEFAULT_DEMO_ID = 'bbb-hls'
const DEMO_GROUPS = ['Demo']
const NO_PARAMS = new URLSearchParams()
/** How long a pick made here waits for the TV to name it before the page follows the TV again. */
const PICK_HOLD_MS = 10_000
/** What the TV says while a channel is on. */
const ON_THE_TV: ReadonlySet<string> = new Set(['tuning', 'playing', 'buffering', 'paused'])

/** The group the visitor chose last time, by name, or null. Never throws: a blocked or full storage just forgets. */
function readSavedGroup(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEYS.LOCAL_HLS_GROUP) || null
  } catch {
    return null
  }
}

/** Remembers the visitor's choice (null, "all streams", forgets it). Only the visitor's own choice is ever written. */
function saveGroup(name: string | null): void {
  try {
    if (name === null) localStorage.removeItem(STORAGE_KEYS.LOCAL_HLS_GROUP)
    else localStorage.setItem(STORAGE_KEYS.LOCAL_HLS_GROUP, name)
  } catch {
    // Private window or storage turned off: the choice simply does not survive a reload.
  }
}

/** What the About panel shows for an address that is not in the list (a pasted one). */
function pastedEntry(source: StreamSource): StreamEntry {
  return {
    id: `pasted:${source.url}`,
    name: 'Pasted address',
    groups: [],
    country: null,
    logo: null,
    kind: source.kind === 'dash' ? 'dash' : 'hls',
    pinned: false,
    state: 'new',
    url: source.url,
  }
}

function PlayerPlaceholder({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="flex aspect-video w-full flex-col items-center justify-center gap-2 rounded-lg border p-6 text-center"
      style={{ background: 'var(--bg-card)', borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
    >
      {children}
    </div>
  )
}

function StreamNotFound({ streamId, hasUrl }: { streamId: string | undefined; hasUrl: boolean }) {
  let message: string
  if (streamId && streamId !== CUSTOM_STREAM_ID) message = `No stream called “${streamId}”.`
  else if (!hasUrl) message = 'No stream address was given.'
  else message = "That address isn't an HLS, DASH or MP4 stream."

  return (
    <PlayerPlaceholder>
      <p className="text-lg" style={{ color: 'var(--text-primary)' }}>
        {message}
      </p>
      <p className="text-sm">Pick a stream from the list below.</p>
    </PlayerPlaceholder>
  )
}

/**
 * The HLS / DASH page: a player, "About this stream" beside it, and below them a searchable list of streams from the
 * history server (windowed, so thousands of cards cost a few dozen elements). When the server cannot give a list the
 * page shows the built-in demo streams instead, so it is never blank.
 */
export default function HlsPage() {
  const { streamId } = useParams<{ streamId: string }>()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const location = useLocation()
  const navigationType = useNavigationType()
  const { state, dispatch } = useApp()
  const { status, snapshot } = useStreamSnapshot()
  const [text, setText] = useState('')
  // The chosen group is kept by NAME (its position changes with the list) and remembered across reloads. It starts as what
  // was saved; what the page shows follows from it and the list that is showing (see `group` below).
  const [groupName, setGroupName] = useState<string | null>(readSavedGroup)
  const playerAnchor = useRef<HTMLDivElement | null>(null)
  // The viewer's own stars (this browser) and the server's star totals; the filter only changes what the list shows.
  const favoriteIds = useFavoriteIds()
  const favoriteCounts = useFavoriteCounts()
  const toggleFavorite = useToggleFavorite()
  const [favoritesOnly, setFavoritesOnly] = useState(false)

  const demoEntries = useMemo(() => getHlsDashDemo().map(demoToEntry), [])
  // A list with no streams is as good as no list: the page shows the demos instead of an empty box.
  const real = status === 'ready' && snapshot !== null && snapshot.streams.length > 0 ? snapshot : null
  const showingDemos = status !== 'loading' && real === null
  const entries = real?.streams ?? demoEntries
  const groupNames = real?.groups ?? DEMO_GROUPS
  // The chosen group's position in the list that is showing. A saved group that list does not have (the demo list while the
  // server is down, a group that was dropped) shows every stream, and stays saved: it applies again when the list has it.
  const group = useMemo(() => {
    if (groupName === null) return null
    const index = groupNames.indexOf(groupName)
    return index === -1 ? null : index
  }, [groupName, groupNames])
  const selectGroup = useCallback(
    (index: number | null) => {
      const name = index === null ? null : (groupNames[index] ?? null)
      setGroupName(name)
      saveGroup(name)
    },
    [groupNames],
  )

  // What to play: a pasted address or a demo id first (they always worked), then a stream of the list, then the default.
  // An id that might be in a list that has not arrived yet waits, rather than being called unknown.
  const { source, waiting } = useMemo((): { source: StreamSource | null; waiting: boolean } => {
    if (streamId) {
      const direct = resolveStreamSource(streamId, searchParams)
      if (direct) return { source: direct, waiting: false }
      const listed = resolveSnapshotStream(streamId, real)
      if (listed) return { source: listed, waiting: false }
      return { source: null, waiting: status === 'loading' && streamId !== CUSTOM_STREAM_ID }
    }
    const listedDefault = real ? resolveSnapshotStream(real.defaultId ?? undefined, real) : null
    return { source: listedDefault ?? resolveStreamSource(DEFAULT_DEMO_ID, NO_PARAMS), waiting: false }
  }, [streamId, searchParams, real, status])

  const cast = useCast()
  const { connected, stoppedOn, load: loadCast, start: startCast, tune: tuneCast, offer: offerCast, clearEnded } = cast
  useEffect(() => loadCast(), [loadCast])
  // How a cast ended matters to a page that saw it: one opened later starts as it always did.
  const [sawCast, setSawCast] = useState(connected)
  if (connected && !sawCast) setSawCast(true)
  const ended = sawCast && !connected && cast.endedBySelf
  // There is a TV, or there is about to be one: what is picked now is for it.
  const forTv = connected || cast.connecting || cast.rejoining

  // The pop-out follows this page: it opens on the stream shown and switches when the page moves to another one. While the
  // stream is on a TV, or the page stays silent after that, there is nothing here to float.
  const video = useFloatingVideo()
  const floatSource = useMemo<FramedSource | null>(
    () => (source && !connected && !ended ? { kind: 'stream', url: source.url, streamKind: source.kind } : null),
    [source, connected, ended],
  )
  useFloatingPageSource(floatSource)

  // The rest of the app (debug panel, floating window) reads what is playing from app state.
  useEffect(() => {
    if (!source) return
    if (state.player.currentUrl !== source.url || state.player.detection?.type !== source.detection.type) {
      dispatch({ type: 'PLAY_URL', url: source.url, detection: source.detection })
    }
  }, [source]) // eslint-disable-line react-hooks/exhaustive-deps

  const playingEntry = useMemo(
    () => (source ? (entries.find((entry) => entry.url === source.url) ?? null) : null),
    [entries, source],
  )
  const aboutEntry = useMemo(() => playingEntry ?? (source ? pastedEntry(source) : null), [playingEntry, source])

  // What the owner's Matomo is told. The name is a listed stream's or a demo's (a demo plays by its id whatever list is
  // showing); a pasted address is never given. A choice is a stream named in the address, by a click or a shared link: the
  // stream the page opens on by itself is nobody's choice, so its playing is kept apart.
  const knownName = playingEntry?.name ?? (source ? demoEntries.find((entry) => entry.url === source.url)?.name : undefined)
  const chosenId = streamId !== undefined && streamId !== CUSTOM_STREAM_ID ? streamId : null
  const reportedChoice = useRef<string | null>(null)
  // A channel the page moved to because the TV did (see "The page follows the TV") was nobody's choice either.
  const followedTv = (location.state as { followsTv?: boolean } | null)?.followsTv === true
  useEffect(() => {
    if (chosenId === null) reportedChoice.current = null
    if (chosenId === null || knownName === undefined || reportedChoice.current === chosenId) return
    reportedChoice.current = chosenId
    if (!followedTv) trackEvent('HLS / DASH', 'chosen', knownName)
  }, [chosenId, knownName, followedTv])
  const reportedName = knownName ?? PASTED_STREAM
  // Playing and failing are each reported once for what is shown, here and not in the player panel: the panel goes away while
  // the video is popped out, and starts over when it is brought back. Trying the same address as another type is still the
  // same stream; the default stream and the same one chosen are not.
  const sourceUrl = source?.url ?? null
  const isDefault = streamId === undefined
  const shownStream = sourceUrl === null ? null : `${isDefault ? 'default' : 'chosen'}|${sourceUrl}`
  const reported = useRef<{ key: string | null; actions: Set<string> }>({ key: null, actions: new Set() })
  const playingUrl = useRef<string | null>(null)
  const report = useCallback(
    (action: 'played' | 'failed') => {
      if (reported.current.key !== shownStream) reported.current = { key: shownStream, actions: new Set() }
      if (reported.current.actions.has(action)) return
      reported.current.actions.add(action)
      trackEvent('HLS / DASH', action === 'played' && isDefault ? 'default played' : action, reportedName)
    },
    [shownStream, isDefault, reportedName],
  )
  useEffect(() => {
    if (reported.current.key !== shownStream) reported.current = { key: shownStream, actions: new Set() }
    if (playingUrl.current !== sourceUrl) playingUrl.current = null
    // The visitor chose the stream that was already playing by default: nothing restarts, so the player will not say so.
    else if (playingUrl.current !== null && !isDefault) report('played')
  }, [shownStream, sourceUrl, isDefault, report])
  const onStarted = useCallback(() => {
    playingUrl.current = sourceUrl
    report('played')
  }, [sourceUrl, report])
  const onFailed = useCallback(() => {
    playingUrl.current = null
    report('failed')
  }, [report])
  useStayed(source === null ? null : streamId === undefined ? `${reportedName} (default)` : reportedName, video.isFloating)
  const star = useCallback(
    (id: string) => {
      const was = getFavorites().has(id)
      toggleFavorite(id)
      if (!was && getFavorites().has(id)) trackEvent('Feature', 'favorite', entries.find((entry) => entry.id === id)?.name)
    },
    [toggleFavorite, entries],
  )

  const starred = useMemo(() => entries.filter((entry) => favoriteIds.has(entry.id)), [entries, favoriteIds])
  const afterSearch = useMemo(
    () => filterStreams(favoritesOnly ? starred : entries, { text, group: null }),
    [entries, starred, favoritesOnly, text],
  )
  const counts = useMemo(() => groupCounts(afterSearch, groupNames.length), [afterSearch, groupNames.length])
  const shown = useMemo(() => filterStreams(afterSearch, { text: '', group }), [afterSearch, group])

  // ── Casting ──
  // Only a choice someone makes tunes the TV: a card, or a pasted address. Coming Back, opening the page, a reload and the
  // list arriving all leave it where the remote put it.
  const castGroup = real !== null && group !== null ? (groupNames[group] ?? null) : null
  const listedEntry = useCallback((url: string) => real?.streams.find((entry) => entry.url === url) ?? null, [real])
  /** A pick sent to the TV from here, until the TV names it: the page does not follow the TV meanwhile (see below). */
  const pickHold = useRef<{ id: string | null; at: number } | null>(null)
  const tuneTv = useCallback(
    (chosen: StreamSource | null) => {
      if (!chosen || castReason(chosen) !== null) return
      const stream = toCastStream(chosen, listedEntry(chosen.url), false)
      pickHold.current = { id: stream.id, at: performance.now() }
      tuneCast(stream, castGroup)
    },
    [tuneCast, listedEntry, castGroup],
  )

  // The page's stream for the TV, worked out at the moment of casting; a floating video closes, as one stream is enough.
  const choiceNow = () => {
    if (!source || castReason(source) !== null) return null
    const local = playerAnchor.current?.querySelector('video')
    if (video.isFloating) video.close()
    const finite = local ? local.duration > 0 && Number.isFinite(local.duration) : false
    return { stream: toCastStream(source, listedEntry(source.url), finite), group: castGroup }
  }
  const startCasting = () => {
    const choice = choiceNow()
    if (choice) startCast(choice.stream, choice.group)
  }
  // The Cast button asks first when something of the viewer's account would go along and they have not answered for it. A cast
  // that starts another way meanwhile (Chrome's own menu) sends none of it, and the question goes: the cast panel has it then.
  const { signedIn, hasQueue, answer, remember } = useCastAccount()
  const [asking, setAsking] = useState(false)
  if (asking && connected) setAsking(false)
  const pressCast = () => {
    if (answer === 'ask' && (signedIn || hasQueue())) setAsking(true)
    else startCasting()
  }
  // Chrome's own Cast menu can start a cast of this page too.
  const latestChoice = useRef(choiceNow)
  useLayoutEffect(() => {
    latestChoice.current = choiceNow
  })
  useEffect(() => {
    offerCast(() => latestChoice.current())
    return () => offerCast(null)
  }, [offerCast])

  const pickHandled = useRef<string | null>(null)
  useEffect(() => {
    if (navigationType !== 'PUSH' || (location.state as { castPick?: boolean } | null)?.castPick !== true) return
    if (pickHandled.current === location.key) return
    pickHandled.current = location.key
    if (forTv) tuneTv(source)
    if (!connected) clearEnded()
  }, [navigationType, location, connected, forTv, source, tuneTv, clearEnded])

  // Stop was pressed here: the channel the TV was on comes back to the computer, if it is in the list. Not over a stream that
  // could not go to the TV: that one can only have been stopped for. It is forgotten only once the page is there: the
  // navigation lands after a store update, and the old channel must not start.
  const returning = sawCast && !connected && stoppedOn !== null && stoppedOn !== streamId && (source === null || castReason(source) === null)
  const returnTo = returning && resolveSnapshotStream(stoppedOn, real) ? stoppedOn : null
  const returnUnknown = returning && status === 'loading'
  useLayoutEffect(() => {
    if (connected || stoppedOn === null || returnUnknown) return
    if (returnTo !== null) navigate(`/hls-dash/${returnTo}`, { replace: true })
    else clearEnded()
  }, [connected, stoppedOn, returnTo, returnUnknown, navigate, clearEnded])

  // The page follows the TV: when the remote flips it (the TV starts tuning another channel the list has), and on the first word
  // from the TV after this page opens or connects, the page moves to that channel in place. Nothing is sent to the TV.
  // - Each word from the TV is acted on once: the page changing for its own reasons never reads an old word again.
  // - A pick made here (a card, an address) holds the following until the TV names it, so a word about what the TV played
  //   before can never undo it (a pasted address is named with no id). A hold the TV never answers ends after PICK_HOLD_MS.
  // - The first word after a join follows only a channel that is on: a TV that failed or finished is about to get this page's
  //   stream. After a reload the page follows whatever the TV says.
  const tvNow = cast.now
  const firstWord = useRef(true)
  const actedOn = useRef<typeof tvNow>(null)
  const wasConnected = useRef(connected)
  const [rejoined, setRejoined] = useState(cast.rejoining)
  if (cast.rejoining && !rejoined) setRejoined(true)
  if (!cast.rejoining && !connected && rejoined) setRejoined(false)
  useEffect(() => {
    if (!connected) {
      firstWord.current = true
      actedOn.current = null
      // A cast that ended takes its pick with it; a pick made while a cast is being asked for stays for that cast.
      if (wasConnected.current) pickHold.current = null
      wasConnected.current = false
      return
    }
    wasConnected.current = true
    if (tvNow === null || status === 'loading' || tvNow === actedOn.current) return
    actedOn.current = tvNow
    const first = firstWord.current
    firstWord.current = false
    const hold = pickHold.current
    if (hold && performance.now() - hold.at < PICK_HOLD_MS) {
      if (tvNow.id === hold.id) pickHold.current = null
      return
    }
    pickHold.current = null
    // Only the TV's streams are this page's channels: a Twitch login or a video id is never followed here.
    if (tvNow.kind !== 'hls' && tvNow.kind !== 'dash') return
    if (tvNow.id === null || tvNow.id === streamId) return
    const flip = tvNow.state === 'tuning'
    if (!flip && !(first && (rejoined || ON_THE_TV.has(tvNow.state)))) return
    if (resolveStreamSource(tvNow.id, NO_PARAMS) ?? resolveSnapshotStream(tvNow.id, real)) {
      navigate(`/hls-dash/${tvNow.id}`, { replace: true, state: { followsTv: true } })
    }
  }, [connected, tvNow, status, streamId, real, navigate, rejoined])

  // Picking another card is a pick like a pasted address: it is acted on once the page is there, for the same reason.
  const choose = useCallback(
    (id: string) => {
      if (id !== streamId) {
        navigate(`/hls-dash/${id}`, { state: { castPick: true } })
      } else {
        if (forTv) tuneTv(source)
        if (!connected) clearEnded()
      }
      playerAnchor.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
    },
    [navigate, streamId, connected, forTv, tuneTv, source, clearEnded],
  )
  const renderCard = useCallback(
    (stream: StreamEntry, selected: boolean) => (
      <StreamCard
        stream={stream}
        selected={selected}
        onSelect={choose}
        favorite={favoriteIds.has(stream.id)}
        favoriteCount={favoriteCounts[stream.id] ?? 0}
        onToggleFavorite={star}
      />
    ),
    [choose, favoriteIds, favoriteCounts, star],
  )

  const castButton =
    source && cast.available ? <CastButton reason={castReason(source)} connecting={cast.connecting} onStart={pressCast} /> : null

  // Links made while the paste box sent streams to this page (`/hls-dash?url=...`) still work: the custom path plays them.
  const pastedUrl = streamId ? null : searchParams.get('url')
  if (pastedUrl) return <Navigate to={buildStreamPath(pastedUrl)} replace />

  return (
    <div className="mx-auto w-full max-w-[1500px] px-4 pt-4 pb-10 md:px-6">
      {asking && (
        <CastConsentDialog
          signedIn={signedIn}
          hasQueue={hasQueue()}
          device={null}
          onAnswer={(share) => {
            // All in this one click: Chrome opens its picker for nothing less.
            setAsking(false)
            remember(share)
            startCasting()
          }}
          onCancel={() => setAsking(false)}
        />
      )}
      <div ref={playerAnchor} className="flex scroll-mt-20 flex-col gap-4 lg:flex-row lg:items-start">
        <div className="min-w-0 flex-1">
          {connected ? (
            <CastPanel refused={source && castReason(source)} />
          ) : ended ? (
            <div className="flex flex-col gap-2">
              {castButton && <div className="flex justify-end">{castButton}</div>}
              <CastEndedPanel onPlayHere={clearEnded} />
            </div>
          ) : cast.rejoining ? (
            <PlayerPlaceholder>
              <p>Reconnecting to the TV…</p>
            </PlayerPlaceholder>
          ) : returnTo !== null || returnUnknown ? (
            <PlayerPlaceholder>
              <p>Loading stream…</p>
            </PlayerPlaceholder>
          ) : source ? (
            <div className="flex flex-col gap-2">
              <VideoPopoutBar extra={castButton ?? undefined} />
              {video.isFloating ? (
                <div
                  className="aspect-video w-full overflow-hidden rounded-lg"
                  style={{ backgroundColor: '#000', border: '2px solid var(--accent-hls)' }}
                >
                  <FloatingPanel onBringBack={video.close} />
                </div>
              ) : (
                <StreamPlayerPanel
                  key={`${source.url}|${source.detection.type}`}
                  source={source}
                  heading={false}
                  className="flex w-full flex-col gap-4"
                  onStarted={onStarted}
                  onFailed={onFailed}
                />
              )}
            </div>
          ) : waiting ? (
            <PlayerPlaceholder>
              <p>Loading stream…</p>
            </PlayerPlaceholder>
          ) : (
            <StreamNotFound streamId={streamId} hasUrl={searchParams.has('url')} />
          )}
        </div>
        <AboutPanel
          stream={aboutEntry}
          groups={groupNames}
          favorite={aboutEntry !== null && favoriteIds.has(aboutEntry.id)}
          favoriteCount={aboutEntry ? (favoriteCounts[aboutEntry.id] ?? 0) : 0}
          onToggleFavorite={playingEntry ? star : undefined}
        />
      </div>

      <section aria-labelledby="hls-list-heading" className="mt-8 flex flex-col gap-3">
        <div className="flex items-center gap-3">
          <div className="h-3 w-3 rounded-full" style={{ backgroundColor: 'var(--accent-hls)' }} />
          <h2 id="hls-list-heading" className="font-heading text-xl tracking-wider uppercase" style={{ color: 'var(--accent-hls)' }}>
            HLS / DASH streams
          </h2>
          {status !== 'loading' && (
            <span className="font-mono text-xs" style={{ color: 'var(--text-muted)' }}>
              {afterSearch.length} {afterSearch.length === 1 ? 'stream' : 'streams'}
            </span>
          )}
        </div>

        {showingDemos && (
          <p role="status" className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            Showing the built-in demo streams
          </p>
        )}

        {status === 'loading' ? (
          <p className="py-6 text-center" style={{ color: 'var(--text-secondary)' }}>
            Loading streams…
          </p>
        ) : (
          <>
            <StreamSearch value={text} onChange={setText} />
            <FavoritesFilter active={favoritesOnly} count={starred.length} onToggle={() => setFavoritesOnly((on) => !on)} />
            {favoritesOnly && starred.length === 0 && (
              <p role="status" className="text-sm" style={{ color: 'var(--text-secondary)' }}>
                No favorites yet. Tap the heart on a stream to keep it here.
              </p>
            )}
            <GroupPills groups={groupNames} counts={counts} total={afterSearch.length} selected={group} onSelect={selectGroup} />
            <StreamGrid streams={shown} selectedId={playingEntry?.id ?? null} onSelect={choose} renderCard={renderCard} />
          </>
        )}

        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
          The stream list comes from the{' '}
          <a
            href="https://github.com/iptv-org/iptv"
            target="_blank"
            rel="noopener noreferrer"
            className="underline"
            style={{ color: 'var(--text-secondary)' }}
          >
            iptv-org
          </a>{' '}
          project (public domain). Streams that are not checked yet may not play.
        </p>
      </section>
    </div>
  )
}
