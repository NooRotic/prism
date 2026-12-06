import type { TvEntry } from './entries'
import { step, type GuideGroup } from './surf'

/**
 * The TV remote's rules, with no TV in them. Measured on a Google TV Streamer: a held key repeats as plain `keydown`s (the
 * first after 400 ms, then about every 50) and the `repeat` flag is never set, so a press is told from a hold by time alone.
 * `keyup` takes no part in that: a device may send one with every repeat. It is only claimed, so that the device does not
 * act on the release of a key whose press was PRISM's.
 *
 * Times are the events' own (`event.timeStamp`), so a busy moment of the device does not stretch the gaps between keys.
 */

/** The same key this soon after its previous keydown is still held: longer than the 400 ms to the first repeat. */
const FIRST_REPEAT_MS = 600
/** The same once it is repeating: longer than the slowest gap seen between repeats (180 ms). */
const NEXT_REPEAT_MS = 300
/** Moving: one step per this, however fast the key repeats. */
const STEP_MS = 100
/** A flip with the guide closed is tuned this long after the last step: a start takes seconds, so none is wasted on the way. */
const TUNE_AFTER_MS = 600
const GUIDE_CLOSES_MS = 15_000
/** The share card goes away by itself after this. */
export const CARD_MS = 30_000
export const BACK_AGAIN_MS = 3_000
/** The player bar goes away by itself this long after its last key. */
export const BAR_CLOSES_MS = 6_000
/** Seeking with Left / Right held in the bar: one step per this. */
export const SEEK_STEP_MS = 250
export const SEEK_BACK_S = 10
export const SEEK_AHEAD_S = 30

export interface RemoteContext {
  surf: TvEntry[]
  groups: GuideGroup[]
  playingId: string | null
  /** What is tuned is not working (it failed or ended): choosing it again is a way to try again. */
  retry: boolean
  /** Something is tuned or playing: there is something for the share card to show. */
  onAir: boolean
  /** What plays is a recording or a video with a known length: OK shows the player bar, not the guide. */
  seekable?: boolean
  paused?: boolean
}

/** Where the guide stands: what it is, and where that was last seen (the list can change under an open guide). */
export interface GuidePosition {
  key: string
  id: string
  group: number
  row: number
}

export interface RemoteState {
  guide: GuidePosition | null
  /** A flip with the guide closed that waits to be tuned. */
  pending: { entry: TvEntry; at: number } | null
  lastKey: { key: string; at: number; repeating: boolean } | null
  lastStepAt: number
  backArmedAt: number | null
  lastInputAt: number
  /** Keys whose press was claimed and whose release has not been seen. */
  down: readonly string[]
  /** The share card (what is on, with its QR code), and when it came up. */
  card: { at: number } | null
  /** The player bar of a recording or video, and when its last key came. */
  bar: { at: number } | null
  /** The open guide is the one a stopped picture opened: a raid hop closes it. False whenever the guide is closed. */
  stopGuide: boolean
}

export const REMOTE_START: RemoteState = { guide: null, pending: null, lastKey: null, lastStepAt: -Infinity, backArmedAt: null, lastInputAt: 0, down: [], card: null, bar: null, stopGuide: false }

export type RemoteEvent =
  | { type: 'keydown' | 'keyup'; key: string }
  /** A key of the computer's remote panel: one press, never held, whatever came just before. */
  | { type: 'press'; key: string }
  | { type: 'tick' }
  /** The computer tuned the TV: a flip that was waiting is out of date. */
  | { type: 'taken' }
  /** A picture that was on stopped for good (failed or ended): the guide opens on its group, on the channel after it. */
  | { type: 'stopped'; groupKey: string; stoppedId: string | null }
  /** The TV followed a raid: as taken, and the guide a stop opened closes. */
  | { type: 'hopped' }

export type RemoteEffect =
  | { type: 'tune'; entry: TvEntry }
  | { type: 'preview'; entry: TvEntry }
  | { type: 'backHint' }
  | { type: 'leave' }
  | { type: 'noList' }
  | { type: 'refreshList' }
  | { type: 'control'; action: 'play' | 'pause' }
  | { type: 'seekBy'; seconds: number }

export interface RemoteResult {
  state: RemoteState
  effects: RemoteEffect[]
  /** The page takes this key; any other is left to Cast and the device. */
  claimed: boolean
}

const isBackKey = (key: string): boolean => key === 'BrowserBack' || key === 'GoBack' || key === 'Escape' || key === 'Backspace'

const place = (groups: GuideGroup[], group: number, row: number): GuidePosition => ({ key: groups[group].key, id: groups[group].entries[row].id, group, row })

