import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { PrismMark } from '../components/brand/PrismMark'
import { entryId } from '../lib/cast/entries'
import { channelId, isEmbed, type CastChannel, type NowMessage, type RemoteKey, type ToTv, type TvState, type TvUi, type TwitchListEntry, type YoutubeListEntry } from '../lib/cast/messages'
import { BACK_AGAIN_MS, REMOTE_START, remote, resolveGuide, type RemoteContext, type RemoteEvent, type RemoteState } from '../lib/cast/remote'
import { guideGroups, guideKeyFor, surfFor, type PushedLists } from '../lib/cast/surf'
import { createTuner, engineFor, type EngineReport, type EngineSample, type Engines } from '../lib/cast/tuner'
import TvBanner from './TvBanner'
import TvClock from './TvClock'
import TvGuide from './TvGuide'
import TvPlayerBar from './TvPlayerBar'
import TvShareCard from './TvShareCard'
import { idleAction } from './idle'
import type { Raid, RaidStatus, RaidWatch } from './raids'
import { BOXES, boxStyle, pictureSize, type Panel, type Rect } from './squeeze'
import { debugLine, failureText, qualityLabel, signInLine, stopText, WARNING_WORD } from './tvText'
import { hasWarning, twitchLiveFrom, type SignInView, type TwitchSignIn } from './twitchSignIn'
import { useChannelList } from './useChannelList'
import { useQrStyle } from './useQrStyle'

const TICK_MS = 250
const BANNER_MS = 4_000
const NO_LIST_MS = 4_000
/** How often PRISM hears the position: every second while the bar is open (its mirror moves), every 10 s while a recording plays. */
const BAR_TELL_MS = 1_000
const PLAYING_TELL_MS = 10_000

const SHOWS_STATE: ReadonlySet<TvState> = new Set<TvState>(['tuning', 'buffering', 'paused'])
/** A picture that was on: going from one of these to failed or ended is a stop, and opens the guide. */
const WAS_ON: ReadonlySet<TvState> = new Set<TvState>(['playing', 'buffering', 'paused'])
/** The player is asked what it is doing every tick while a channel starts, and every fourth one after. */
const SLOW_POLL_TICKS = 4
/** A live Twitch channel on this long has its raids followed: flipping through channels costs no calls (spec, raid rule 2). */
export const FOLLOW_AFTER_MS = 5_000
/**
 * A raid's hop still starting after this long gets a new Twitch player, once (raid rule 7): the old one may have died trying
 * to follow the raid itself. A channel change plays in 2 to 3 s on the Gen 5, so 15 s is well past a slow one.
 */
export const HOP_REBUILD_MS = 15_000

/** The computer's remote panel, as the keys the TV's own remote sends ('guide' is worked out from what is open). */
const KEY_NAMES: Record<Exclude<RemoteKey, 'guide'>, string> = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', ok: 'Enter', back: 'BrowserBack' }

const sameReport = (a: EngineReport, b: EngineReport) => (Object.keys({ ...a, ...b }) as (keyof EngineReport)[]).every((k) => a[k] === b[k])

export interface TvAppProps {
  engines: Engines
  sendNow(message: NowMessage): void
  leave(): void
  /** A message from a computer, with the Cast sender it came from (a sign-in belongs to that sender). */
  onMessage(listener: (message: ToTv, senderId: string) => void): () => void
  /** The TV's Twitch sign-in; without one, the TV is never signed in (Twitch Live is the computer's list, as before). */
  twitch?: TwitchSignIn
  /** Makes the raid watch, once, with the TV's own hop; without it, a raid is not followed. */
  raids?: (onRaid: (raid: Raid) => void) => RaidWatch
  /** Whether a Cast sender is still connected. A page that reloads comes back as another sender, so what the first one left has nobody to take it back. */
  connected?: (senderId: string) => boolean
}

/** A list a computer sent, with the Cast sender it came from. */
interface Sent<T> {
  entries: T[]
  from: string
}