/** Where a guide position is in these groups now: what it stood on if that is still there, otherwise the nearest place. */
export function resolveGuide(guide: GuidePosition, groups: GuideGroup[]): GuidePosition | null {
  if (groups.length === 0) return null
  const byKey = groups.findIndex((g) => g.key === guide.key)
  const group = byKey === -1 ? Math.min(guide.group, groups.length - 1) : byKey
  const { entries } = groups[group]
  const byId = entries.findIndex((entry) => entry.id === guide.id)
  return place(groups, group, byId === -1 ? Math.min(guide.row, entries.length - 1) : byId)
}

const rowOf = (group: GuideGroup, id: string | null): number => Math.max(0, group.entries.findIndex((entry) => entry.id === id))

/**
 * Where the guide opens after a stop: in the group with this key (the first group when there is none), on the row after the
 * stopped channel, going round; on the first row when the stopped channel has left the group. Null with no groups.
 */
export function guideAfterStop(groups: GuideGroup[], groupKey: string, stoppedId: string | null): GuidePosition | null {
  if (groups.length === 0) return null
  const group = Math.max(0, groups.findIndex((g) => g.key === groupKey))
  const { entries } = groups[group]
  const at = entries.findIndex((entry) => entry.id === stoppedId)
  return place(groups, group, at === -1 ? 0 : (at + 1) % entries.length)
}

/** The first group that holds the playing channel, standing on it; otherwise the first group's first row. */
function openGuide(ctx: RemoteContext): GuidePosition {
  const group = Math.max(0, ctx.groups.findIndex((g) => g.entries.some((entry) => entry.id === ctx.playingId)))
  return place(ctx.groups, group, rowOf(ctx.groups[group], ctx.playingId))
}