/** The channel a raid moved the TV to, who raided, whether it has had its one new player, and whether it has played. */
interface Hop {
  channel: CastChannel
  fromName: string
  rebuilt: boolean
  /** Once on, the hop is done: a later failure is the channel's own, and gets the stop guide like any other. */
  played: boolean
}

const NEVER_SIGNED_IN_VIEW: SignInView = { given: false, signedIn: false, user: null, own: null, failing: false, ids: new Map(), warnings: new Map() }
const NEVER_SIGNED_IN: TwitchSignIn = {
  give: () => {},
  forget: () => {},
  wentOffline: () => {},
  lookUp: () => {},
  helix: async () => ({ status: 0, body: null }),
  view: () => NEVER_SIGNED_IN_VIEW,
  subscribe: () => () => {},
  dispose: () => {},
}
const NO_YOUTUBE: YoutubeListEntry[] = []
const ALWAYS = () => true

/** A panel in its squeeze-back box, or where its own styles put it when the picture is full. */
function Slot({ rect, children }: { rect: Rect | undefined; children: ReactNode }) {
  if (!rect) return <>{children}</>
  return (
    <div className="tv-slot" style={boxStyle(rect)}>
      {children}
    </div>
  )
}

/** Whether a tick changed anything that shows, so the page is not drawn again four times a second for nothing. */
function sameToSee(a: RemoteState, b: RemoteState): boolean {
  return (
    a.pending === b.pending &&
    a.card === b.card &&
    a.bar === b.bar &&
    a.guide?.key === b.guide?.key &&
    a.guide?.id === b.guide?.id &&
    a.guide?.group === b.guide?.group &&
    a.guide?.row === b.guide?.row
  )
}

/** A recording, or a video that is not live: OK shows its player bar. */
const seekableKind = (channel: CastChannel | null): boolean => channel?.kind === 'twitch-vod' || (channel?.kind === 'youtube' && !channel.live)

const platformOf = (channel: CastChannel): string | null => (channel.kind === 'twitch' || channel.kind === 'twitch-vod' ? 'Twitch' : channel.kind === 'youtube' ? 'YouTube' : null)

/** PRISM on the TV: the picture is one of three players; everything PRISM draws, and the remote, is here. */
export default function TvApp({ engines, sendNow, leave, onMessage, twitch = NEVER_SIGNED_IN, raids, connected = ALWAYS }: TvAppProps) {
  const [tuner] = useState(() => createTuner(engines, () => performance.now()))
  const view = useSyncExternalStore(tuner.subscribe, tuner.view)
  const { list, refreshIfOld } = useChannelList()
  const [favorites, setFavorites] = useState<string[]>([])
  const [group, setGroup] = useState<string | null>(null)
  const signIn = useSyncExternalStore(twitch.subscribe, twitch.view)
  /** The computer's last Twitch Live, with when it came: shown unless the TV's own fetch works (or is newer). */
  const [sentTwitch, setSentTwitch] = useState<(Sent<TwitchListEntry> & { at: number }) | null>(null)
  const [sentYoutube, setSentYoutube] = useState<Sent<YoutubeListEntry> | null>(null)
  const youtubeList = sentYoutube?.entries ?? NO_YOUTUBE
  // The same list keeps its identity from fetch to fetch, so an unchanged answer rebuilds nothing.
  const twitchLive = twitchLiveFrom(signIn, sentTwitch)
  const pushed = useMemo<PushedLists>(() => ({ twitchLive, youtube: youtubeList }), [twitchLive, youtubeList])
  const [hand, setHand] = useState(REMOTE_START)
  const [notice, setNotice] = useState<string | null>(null)
  /** The channel whose picture has just started: its name stays a moment. */
  const [fresh, setFresh] = useState<CastChannel | null>(null)
  /** When the current channel was tuned, and how long its picture took to start. */
  const [timing, setTiming] = useState<{ tuneAt: number; startedInMs: number | null }>({ tuneAt: 0, startedInMs: null })
  /** What the player said last, and when; and where the picture is, for the player bar. */
  const [player, setPlayer] = useState<{ report: EngineReport; at: number }>(() => ({ report: engines.stream.report(), at: performance.now() }))
  const [position, setPosition] = useState<number | null>(null)
  const qr = useQrStyle()
  /** The last key, message from the computer or change of state: the idle close counts from it. */
  const quietSince = useRef(0)
  useLayoutEffect(() => {
    quietSince.current = performance.now()
  }, [])
  /** Paused and quiet for long: only the still picture stays on screen. */
  const [hidden, setHidden] = useState(false)

  /** The player of what is on: the one to ask what it is doing. */
  const liveEngine = useCallback(() => {
    const channel = tuner.view().channel
    return engines[channel ? engineFor(channel.kind) : 'stream']
  }, [tuner, engines])

  const surf = useMemo(() => surfFor(view.channel, list, favorites, group, pushed), [view.channel, list, favorites, group, pushed])
  const context = useMemo<RemoteContext>(
    () => ({
      surf: surf.entries,
      groups: guideGroups(list, favorites, pushed),
      playingId: view.channel ? entryId(view.channel) : null,
      retry: view.state === 'failed' || view.state === 'ended',
      onAir: view.channel !== null,
      seekable: seekableKind(view.channel) && view.state !== 'failed' && view.state !== 'ended',
      paused: view.state === 'paused',
    }),
    [surf, list, favorites, pushed, view],
  )

  // The remote is worked out when a key arrives, from what stands then; the state drawn follows it.
  const handNow = useRef<RemoteState>(REMOTE_START)
  const contextNow = useRef(context)
  const surfNow = useRef(surf)
  useLayoutEffect(() => {
    contextNow.current = context
    surfNow.current = surf
  }, [context, surf])
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const say = useCallback((text: string, ms: number) => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current)
    setNotice(text)
    noticeTimer.current = setTimeout(() => setNotice(null), ms)
  }, [])

  /** Seek from where the picture is now, inside the recording. */
  const seekBy = useCallback(
    (seconds: number) => {
      const sample: EngineSample | null = liveEngine().sample()
      if (!sample) return
      const length = liveEngine().report().duration
      const target = Math.max(0, sample.time + seconds)
      tuner.control('seek', typeof length === 'number' && length > 0 ? Math.min(target, length) : target)
    },
    [tuner, liveEngine],
  )

  const handle = useCallback(
    (event: RemoteEvent, at: number): boolean => {
      const before = handNow.current
      const result = remote(before, event, at, contextNow.current)
      handNow.current = result.state
      if (event.type !== 'tick' && (result.claimed || event.type === 'taken')) quietSince.current = performance.now()
      if (event.type !== 'tick' || !sameToSee(before, result.state)) setHand(result.state)
      // A new press takes a notice away; a key that is only being held does not.
      if ((event.type === 'keydown' || event.type === 'press') && result.claimed && !result.state.lastKey?.repeating) setNotice(null)
      for (const effect of result.effects) {
        if (effect.type === 'tune') tuner.tune(effect.entry.channel)
        else if (effect.type === 'control') tuner.control(effect.action)
        else if (effect.type === 'seekBy') seekBy(effect.seconds)
        else if (effect.type === 'refreshList') refreshIfOld()
        else if (effect.type === 'noList') say('The channel list is not available right now', NO_LIST_MS)
        else if (effect.type === 'backHint') say('Press Back again to leave', BACK_AGAIN_MS)
        else if (effect.type === 'leave') leave()
      }
      return result.claimed
    },
    [tuner, refreshIfOld, say, leave, seekBy],
  )

  // For the tuner's listener, which outlives any one handle.
  const handleNow = useRef(handle)
  useLayoutEffect(() => {
    handleNow.current = handle
  }, [handle])

  // Raids (spec "Following a raid"): one watch for the page's life, told which live Twitch channel to listen to.
  const [makeRaids] = useState(() => raids)
  const raidWatch = useRef<RaidWatch | null>(null)
  const [raidStatus, setRaidStatus] = useState<RaidStatus | null>(() => (raids ? 'off' : null))
  const [hop, setHop] = useState<Hop | null>(null)
  /** The hop as the tuner's listener and the timers see it, kept with the state drawn. */
  const hopNow = useRef<Hop | null>(null)
  const keepHop = useCallback((next: Hop | null) => {
    hopNow.current = next
    setHop(next)
  }, [])
  /** The hop's channel again on a new Twitch player: once, only before it has played, and only while it is still the channel on. */
  const rebuild = useCallback(() => {
    const current = hopNow.current
    if (!current || current.rebuilt || current.played || tuner.view().channel !== current.channel) return
    keepHop({ ...current, rebuilt: true })
    // The same channel, so the tuner's listener sees no change of channel: the start is counted from the new player here.
    setTiming({ tuneAt: performance.now(), startedInMs: null })
    tuner.tune(current.channel, { fresh: true })
  }, [tuner, keepHop])
  const onRaid = useCallback(
    (raid: Raid) => {
      const playing = tuner.view().channel
      // A raid from a channel the viewer has left (it began as they flipped) is not theirs to follow, nor is one that comes
      // while a flip they pressed is still waiting to tune: theirs wins, as it does over a stop.
      if (playing?.kind !== 'twitch' || playing.login !== raid.fromLogin || handNow.current.pending) return
      const target: CastChannel = { kind: 'twitch', login: raid.toLogin, name: raid.toName, logo: null }
      // Its content warning, with the id the raid gave: the tune below asks again, which the sign-in finds in hand.
      twitch.lookUp(raid.toLogin, raid.toId)
      keepHop({ channel: target, fromName: raid.fromName, rebuilt: false, played: false })
      tuner.tune(target)
      handle({ type: 'hopped' }, performance.now())
    },
    [tuner, keepHop, handle, twitch],
  )
  const onRaidNow = useRef(onRaid)
  useLayoutEffect(() => {
    onRaidNow.current = onRaid
  }, [onRaid])
  useEffect(() => {
    if (!makeRaids) return
    const watch = makeRaids((raid) => onRaidNow.current(raid))
    raidWatch.current = watch
    const off = watch.subscribe(() => setRaidStatus(watch.status()))
    return () => {
      off()
      watch.dispose()
      if (raidWatch.current === watch) raidWatch.current = null
    }
  }, [makeRaids])
  // Listened to once a live Twitch channel has been on 5 s while signed in; anything else stops the listening at once.
  const followLogin = signIn.signedIn && view.channel?.kind === 'twitch' ? view.channel.login : null
  const followUser = followLogin === null ? null : signIn.user
  /** The channel and account the watch was last told to follow. */
  const followed = useRef<{ login: string; user: string | null } | null>(null)
  useEffect(() => {
    const watch = raidWatch.current
    if (!watch) return
    if (followLogin === null) {
      followed.current = null
      watch.follow(null)
      return
    }
    // Another account's token took over (newest wins): the socket and its subscription were made for the one before, so
    // they close and the same channel is followed again at once on the new account's (it has been on 5 s already).
    const before = followed.current
    if (before !== null && before.user !== followUser) {
      watch.follow(null)
      followed.current = null
      if (before.login === followLogin) {
        followed.current = { login: followLogin, user: followUser }
        watch.follow(followLogin)
        return
      }
    }
    const timer = setTimeout(() => {
      followed.current = { login: followLogin, user: followUser }
      watch.follow(followLogin)
    }, FOLLOW_AFTER_MS)
    return () => clearTimeout(timer)
  }, [followLogin, followUser])
  // A Twitch channel the TV tunes, by any way (the guide, the computer, a raid): whether it carries a content warning. The
  // list's channels are answered already; the sign-in asks Twitch about the rest, once it is signed in.
  const lookFor = signIn.signedIn && view.channel?.kind === 'twitch' ? view.channel.login : null
  useEffect(() => {
    if (lookFor !== null) twitch.lookUp(lookFor)
  }, [lookFor, twitch])
  // A hop still starting after 15 s may be on a player that died following the raid: it gets a new one.
  const hopWaiting = hop !== null && !hop.rebuilt && !hop.played ? hop.channel : null
  useEffect(() => {
    if (hopWaiting === null) return
    const timer = setTimeout(() => {
      if (tuner.view().state === 'tuning') rebuild()
    }, HOP_REBUILD_MS)
    return () => clearTimeout(timer)
  }, [hopWaiting, tuner, rebuild])

  // Layout effects: a load or a key can arrive as soon as the page is there.
  useLayoutEffect(
    () =>
      engines.stream.onSenderLoad((stream, data) => {
        if (data) {
          setFavorites(data.favorites)
          setGroup(data.group)
        }
        tuner.adopt(stream)
        handle({ type: 'taken' }, performance.now())
      }),
    [engines, tuner, handle],
  )

  useLayoutEffect(
    () =>
      onMessage((message, senderId) => {
        quietSince.current = performance.now()
        const at = performance.now()
        if (message.type === 'context') setFavorites(message.favorites)
        else if (message.type === 'twitch-sign-in') twitch.give(message.token, senderId)
        else if (message.type === 'lists') {
          const { twitchLive: sentLive, youtube } = message
          if (sentLive) setSentTwitch({ entries: sentLive, at: Date.now(), from: senderId })
          if (youtube) setSentYoutube({ entries: youtube, from: senderId })
        } else if (message.type === 'forget') {
          const theirs = (id: string) => id === senderId || !connected(id)
          twitch.forget(theirs)
          setSentTwitch((sent) => (sent && theirs(sent.from) ? null : sent))
          setSentYoutube((sent) => (sent && theirs(sent.from) ? null : sent))
        }
        else if (message.type === 'watch') {
          tuner.tune(message.channel)
          handle({ type: 'taken' }, at)
        } else if (message.type === 'control') tuner.control(message.action, message.value)
        else if (message.type === 'key') {
          // Guide: closes an open guide; otherwise opens it (from a recording, through its bar: OK, then Down).
          if (message.key !== 'guide') handle({ type: 'press', key: KEY_NAMES[message.key] }, at)
          else if (handNow.current.guide) handle({ type: 'press', key: 'BrowserBack' }, at)
          // With the bar open, OK would pause the recording: Down is the bar's own way to the guide.
          else if (handNow.current.bar) handle({ type: 'press', key: 'ArrowDown' }, at)
          else {
            handle({ type: 'press', key: 'Enter' }, at)
            if (handNow.current.bar) handle({ type: 'press', key: 'ArrowDown' }, at)
          }
        }
      }),
    [onMessage, tuner, handle, twitch, connected],
  )

  useLayoutEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const type = event.type === 'keyup' ? 'keyup' : 'keydown'
      if (!handle({ type, key: event.key }, event.timeStamp)) return
      event.preventDefault()
      event.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('keyup', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('keyup', onKey, true)
    }
  }, [handle])

  // The player is asked only while a debug line or the player bar is on screen: nothing is drawn again for words nobody sees.
  const debugShown = useRef(false)
  const barShown = useRef(false)
  /** The wall clock for the age of the TV's own Twitch Live: moved once a second while a token has come and the line shows. */
  const [wallNow, setWallNow] = useState(() => Date.now())
  useEffect(() => {
    if (!signIn.given) return
    const id = setInterval(() => {
      if (debugShown.current) setWallNow(Date.now())
    }, 1_000)
    return () => clearInterval(id)
  }, [signIn.given])
  // What is open over the picture, for PRISM's mirror: the newest, the one last told, and the way to tell it again.
  const uiNow = useRef<TvUi | null>(null)
  const toldUi = useRef<TvUi | null>(null)
  const tellNow = useRef<(() => void) | null>(null)
  useEffect(() => {
    let slow = 0
    const id = setInterval(() => {
      const now = performance.now()
      tuner.tick(now)
      handle({ type: 'tick' }, now)
      const seen = tuner.view()
      const idle = idleAction(seen.state, seen.channel !== null, quietSince.current, now)
      if (idle === 'close') {
        quietSince.current = now
        leave()
      }
      setHidden(idle === 'hide')
      if (barShown.current) {
        const sample = liveEngine().sample()
        setPosition(sample ? sample.time : null)
      }
      if (!debugShown.current && !barShown.current) return
      const starting = seen.state === 'tuning' || seen.state === 'buffering'
      slow = (slow + 1) % SLOW_POLL_TICKS
      if (starting || slow === 0 || barShown.current) {
        const report = liveEngine().report()
        setPlayer((before) => (sameReport(before.report, report) && !starting ? before : { report, at: now }))
      }
    }, TICK_MS)
    return () => clearInterval(id)
  }, [tuner, handle, leave, liveEngine])

  // The card shows the style the owner chose in /admin: asked again each time it comes up.
  const cardAt = hand.card?.at ?? null
  const { ask } = qr
  useEffect(() => {
    if (cardAt !== null) ask()
  }, [cardAt, ask])

  // What PRISM is told, and the moment a picture starts.
  useLayoutEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    let last = tuner.view()
    const tell = () => {
      const channel = last.channel
      const report = liveEngine().report()
      // A position only means something in a recording or an ordinary video; a live video's grows with the stream.
      const sample = seekableKind(channel) ? liveEngine().sample() : null
      sendNow({
        v: 1,
        type: 'now',
        id: channel ? channelId(channel) : null,
        name: channel?.name ?? '',
        state: last.state,
        kind: channel?.kind ?? 'hls',
        login: channel?.kind === 'twitch-vod' ? channel.login : null,
        reason: last.reason,
        surf: channel ? { list: surfNow.current.key, name: surfNow.current.name, count: surfNow.current.entries.length } : null,
        quality: channel ? qualityLabel(report) : null,
        at: sample ? sample.time : null,
        duration: sample && typeof report.duration === 'number' ? report.duration : null,
        ui: uiNow.current,
      })
      toldUi.current = uiNow.current
    }
    tellNow.current = tell
    tell()
    const off = tuner.subscribe(() => {
      const before = last
      last = tuner.view()
      tell()
      if (last.state !== before.state || last.channel !== before.channel) quietSince.current = performance.now()
      const at = performance.now()
      if (last.channel !== before.channel) {
        setTiming({ tuneAt: at, startedInMs: null })
        // The new channel's own first words, never the last one's: a tune made here is announced before the engine has started
        // it, so the engine would still answer for the channel before.
        setPlayer({ report: { engine: liveEngine().report().engine, step: null }, at })
        setPosition(null)
      } else if (last.state === 'playing') setTiming((t) => (t.startedInMs === null ? { ...t, startedInMs: at - t.tuneAt } : t))
      // A Twitch channel that has ended: a signed-in TV fetches who is live early, so the guide is current.
      if (last.channel?.kind === 'twitch' && last.state === 'failed' && last.reason === 'offline' && before.state !== 'failed') twitch.wentOffline()
      // A picture that was on and stopped for good opens the guide on the channel after it (a tune that never started does not).
      if (last.channel && last.channel === before.channel && WAS_ON.has(before.state) && (last.state === 'failed' || last.state === 'ended')) {
        handleNow.current({ type: 'stopped', groupKey: guideKeyFor(last.channel, surfNow.current), stoppedId: entryId(last.channel) }, at)
      }
      // After a stall too: closing the moment the picture moved again flashed the banner and the squeeze (the owner, 2026-12-03).
      if (last.state === 'playing' && (before.state === 'tuning' || before.state === 'failed' || before.state === 'buffering')) {
        if (timer) clearTimeout(timer)
        setFresh(last.channel)
        timer = setTimeout(() => setFresh(null), BANNER_MS)
      }
      // A raid's hop is forgotten once another channel is on, and done once it plays. Before that, it gets its new player at
      // once if it fails unexplained, or says offline: the raider's own late offline can be taken as the hop's answer.
      // Last, as a new player tunes again and so calls this listener again from inside it.
      const hopped = hopNow.current
      if (hopped && last.channel !== hopped.channel) keepHop(null)
      else if (hopped && !hopped.played && last.state === 'playing') keepHop({ ...hopped, played: true })
      else if (hopped && !hopped.rebuilt && !hopped.played && last.state === 'failed' && (last.reason === null || last.reason === 'offline') && before.state !== 'failed') rebuild()
    })
    return () => {
      off()
      if (timer) clearTimeout(timer)
    }
  }, [tuner, sendNow, liveEngine, twitch, keepHop, rebuild])

  const { channel, state, reason } = view
  /** HLS / DASH only: the share card and the list's own row (flag, group) are the streams'. */
  const stream = channel && !isEmbed(channel) ? channel : null
  const entryOf = (id: string | null) => (id === null ? null : (list?.streams.find((s) => s.id === id) ?? null))
  const groupOf = (id: string | null) => {
    const index = entryOf(id)?.groups[0]
    return index === undefined ? null : (list?.groups[index] ?? null)
  }
  const labelOf = (shown: CastChannel) => (isEmbed(shown) ? platformOf(shown) : groupOf(shown.id))

  const preview = hand.pending?.entry ?? null
  // Placed again in the groups of this moment: the list can have changed since the last key.
  const guide = hand.guide && resolveGuide(hand.guide, context.groups)
  const card = hand.card && stream
  const bar = hand.bar && channel ? channel : null
  const named = preview ? preview.channel : channel && (SHOWS_STATE.has(state) || (state === 'playing' && fresh === channel)) ? channel : null
  // Twitch's labels say this live channel asks the viewer to accept a content warning, which the remote cannot reach. Its
  // failure is put down to that only when its picture never started: one that played and then stopped had got past it.
  const warned = channel?.kind === 'twitch' && hasWarning(signIn, channel.login)
  const neverStarted = warned && timing.startedInMs === null
  const message = channel === null || preview !== null || guide !== null || card || bar ? null : failureText(channel.name, state, reason, neverStarted)

  const liveOf = (shown: CastChannel) => (shown.kind === 'twitch' ? true : shown.kind === 'twitch-vod' ? false : shown.live)
  const playingId = channel ? entryId(channel) : null
  const surfAt = playingId === null ? -1 : context.surf.findIndex((s) => s.id === playingId)
  const twitchSource = signIn.own !== null && twitchLive === signIn.own.entries ? 'tv' : 'sent'
  const signInText = signInLine(signIn, twitchSource, wallNow, raidStatus)
  const hopHere = hop !== null && channel === hop.channel ? hop : null
  const hopNote = hopHere && state === 'tuning' ? `Raid from ${hopHere.fromName}` : null
  // It wins over the raid's note: it is what explains the screen the viewer sees.
  const warningNote = warned && state === 'tuning' ? WARNING_WORD : null
  const raidText = hopHere?.rebuilt ? 'raid: new player' : null
  const playerLine = channel
    ? debugLine({
        state,
        sinceTuneMs: player.at - timing.tuneAt,
        startedInMs: timing.startedInMs,
        report: player.report,
        kind: channel.kind,
        live: liveOf(channel),
        place: surfAt === -1 ? null : { at: surfAt + 1, of: context.surf.length },
      }) || null
    : null
  const debug = channel ? [playerLine, signInText, raidText].filter((part): part is string => Boolean(part)).join(' · ') || null : null
  // The bar reads the player itself as it opens; the ticks after (setPosition) draw it again as the picture moves.
  const barSample = bar ? liveEngine().sample() : null
  const barLength = bar ? liveEngine().report().duration : undefined
  void position

  const showsDebug = Boolean(debug) && (Boolean(guide && channel) || Boolean(named && !guide && !card && !preview && !bar) || Boolean(message))
  const ui: TvUi | null = guide ? 'guide' : bar ? 'bar' : card ? 'card' : null
  useLayoutEffect(() => {
    debugShown.current = showsDebug
    barShown.current = bar !== null
    uiNow.current = ui
    if (ui !== toldUi.current) tellNow.current?.()
  })
  const tellEvery = ui === 'bar' ? BAR_TELL_MS : seekableKind(channel) && state === 'playing' ? PLAYING_TELL_MS : null
  useEffect(() => {
    if (tellEvery === null) return
    const id = setInterval(() => tellNow.current?.(), tellEvery)
    return () => clearInterval(id)
  }, [tellEvery])

  // Squeeze-back: a picture that is on (starting, playing, paused) is never covered; PRISM's panels go beside it.
  const pictureOn = channel !== null && (state === 'tuning' || state === 'playing' || state === 'buffering' || state === 'paused')
  // A notice takes the band while a picture plays ("Press Back again to leave" must be read whole); the banner comes back after.
  const bannerUp = Boolean(named && !guide && !card && !bar && !(notice !== null && pictureOn))
  const size = hidden ? 'full' : pictureSize({ guide: Boolean(guide), card: Boolean(card), banner: bannerUp, notice: notice !== null, bar: bar !== null, playing: pictureOn })
  useLayoutEffect(() => {
    // Cast's own player is outside this page's React tree: it takes the same box through this attribute (tv.css).
    document.documentElement.dataset.picture = size
  }, [size])
  const slot = (panel: Panel): Rect | undefined => (size === 'full' ? undefined : BOXES[size].panels[panel])

  if (hidden) {
    // Paused and quiet for 10 minutes: only the still picture, until a key or the close at 30.
    return (
      <div className="tv">
        <div className="tv-picture" style={boxStyle(BOXES.full.picture)} />
      </div>
    )
  }

  return (
    <div className="tv">
      <div className="tv-picture" style={boxStyle(BOXES[size].picture)} />
      {channel === null && (
        <div className="tv-start">
          <PrismMark variant="icon" className="tv-start-mark" />
          <p className="tv-start-name">PRISM</p>
          <p className="tv-small">Pick a stream in PRISM</p>
        </div>
      )}
      {message && (
        <div className="tv-message">
          <p role="alert">{message}</p>
          {debug && <p className="tv-debug">{debug}</p>}
        </div>
      )}
      {(guide || (named && !card) || card || bar) && (
        <Slot rect={slot('clock')}>
          <TvClock />
        </Slot>
      )}
      {guide && (
        <Slot rect={slot('guide')}>
          <TvGuide groups={context.groups} at={guide} playingId={context.playingId} isWarned={(login) => hasWarning(signIn, login)} />
        </Slot>
      )}
      {guide && channel && (
        <Slot rect={slot('now')}>
          <TvBanner
            name={channel.name}
            entry={stream ? entryOf(stream.id) : null}
            group={labelOf(channel)}
            state={state}
            live={liveOf(channel)}
            debug={debug}
            note={stopText(channel.name, state, reason, neverStarted) ?? warningNote ?? hopNote}
            compact
          />
        </Slot>
      )}
      {bannerUp && named && (
        <Slot rect={slot('banner')}>
          <TvBanner
            name={named.name}
            entry={isEmbed(named) ? null : entryOf(named.id)}
            group={labelOf(named)}
            state={preview ? null : state}
            live={preview ? true : liveOf(named)}
            debug={preview ? null : debug}
            note={preview ? null : (warningNote ?? hopNote)}
            band={size === 'banner'}
          />
        </Slot>
      )}
      {bar && (
        <Slot rect={slot('banner')}>
          <TvPlayerBar
            name={bar.name}
            at={barSample ? barSample.time : null}
            duration={typeof barLength === 'number' && barLength > 0 ? barLength : null}
            paused={state === 'paused'}
            markers={(bar.kind === 'youtube' || bar.kind === 'twitch-vod') && bar.markers ? bar.markers : []}
          />
        </Slot>
      )}
      {card && (
        <Slot rect={slot('card')}>
          <TvShareCard stream={card} entry={entryOf(card.id)} group={groupOf(card.id)} qrStyle={qr.style} notWorking={state === 'failed' || state === 'ended'} />
        </Slot>
      )}
      {notice && (
        <Slot rect={slot('notice')}>
          <p role="status" className="tv-notice">
            {notice}
          </p>
        </Slot>
      )}
    </div>
  )
}