export function remote(previous: RemoteState, event: RemoteEvent, now: number, ctx: RemoteContext): RemoteResult {
  const state: RemoteState = { ...previous, guide: previous.guide && resolveGuide(previous.guide, ctx.groups) }
  // The bar belongs to a recording or a video: anything else playing now takes it away.
  if (state.bar && !ctx.seekable) state.bar = null
  const effects: RemoteEffect[] = []
  const done = (claimed: boolean): RemoteResult => {
    if (!state.guide) state.stopGuide = false
    return { state, effects, claimed }
  }

  if (event.type === 'taken' || event.type === 'hopped') {
    state.pending = null
    state.card = null
    state.bar = null
    if (event.type === 'hopped' && state.stopGuide) state.guide = null
    return done(false)
  }

  if (event.type === 'stopped') {
    // A flip that waits is the viewer already moving on; an open guide is already there.
    if (state.pending || state.guide) return done(false)
    const guide = guideAfterStop(ctx.groups, event.groupKey, event.stoppedId)
    if (!guide) return done(false)
    state.card = null
    state.bar = null
    state.guide = guide
    state.stopGuide = true
    // Its 15 s count starts now: a stop the tuner finds in its own tick is followed in the same task by that tick, whose
    // context still says the picture plays, so a guide counted from the last key would close before it ever drew.
    state.lastInputAt = now
    effects.push({ type: 'refreshList' })
    return done(false)
  }

  if (event.type === 'tick') {
    // While nothing plays the guide stays: the screen is never left empty (a stop opened it, or the viewer did).
    if (state.guide && !ctx.retry && now - state.lastInputAt >= GUIDE_CLOSES_MS) state.guide = null
    if (state.card && now - state.card.at >= CARD_MS) state.card = null
    if (state.bar && now - state.bar.at >= BAR_CLOSES_MS) state.bar = null
    if (state.pending && now - state.pending.at >= TUNE_AFTER_MS) {
      const { entry } = state.pending
      state.pending = null
      if (entry.id !== ctx.playingId || ctx.retry) effects.push({ type: 'tune', entry })
    }
    return done(false)
  }

  if (event.type === 'keyup') {
    const claimed = state.down.includes(event.key)
    if (claimed) state.down = state.down.filter((key) => key !== event.key)
    return done(claimed)
  }

  const back = isBackKey(event.key)
  const ok = event.key === 'Enter'
  const vertical = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0
  const sideways = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
  if (!back && !ok && vertical === 0 && sideways === 0) return { state: previous, effects: [], claimed: false }

  // A press from the computer is a whole press: never held, never part of a hold, and with no release to wait for.
  const pressed = event.type === 'press'
  if (!pressed && !state.down.includes(event.key)) state.down = [...state.down, event.key]
  const key = back ? 'Back' : event.key // one button can have two names
  const gap = state.lastKey ? now - state.lastKey.at : Infinity
  const held = !pressed && state.lastKey?.key === key && gap >= 0 && gap < (state.lastKey.repeating ? NEXT_REPEAT_MS : FIRST_REPEAT_MS)
  state.lastKey = { key, at: now, repeating: held }
  state.lastInputAt = now
  if (!back) state.backArmedAt = null

  if (state.bar) return barKey(state, effects, { back, ok, vertical, sideways, held, now }, ctx, done)

  if (back) {
    if (held) return done(true)
    if (state.card) {
      // Closing the card is all it does: it is not the first of two presses that leave.
      state.card = null
      state.backArmedAt = null
    } else if (state.guide) {
      state.guide = null
    } else if (state.backArmedAt !== null && now - state.backArmedAt <= BACK_AGAIN_MS) {
      state.backArmedAt = null
      effects.push({ type: 'leave' })
    } else {
      state.backArmedAt = now
      effects.push({ type: 'backHint' })
    }
    return done(true)
  }

  if (ok) {
    if (held) return done(true)
    state.card = null
    if (state.guide) {
      const chosen = ctx.groups[state.guide.group].entries[state.guide.row]
      state.guide = null
      if (chosen.id !== ctx.playingId || ctx.retry) effects.push({ type: 'tune', entry: chosen })
    } else if (ctx.seekable && !state.pending) {
      // A recording or a video: OK is its player bar. The guide is one Down away from there.
      state.bar = { at: now }
    } else {
      openTheGuide(state, effects, ctx)
    }
    return done(true)
  }

  // With the guide closed, Left and Right are the share card's, never Cast's: it would move about in the stream with nothing on
  // screen to say so. A flip that waits is tuned at once, so the card shows what will be on.
  if (sideways !== 0 && !state.guide) {
    if (held) return done(true)
    if (state.card) {
      state.card = null
    } else if (ctx.onAir || state.pending) {
      if (state.pending) {
        // As the tick would: a preview that came back to the channel that plays is not tuned again.
        const { entry } = state.pending
        if (entry.id !== ctx.playingId || ctx.retry) effects.push({ type: 'tune', entry })
        state.pending = null
      }
      state.card = { at: now }
    }
    return done(true)
  }
  if (vertical !== 0) state.card = null

  const sinceStep = now - state.lastStepAt
  if (!pressed && sinceStep >= 0 && sinceStep < STEP_MS) return done(true)
  state.lastStepAt = now

  if (state.guide) {
    const { groups } = ctx
    if (sideways !== 0) {
      const group = (state.guide.group + sideways + groups.length) % groups.length
      state.guide = place(groups, group, rowOf(groups[group], ctx.playingId))
    } else {
      const count = groups[state.guide.group].entries.length
      state.guide = place(groups, state.guide.group, (state.guide.row + vertical + count) % count)
    }
    return done(true)
  }

  const next = step(ctx.surf, state.pending?.entry.id ?? ctx.playingId, vertical)
  if (next === null) {
    if (!held) effects.push({ type: 'refreshList' })
    effects.push({ type: 'noList' })
  } else {
    state.pending = { entry: next, at: now }
    effects.push({ type: 'preview', entry: next })
  }
  return done(true)
}

function openTheGuide(state: RemoteState, effects: RemoteEffect[], ctx: RemoteContext): void {
  state.pending = null
  state.bar = null
  effects.push({ type: 'refreshList' })
  if (ctx.groups.length === 0) effects.push({ type: 'noList' })
  else state.guide = openGuide(ctx)
}

/** A key while the player bar is up: OK pauses or plays, Left / Right seek, Down goes to the guide, Up and Back close it. */
function barKey(
  state: RemoteState,
  effects: RemoteEffect[],
  key: { back: boolean; ok: boolean; vertical: number; sideways: number; held: boolean; now: number },
  ctx: RemoteContext,
  done: (claimed: boolean) => RemoteResult,
): RemoteResult {
  const { back, ok, vertical, sideways, held, now } = key
  if (back || vertical < 0) {
    state.bar = null
    state.backArmedAt = null
    return done(true)
  }
  if (vertical > 0) {
    if (!held) openTheGuide(state, effects, ctx)
    return done(true)
  }
  state.bar = { at: now }
  if (ok) {
    if (!held) effects.push({ type: 'control', action: ctx.paused ? 'play' : 'pause' })
    return done(true)
  }
  const sinceStep = now - state.lastStepAt
  if (held && sinceStep >= 0 && sinceStep < SEEK_STEP_MS) return done(true)
  state.lastStepAt = now
  effects.push({ type: 'seekBy', seconds: sideways < 0 ? -SEEK_BACK_S : SEEK_AHEAD_S })
  return done(true)
}
