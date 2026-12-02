# Casting phase 2, piece 1 (the TV) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The TV page plays Twitch live channels, Twitch VODs and YouTube videos beside HLS / DASH through one tuner, with squeeze-back, surfing within a kind, its own idle close, and the sender messages that drive it; tried on a staging copy before `/tv/` is replaced.

**Architecture:** Channels become a union (`CastChannel`); guide rows become `TvEntry`. The tuner holds three engines (Cast's player, one Twitch Embed SDK player, one YouTube IFrame player) and only one is live. Layout sizes come from one pure geometry table (`squeeze.ts`) so "nothing overlaps the picture" is a unit test. New namespace messages are parsed strictly in `messages.ts` on both sides.

**Tech Stack:** React 19 + TypeScript (the TV build, `vite.cast.config.ts`, no Tailwind), Cast receiver framework v3, Twitch Embed SDK, YouTube IFrame API, Vitest + React Testing Library, the cast lab (`tools/cast-lab`).

**Spec:** `docs/superpowers/specs/2026-11-29-casting-phase-2-design.md` (approved 2026-11-29). Hardware facts: `tools/cast-lab/FINDINGS.md`.

## Before Task 1

- PR #141 (the lab) is merged by the owner, and `feat/casting-phase-2` is rebased onto `main` (it then has `tools/cast-lab/`).
- Run the whole suite once and note the count: `node ./node_modules/vitest/vitest.mjs run` (the rtk wrapper swallows `npx vitest` output).

## Global Constraints

- Messages: namespace `urn:x-cast:tv.nooroticx.prism`, JSON, `v: 1`, parsed strictly, unknown types ignored; an unknown `now.reason` is read as none.
- Patterns: Twitch login `^[a-z0-9_]{3,25}$`, VOD id `^[0-9]{6,12}$`, YouTube id `^[A-Za-z0-9_-]{11}$`, names at most 100 characters, list entries at most 200 per list.
- Logos of Twitch / YouTube entries: https only, hosts `static-cdn.jtvnw.net`, `i.ytimg.com`, `yt3.ggpht.com`; anything else becomes `null`.
- No stream address on screen or in a log; the TV never holds a token and never calls Twitch's or YouTube's data APIs.
- Only one engine live at a time; moving between kinds stops the old one first.
- Never `transform: scale`, `opacity` below 1 or `filter` on the picture box or anything around it; it is resized by left / top / width / height.
- No PRISM element overlaps the picture box while a picture plays. Interface text no smaller than 24 px at 1280x720; panels inside the 5 % safe margin.
- Embed frames: `tabindex="-1"`, no fullscreen permission, `pointer-events: none` stays on `.tv`.
- The TV never mutes a player by itself (no "try muted" fallback).
- Commit messages carry no `Co-Authored-By` line (owner's rule); push and merge only on the owner's word.

## Review Focus

1. A flip lands on a follow that went offline: the TV says "<name> is offline. Press Up or Down for another channel." and the next ▲ moves on (test in Task 10).
2. The HLS page, while the TV plays Twitch, must not "follow the TV" to `/hls-dash/<login>` and Stop must not record a login as `stoppedOn` (test in Task 12).
3. ▲ ▲ ▲ quickly through Twitch Live: a late start from the channel before is not credited to the next one (test in Task 6).
4. A signed-out sender joins and sends empty lists: the TV keeps the follows it has (tests in Tasks 3 and 10).
5. Twitch → HLS → Twitch: the Twitch player is destroyed and built again, and Cast's STOPPED during the hand-over never shows the start screen (test in Task 5).

---

### Task 1: Step 1 in the lab: Twitch inside a PRISM-like page, resizing, ads, mature, play / pause (device gate)

**Files:**
- Modify: `tools/cast-lab/site/index.html` (a test 8, `twitch-prism`)
- Modify: `tools/cast-lab/site/sender.html` (button 8)
- Modify: `tools/cast-lab/FINDINGS.md` (a section "PRISM's page", filled from the owner's run)

**Interfaces:** none in `src/`. Produces the measured answers Tasks 6, 8 and 10 read: whether stacking inside a full-screen layer works, whether a playing picture survives resizing (snapped and animated), Twitch's quality per size, how an ad and a mature channel show up, whether the remote's play / pause key reaches the page.

- [ ] **Step 1: Add test 8 to the lab page.** `ARMS` gains `'twitch-prism'`, label "Twitch inside a PRISM-like page". It builds, under `body`: a `div.tv` (`position: fixed; inset: 0; z-index: 2147483647; pointer-events: none`) whose first child is the Twitch box, injects `touch-controls { opacity: 0 }`, and runs the embed as test 7 does (one player, `setChannel` on ▲ ▼ through the channel list). Then a timed sequence, each size held 10 s and logged (`getPlaybackStats()` videoResolution, fps, skippedFrames, `isPaused()`, IO v2 visibility): full → banner (left 9 %, top 2 %, width 82 %) → guide (left 37 %, top 5 %, width 58 %) → full, snapped; then the same with `transition: left .3s, top .3s, width .3s, height .3s`. Every key logs `key`, `waited`, and is listed raw, so `MediaPlayPause` / `MediaPlay` / `MediaPause` show if they arrive. A last step plays a VOD on the same player with `setVideo('v<id>', 60)` and, if that does not play within 15 s, `setVideo('<id>', 60)` (the owner types a VOD id into a new "VOD id" field), and logs which form played.
- [ ] **Step 2: Add button 8** ("8 Twitch, PRISM-like page") to `sender.html`, and a line in the instructions: "Test 8: type a mature channel as one of the three to see its gate; leave it running 2 minutes for an ad; press the remote's play / pause once."
- [ ] **Step 3: Check it in the browser pane** with the stand-in layer from the lab README: test 8 plays, the sequence logs three sizes twice, keys log `waited`.
- [ ] **Step 4: Upload** with the owner's go: `node tools/cast-lab/upload.mjs --go`, then `curl` both pages and `cmp` against the files (byte-identical).
- [ ] **Step 5: Owner runs test 8 on the Gen 5** and pastes the log. Record in `FINDINGS.md` under "PRISM's page": stacking (plays / does not), each size snapped and animated (paused? fps, resolution, skipped frames), the ad signal if any (events, stats while it plays), the mature gate (events, stats, does it ever play), the play / pause key (arrives / does not, and its `key` name), the `setVideo` id form that played.
- [ ] **Step 6: Gate.** If Twitch does not play inside `.tv`: stop and bring it to the owner (the stacking is redesigned before anything else). Otherwise commit.

```bash
git add tools/cast-lab
git commit -m "chore(cast-lab): test 8, Twitch inside a PRISM-like page: resizing, ads, mature channels, play / pause"
```

---

### Task 2: Channels and entries

**Files:**
- Modify: `src/lib/cast/messages.ts`
- Create: `src/lib/cast/entries.ts`
- Test: `src/lib/cast/__tests__/messages.test.ts`, `src/lib/cast/__tests__/entries.test.ts`

**Interfaces:**
- Produces (in `messages.ts`):
  ```ts
  export type ChannelKind = 'hls' | 'dash' | 'twitch' | 'twitch-vod' | 'youtube'
  export type EmbedChannel =
    | { kind: 'twitch'; login: string; name: string; logo: string | null }
    | { kind: 'twitch-vod'; videoId: string; name: string; login: string | null; at: number }
    | { kind: 'youtube'; videoId: string; name: string; live: boolean; logo: string | null; at: number }
  export type CastChannel = CastStream | EmbedChannel   // CastStream is unchanged ('hls' | 'dash')
  export const isEmbed: (channel: CastChannel) => channel is EmbedChannel
  export function channelId(channel: CastChannel): string | null   // stream id, login or videoId
  export function parseChannel(raw: unknown): EmbedChannel | null  // an object, not a message (no `v`)
  export function safeLogo(raw: unknown): string | null
  ```
- Produces (in `entries.ts`):
  ```ts
  export interface TvEntry {
    /** Stream id for HLS / DASH (as today); 'twitch:<login>', 'twitch-vod:<id>', 'youtube:<id>' otherwise. */
    id: string
    name: string
    logo: string | null
    /** Twitch's game; null for the rest. */
    detail: string | null
    channel: CastChannel
    /** The list row for HLS / DASH (flag, groups); null for Twitch and YouTube. */
    stream: StreamEntry | null
  }
  export function entryId(channel: CastChannel): string | null
  export function fromStreamEntry(entry: StreamEntry): TvEntry   // channel = fromEntry(entry)
  export function fromTwitchList(item: TwitchListEntry): TvEntry  // channel kind 'twitch'
  export function fromYoutubeList(item: YoutubeListEntry): TvEntry // channel kind 'youtube', at 0
  ```
  (`TwitchListEntry` / `YoutubeListEntry` come from Task 3; write Task 3's types first if working in order.)

- [ ] **Step 1: Write the failing tests**

```ts
it('takes a Twitch channel, a VOD and a YouTube video, and nothing else', () => {
  expect(parseChannel({ kind: 'twitch', login: 'audrareins', name: 'AudraReins', logo: null })).toEqual({ kind: 'twitch', login: 'audrareins', name: 'AudraReins', logo: null })
  expect(parseChannel({ kind: 'twitch-vod', videoId: '2231234567', name: 'last night', login: 'vio', at: 125 })?.kind).toBe('twitch-vod')
  expect(parseChannel({ kind: 'youtube', videoId: 'aqz-KE-bpKQ', name: 'Big Buck Bunny', live: false, logo: null, at: 0 })?.kind).toBe('youtube')
  expect(parseChannel({ kind: 'twitch', login: 'Audra Reins', name: 'x', logo: null })).toBeNull()        // pattern
  expect(parseChannel({ kind: 'twitch-vod', videoId: '12', name: 'x', login: null, at: 0 })).toBeNull()   // too short
  expect(parseChannel({ kind: 'youtube', videoId: 'short', name: 'x', live: false, logo: null, at: 0 })).toBeNull()
  expect(parseChannel({ kind: 'hls', url: 'https://a/b.m3u8' })).toBeNull()                              // addresses never travel here
  expect(parseChannel({ kind: 'twitch', login: 'vio', name: 'x'.repeat(101), logo: null })).toBeNull()
})
it('keeps a logo only from Twitch and YouTube image hosts over https', () => {
  expect(safeLogo('https://static-cdn.jtvnw.net/a.jpg')).toBe('https://static-cdn.jtvnw.net/a.jpg')
  expect(safeLogo('https://i.ytimg.com/vi/x/hq.jpg')).toBe('https://i.ytimg.com/vi/x/hq.jpg')
  expect(safeLogo('http://i.ytimg.com/a.jpg')).toBeNull()
  expect(safeLogo('https://evil.example/a.jpg')).toBeNull()
})
it('gives every kind its own row id', () => {
  expect(entryId({ kind: 'twitch', login: 'vio', name: 'vio', logo: null })).toBe('twitch:vio')
  expect(entryId({ kind: 'youtube', videoId: 'aqz-KE-bpKQ', name: 'b', live: false, logo: null, at: 0 })).toBe('youtube:aqz-KE-bpKQ')
  expect(fromStreamEntry(STREAM).id).toBe(STREAM.id)   // HLS rows keep their id: phase 1's tests and highlight still hold
})
```

- [ ] **Step 2: Run them to see them fail:** `node ./node_modules/vitest/vitest.mjs run src/lib/cast/__tests__/messages.test.ts src/lib/cast/__tests__/entries.test.ts` → FAIL (not exported).
- [ ] **Step 3: Implement** the types and functions above. `at` must be a finite number ≥ 0 (else 0); names are trimmed, empty is refused; `channelId` of a VOD and a YouTube video is its `videoId`.
- [ ] **Step 4: Run them to see them pass.**
- [ ] **Step 5: Commit:** `git commit -m "feat(cast): channels of every kind and the TV's guide entries"`

---

### Task 3: The new messages

**Files:**
- Modify: `src/lib/cast/messages.ts`
- Test: `src/lib/cast/__tests__/messages.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type FailReason = 'offline' | 'not-embeddable' | 'blocked'
  export type SurfListKey = 'favorites' | 'group' | 'all' | 'twitch-live' | 'youtube'
  export type RemoteKey = 'up' | 'down' | 'left' | 'right' | 'ok' | 'back' | 'guide'
  export interface TwitchListEntry { login: string; name: string; game: string | null; logo: string | null }
  export interface YoutubeListEntry { videoId: string; name: string; live: boolean; logo: string | null }
  export interface WatchMessage { v: 1; type: 'watch'; channel: EmbedChannel }
  export interface ListsMessage { v: 1; type: 'lists'; twitchLive?: TwitchListEntry[]; youtube?: YoutubeListEntry[] }
  export interface KeyMessage { v: 1; type: 'key'; key: RemoteKey }
  export interface ControlMessage { v: 1; type: 'control'; action: 'play' | 'pause' | 'seek'; value?: number }
  export interface CapsMessage { v: 1; type: 'caps'; tv: 2; kinds: ChannelKind[] }
  export interface NowMessage {   // extended; old fields unchanged
    v: 1; type: 'now'; id: string | null; name: string; state: TvState
    kind: ChannelKind; login: string | null; reason: FailReason | null
    surf: { list: SurfListKey; name: string; count: number } | null
    quality: string | null; at: number | null; duration: number | null
  }
  export type ToTv = ContextMessage | WatchMessage | ListsMessage | KeyMessage | ControlMessage
  export function parseToTv(raw: unknown): ToTv | null      // the TV's one entry point
  export function parseCaps(raw: unknown): CapsMessage | null
  export const TV_KINDS: ChannelKind[]                      // ['hls','dash','twitch','twitch-vod','youtube']
  export const MAX_LIST = 200
  ```
- `parseNow` keeps its name and now fills the new fields: a `now` without `kind` (a phase 1 TV) is `kind: 'hls'`, the rest null.

- [ ] **Step 1: Write the failing tests**

```ts
it('reads a phase 1 TV\'s now as an HLS one', () => {
  expect(parseNow({ v: 1, type: 'now', id: 'news', name: 'News', state: 'playing' })).toMatchObject({ kind: 'hls', reason: null, surf: null, quality: null })
})
it('reads an unknown reason as none, and keeps the rest of the message', () => {
  expect(parseNow({ v: 1, type: 'now', kind: 'twitch', id: 'vio', name: 'vio', state: 'failed', reason: 'mature' })).toMatchObject({ kind: 'twitch', state: 'failed', reason: null })
})
it('caps each list at 200 and drops bad entries', () => {
  const twitchLive = Array.from({ length: 250 }, (_, i) => ({ login: `user_${i}`, name: `U${i}`, game: null, logo: null }))
  const m = parseToTv({ v: 1, type: 'lists', twitchLive: [...twitchLive, { login: 'BAD LOGIN', name: 'x' }] }) as ListsMessage
  expect(m.twitchLive).toHaveLength(200)
})
it('leaves out a list that is missing or empty (a signed-out sender must not wipe the TV\'s)', () => {
  const m = parseToTv({ v: 1, type: 'lists', twitchLive: [], youtube: [{ videoId: 'aqz-KE-bpKQ', name: 'b', live: false, logo: null }] }) as ListsMessage
  expect(m.twitchLive).toBeUndefined()
  expect(m.youtube).toHaveLength(1)
  expect(parseToTv({ v: 1, type: 'lists' })).toBeNull()
})
it('takes keys, controls and watches it knows, and nothing else', () => {
  expect(parseToTv({ v: 1, type: 'key', key: 'guide' })).toEqual({ v: 1, type: 'key', key: 'guide' })
  expect(parseToTv({ v: 1, type: 'key', key: 'ArrowUp' })).toBeNull()
  expect(parseToTv({ v: 1, type: 'control', action: 'seek', value: 90 })).toEqual({ v: 1, type: 'control', action: 'seek', value: 90 })
  expect(parseToTv({ v: 1, type: 'control', action: 'seek', value: -1 })).toBeNull()
  expect(parseToTv({ v: 1, type: 'control', action: 'volume', value: 0.5 })).toBeNull()   // volume is Cast's own
  expect(parseToTv({ v: 1, type: 'watch', channel: { kind: 'hls', url: 'https://x' } })).toBeNull()
  expect(parseToTv({ v: 2, type: 'key', key: 'up' })).toBeNull()
})
```

- [ ] **Step 2: Run to see them fail.**
- [ ] **Step 3: Implement.** Lists dedupe by login / videoId, keep the first, cap at `MAX_LIST`; a list that ends empty after filtering is left out; a `lists` with neither list is `null`. `seek` needs a finite `value ≥ 0`; `play` / `pause` ignore `value`. `parseCaps` keeps only kinds in `TV_KINDS`. `parseContext` stays as is and `parseToTv` returns it too.
- [ ] **Step 4: Run to see them pass**, and the existing `castSender.test.ts` still passes (`now` gained fields; fix any `toEqual` there that compared the whole `now`).
- [ ] **Step 5: Commit:** `git commit -m "feat(cast): watch, lists, key, control and caps messages; now says the kind, a reason and what Up / Down go through"`

---

### Task 4: Surfing within a kind, guide groups, and remote presses

**Files:**
- Modify: `src/lib/cast/surf.ts`, `src/lib/cast/remote.ts`, `src/cast-receiver/TvGuide.tsx`
- Test: `src/lib/cast/__tests__/surf.test.ts`, `src/lib/cast/__tests__/remote.test.ts`

**Interfaces:**
- Consumes: `TvEntry`, `fromStreamEntry`, `fromTwitchList`, `fromYoutubeList` (Task 2); `TwitchListEntry`, `YoutubeListEntry`, `SurfListKey` (Task 3).
- Produces:
  ```ts
  export interface PushedLists { twitchLive: TwitchListEntry[]; youtube: YoutubeListEntry[] }
  export const NO_LISTS: PushedLists
  export interface GuideGroup { key: string; label: string; entries: TvEntry[] }   // `streams` renamed `entries`
  export interface SurfList { key: SurfListKey; name: string; entries: TvEntry[] }
  export function surfFor(playing: CastChannel | null, list: StreamSnapshot | null, favorites: readonly string[], group: string | null, pushed: PushedLists): SurfList
  export function guideGroups(list: StreamSnapshot | null, favorites: readonly string[], pushed: PushedLists): GuideGroup[]
  export function step(list: TvEntry[], currentId: string | null, by: number): TvEntry | null   // same rule, TvEntry
  ```
  In `remote.ts`: `RemoteContext.surf: TvEntry[]`; effects `{ type: 'tune' | 'preview'; entry: TvEntry }`; pending `{ entry: TvEntry; at: number }`; a new event `{ type: 'press'; key: string }`.
  The player bar (spec "The player bar", added by the owner after Task 1): `RemoteContext` gains `seekable: boolean` (a VOD, or a YouTube video that is not live) and `paused: boolean`; `RemoteState` gains `bar: { at: number } | null`; new effects `{ type: 'control'; action: 'play' | 'pause' }` and `{ type: 'seekBy'; seconds: number }`; `export const BAR_CLOSES_MS = 6_000`, `SEEK_STEP_MS = 250`, `SEEK_BACK_S = 10`, `SEEK_AHEAD_S = 30`.

- [ ] **Step 1: Write the failing tests**

```ts
it('surfs Twitch Live on a Twitch channel or VOD, YouTube on a video, and never crosses kinds', () => {
  const pushed = { twitchLive: [tw('audrareins'), tw('denims'), tw('vio')], youtube: [yt('aqz-KE-bpKQ'), yt('M7lc1UVf-VE')] }
  expect(surfFor(TWITCH('denims'), LIST, [], null, pushed)).toMatchObject({ key: 'twitch-live', name: 'Twitch Live' })
  expect(surfFor(VOD('2231234567'), LIST, [], null, pushed).key).toBe('twitch-live')
  expect(surfFor(YT('aqz-KE-bpKQ'), LIST, [], null, pushed)).toMatchObject({ key: 'youtube', name: 'YouTube' })
  expect(surfFor(HLS('news'), LIST, ['news', 'music'], null, pushed)).toMatchObject({ key: 'favorites' })
})
it('falls back to the stream list when a kind\'s list holds fewer than two', () => {
  expect(surfFor(TWITCH('vio'), LIST, [], null, { twitchLive: [tw('vio')], youtube: [] }).key).toBe('all')
})
it('orders the guide Favorites, Twitch Live, YouTube, All, then the list\'s groups, leaving empty ones out', () => {
  expect(guideGroups(LIST, ['news', 'music'], { twitchLive: [tw('vio')], youtube: [] }).map((g) => g.key))
    .toEqual(['favorites', 'twitch-live', 'all', ...LIST.groups.map((g) => `group:${g}`)])
})
// remote.test.ts
it('counts two presses from the computer as two steps, however close together', () => {
  let r = remote(REMOTE_START, { type: 'press', key: 'ArrowDown' }, 1000, CTX)
  r = remote(r.state, { type: 'press', key: 'ArrowDown' }, 1050, CTX)
  expect(r.effects.filter((e) => e.type === 'preview')).toHaveLength(1)   // the second press previews the second step
  expect(r.state.pending?.entry.id).toBe(CTX.surf[2].id)
})
it('opens the player bar with OK on a recording, and the guide on a live channel', () => {
  expect(remote(REMOTE_START, down('Enter'), 1000, { ...CTX, seekable: true }).state).toMatchObject({ bar: { at: 1000 }, guide: null })
  expect(remote(REMOTE_START, down('Enter'), 1000, CTX).state.guide).not.toBeNull()
})
it('in the bar: OK pauses or plays, Left / Right seek 10 s back and 30 s on, Down opens the guide, Up and Back close it', () => {
  const bar = { ...REMOTE_START, bar: { at: 0 } }
  expect(remote(bar, down('Enter'), 1000, { ...CTX, seekable: true, paused: false }).effects).toContainEqual({ type: 'control', action: 'pause' })
  expect(remote(bar, down('Enter'), 1000, { ...CTX, seekable: true, paused: true }).effects).toContainEqual({ type: 'control', action: 'play' })
  expect(remote(bar, down('ArrowLeft'), 1000, { ...CTX, seekable: true }).effects).toContainEqual({ type: 'seekBy', seconds: -10 })
  expect(remote(bar, down('ArrowRight'), 1000, { ...CTX, seekable: true }).effects).toContainEqual({ type: 'seekBy', seconds: 30 })
  expect(remote(bar, down('ArrowDown'), 1000, { ...CTX, seekable: true }).state).toMatchObject({ bar: null, guide: expect.anything() })
  expect(remote(bar, down('ArrowUp'), 1000, { ...CTX, seekable: true }).state.bar).toBeNull()
  expect(remote(bar, down('BrowserBack'), 1000, { ...CTX, seekable: true }).state.bar).toBeNull()
})
it('seeks once per 250 ms while Right is held in the bar', () => { /* keydowns every 50 ms for 1 s → 4 or 5 seekBy effects, not 20 */ })
it('closes the bar after 6 s with no key', () => { /* tick at bar.at + 6000 → bar null */ })
it('drops the bar when the channel is no longer seekable', () => { /* ctx.seekable false on the next event → bar null */ })
```

- [ ] **Step 2: Run to see them fail.**
- [ ] **Step 3: Implement.** `surfFor`: Twitch kinds → `twitch-live` entries when there are 2 or more; YouTube → `youtube` when 2 or more; otherwise phase 1's rule mapped to `favorites` (name "Favorites"), `group` (the group's name) or `all` (name "All"). Group keys `twitch-live` / `youtube`, labels "Twitch Live" / "YouTube". `press` is a `keydown` that never counts as held: it clears `lastKey` before acting, does not add to `down`, and skips `STEP_MS`. Rename `streams` to `entries` everywhere (`remote.ts`, `TvGuide.tsx`, `TvApp.tsx`); existing tests build entries with `fromStreamEntry`. The bar: OK with nothing open and `ctx.seekable` opens it; inside it OK, Left / Right, Down, Up, Back act as the tests say; held Left / Right step once per `SEEK_STEP_MS`; any other open thing (guide, card) closes it; `tick` closes it after `BAR_CLOSES_MS` from its last key. `TvApp` passes `seekable: false, paused: false` until Task 10.
- [ ] **Step 4: Run** `surf`, `remote`, `TvApp` tests and see them pass (the 45 remote cases unchanged in meaning).
- [ ] **Step 5: Commit:** `git commit -m "feat(cast): Up / Down stay within the playing kind; Twitch Live and YouTube groups; presses from the computer"`

---

### Task 5: The engine contract and the tuner across kinds

**Files:**
- Modify: `src/lib/cast/tuner.ts`, `src/cast-receiver/castEngine.ts`, `src/cast-receiver/devStandIn.ts`
- Test: `src/lib/cast/__tests__/tuner.test.ts`, `src/cast-receiver/__tests__/castEngine.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface PlayEngine {
    load(channel: CastChannel): Promise<void>      // rejects when refused
    stop(): void
    sample(): EngineSample | null
    report(): EngineReport                          // EngineReport gains fps?: number; duration?: number
    onError(listener: (reason: FailReason | null) => void): () => void
    control(action: 'play' | 'pause' | 'seek', value?: number): void
  }
  export interface CastEngine extends PlayEngine {
    onSenderLoad(listener: (stream: CastStream, data: CastLoadData | null) => void): () => void
  }
  export interface Engines { stream: CastEngine; twitch: PlayEngine; youtube: PlayEngine }
  export const engineFor: (kind: ChannelKind) => keyof Engines   // hls|dash → stream, twitch|twitch-vod → twitch, youtube → youtube
  export interface TunerView { channel: CastChannel | null; state: TvState; reason: FailReason | null }  // `stream` renamed `channel`
  export interface Tuner { tune(channel: CastChannel): void; adopt(stream: CastStream): void; control(action, value?): void; tick(now: number): void; view(): TunerView; subscribe(l): () => void }
  export function createTuner(engines: Engines, now: () => number): Tuner
  export const FAIL_AFTER_MS = 20_000
  export const EMBED_FAIL_AFTER_MS = 60_000   // Twitch and YouTube, until Task 1 shows an ad signal (Task 6)
  ```

- [ ] **Step 1: Write the failing tests** (a fake for each engine, as `tuner.test.ts` does today)

```ts
it('stops the old engine and starts the new one when the kind changes', () => {
  tuner.tune(HLS('news')); tuner.tune(TWITCH('vio'))
  expect(engines.stream.stop).toHaveBeenCalledTimes(1)
  expect(engines.twitch.load).toHaveBeenCalledWith(TWITCH('vio'))
})
it('never shows the start screen for a stop it made itself (Cast reports STOPPED on a hand-over)', () => {
  tuner.tune(HLS('news')); tuner.tune(TWITCH('vio'))
  engines.stream.sampleNext({ time: 0, paused: false, ended: false, stopped: true })
  tuner.tick(clock.advance(250))
  expect(tuner.view().channel).toEqual(TWITCH('vio'))
})
it('keeps the reason an engine gives, and clears it on the next tune', () => {
  tuner.tune(TWITCH('hasanabi')); engines.twitch.fail('offline')
  expect(tuner.view()).toMatchObject({ state: 'failed', reason: 'offline' })
  tuner.tune(TWITCH('vio'))
  expect(tuner.view().reason).toBeNull()
})
it('ignores an error from an engine that is no longer live', () => {
  tuner.tune(TWITCH('vio')); tuner.tune(HLS('news')); engines.twitch.fail('offline')
  expect(tuner.view().state).toBe('tuning')
})
it('gives Twitch and YouTube 60 s to start, and streams 20 s', () => { /* tick with no movement: HLS failed at 20 s, Twitch still tuning at 59 s, failed at 60 s */ })
it('sends play, pause and seek to the live engine', () => { tuner.tune(YT('aqz-KE-bpKQ')); tuner.control('seek', 90); expect(engines.youtube.control).toHaveBeenCalledWith('seek', 90) })
```

- [ ] **Step 2: Run to see them fail.**
- [ ] **Step 3: Implement.** The tuner keeps `live: keyof Engines | null`; `tune` stops the live engine when `engineFor(channel.kind)` differs, marks that stop as its own so the old engine's `stopped` sample is never read (it samples only the live engine). Errors from a non-live engine are dropped. `castEngine.ts`: `load` takes `CastChannel` and refuses (rejects) non-stream kinds; `onError` passes `null`; `control` maps to `manager.play()`, `manager.pause()`, `manager.seek(value)`; `begin()` clears `finished` (check it already does). `devStandIn.ts` gives fake Twitch / YouTube engines that move their clock, so `?dev` keeps working.
- [ ] **Step 4: Run** `tuner`, `castEngine`, `TvApp` tests and see them pass (rename `view.stream` → `view.channel` in `TvApp.tsx`).
- [ ] **Step 5: Commit:** `git commit -m "feat(cast): one tuner over Cast's player, a Twitch player and a YouTube player"`

---

### Task 6: The Twitch engine

**Files:**
- Create: `src/cast-receiver/twitchEngine.ts`
- Test: `src/cast-receiver/__tests__/twitchEngine.test.ts` (a fake `window.Twitch` with `Embed`, `Embed.VIDEO_READY`, `Embed.VIDEO_PLAY`, an embed that fires `online` / `offline` / `playing` / `pause`, and a player with `setChannel`, `setVideo`, `play`, `pause`, `seek`, `getCurrentTime`, `getDuration`, `getPlaybackStats`, `isPaused`)

**Interfaces:**
- Consumes: `PlayEngine`, `EngineSample`, `EngineReport` (Task 5); `CastChannel` (Task 2).
- Produces: `export function createTwitchEngine(host: () => HTMLElement, parent: string, loadScript?: (src: string) => Promise<void>): PlayEngine`. `host()` is the picture box (Task 8). `parent` is the TV page's hostname. `export const VOD_ID_PREFIX: 'v' | ''`, the form Task 1 recorded.

- [ ] **Step 1: Write the failing tests**

```ts
it('builds one player and changes channel with setChannel after that', async () => {
  await engine.load(TWITCH('audrareins')); await engine.load(TWITCH('denims'))
  expect(fake.embeds).toHaveLength(1)
  expect(fake.player.setChannel).toHaveBeenCalledWith('denims')
})
it('plays a VOD on the same player with setVideo and its position', async () => {
  await engine.load(TWITCH('vio')); await engine.load(VOD('2231234567', 125))
  expect(fake.player.setVideo).toHaveBeenCalledWith(`${VOD_ID_PREFIX}2231234567`, 125)
})
it('builds the player with the TV page as parent, autoplay and sound on', async () => {
  await engine.load(TWITCH('vio'))
  expect(fake.embeds[0].options).toMatchObject({ channel: 'vio', parent: ['prism-cast.nooroticx.tv'], layout: 'video', autoplay: true, muted: false })
})
it('does not count a start from the channel before (a late VIDEO_PLAY after setChannel)', async () => {
  await engine.load(TWITCH('audrareins')); fake.fire('online'); fake.fire('playing')
  await engine.load(TWITCH('denims'))
  fake.fire('playing')                          // audrareins, late
  expect(engine.sample()).toBeNull()            // denims has not started
  fake.fire('online'); fake.fire('playing')
  expect(engine.sample()).not.toBeNull()
})
it('says offline for this channel', async () => { await engine.load(TWITCH('hasanabi')); fake.fire('offline'); expect(errors).toEqual(['offline']) })
it('never mutes the player by itself', async () => { await engine.load(TWITCH('vio')); vi.advanceTimersByTime(30_000); expect(fake.player.setMuted).not.toHaveBeenCalledWith(true) })
it('takes the frame out of the keyboard\'s way', async () => { await engine.load(TWITCH('vio')); const f = host.querySelector('iframe')!; expect(f.tabIndex).toBe(-1); expect(f.getAttribute('allow') ?? '').not.toContain('fullscreen') })
it('reports blocked after 8 s of online with the frame covered', () => { /* IntersectionObserver v2 stub says isVisible false for 8 s after online → errors ['blocked'] */ })
it('is gone after stop', async () => { await engine.load(TWITCH('vio')); engine.stop(); expect(host.childElementCount).toBe(0) })
```

- [ ] **Step 2: Run to see them fail.**
- [ ] **Step 3: Implement.** The SDK (`https://embed.twitch.tv/embed/v1.js`) loads once. Each `load` numbers itself; `online` for the current number sets `onlineSeen`; `sample()` returns null until then, and afterwards `{ time: player.getCurrentTime(), paused: player.isPaused(), ended: <VOD ended>, stopped: false }`. A Twitch embed has no `addEventListener` on its player (the lab saw it), so listen on the embed (`online`, `offline`, `playing`, `pause`, `ended`) as the lab does. `report()`: `engine: 'twitch'`, height and fps from `getPlaybackStats()` (`videoResolution` "1920x1080", `fps`), `behindLive` from `hlsLatencyBroadcaster`, `dropped` from `skippedFrames`, `duration` from `getDuration()` for a VOD. Blocked: IntersectionObserver with `trackVisibility: true, delay: 100` on the frame; `isVisible` false for 8 s after `online` → `onError('blocked')`. Ads: if Task 1 recorded an ad signal, an ad pauses neither the 60 s rule nor `blocked` (implement exactly that signal); if none was found, the tuner's 60 s rule is the guard.
- [ ] **Step 4: Run to see them pass.**
- [ ] **Step 5: Commit:** `git commit -m "feat(cast): the TV's Twitch player: one embed, setChannel and setVideo, offline and blocked"`

---

### Task 7: The YouTube engine

**Files:**
- Create: `src/cast-receiver/youtubeEngine.ts`
- Test: `src/cast-receiver/__tests__/youtubeEngine.test.ts` (a fake `window.YT.Player` with `loadVideoById`, `playVideo`, `pauseVideo`, `seekTo`, `getCurrentTime`, `getDuration`, `getPlayerState`, `destroy`, and the `onReady` / `onStateChange` / `onError` events)

**Interfaces:**
- Consumes: `PlayEngine` (Task 5).
- Produces: `export function createYoutubeEngine(host: () => HTMLElement, origin: string, loadScript?: (src: string) => Promise<void>): PlayEngine`.

- [ ] **Step 1: Write the failing tests**

```ts
it('builds one player with no controls and the TV page as origin, then loads by id', async () => {
  await engine.load(YT('aqz-KE-bpKQ', 30)); await engine.load(YT('M7lc1UVf-VE', 0))
  expect(fake.players).toHaveLength(1)
  expect(fake.players[0].options.playerVars).toMatchObject({ controls: 0, origin: 'https://prism-cast.nooroticx.tv' })
  expect(fake.player.loadVideoById).toHaveBeenLastCalledWith({ videoId: 'M7lc1UVf-VE', startSeconds: 0 })
})
it('says not-embeddable for errors 101 and 150, and gives no reason for 100', () => { fake.error(150); fake.error(100); expect(errors).toEqual(['not-embeddable', null]) })
it('reports paused and ended from the player\'s state', () => { /* state 2 → paused true; state 0 → ended true */ })
it('is gone after stop', async () => { await engine.load(YT('aqz-KE-bpKQ', 0)); engine.stop(); expect(fake.player.destroy).toHaveBeenCalled() })
```

- [ ] **Step 2: Run to see them fail.**
- [ ] **Step 3: Implement.** The IFrame API (`https://www.youtube.com/iframe_api`, `window.onYouTubeIframeAPIReady`) loads once; `playerVars: { autoplay: 1, controls: 0, playsinline: 1, rel: 0, origin }`; the frame gets `tabindex="-1"` and no fullscreen; `onReady` calls `playVideo()` (never `mute()`). Errors 101 / 150 → `'not-embeddable'`, others → `null`. `report()`: `engine: 'youtube'`, `duration` from `getDuration()`.
- [ ] **Step 4: Run to see them pass.**
- [ ] **Step 5: Commit:** `git commit -m "feat(cast): the TV's YouTube player"`

---

### Task 8: Squeeze-back

**Files:**
- Create: `src/cast-receiver/squeeze.ts`
- Modify: `src/cast-receiver/TvApp.tsx`, `src/cast-receiver/tv.css`, `src/cast-receiver/TvRing.tsx` (or `ring.css`)
- Test: `src/cast-receiver/__tests__/squeeze.test.ts`, `src/cast-receiver/__tests__/TvApp.test.tsx`

**Interfaces:**
- Produces:
  ```ts
  export type PictureSize = 'full' | 'banner' | 'guide'
  export interface Rect { x: number; y: number; w: number; h: number }   // percent of the screen
  export type Panel = 'guide' | 'card' | 'now' | 'banner' | 'notice'
  export const BOXES: Record<PictureSize, { picture: Rect; panels: Partial<Record<Panel, Rect>> }>
  export function pictureSize(shown: { guide: boolean; card: boolean; banner: boolean; notice: boolean; bar: boolean; playing: boolean }): PictureSize   // the player bar is 'banner' size and uses the banner's band
  ```
  The values, from the spec's proportions and phase 1's 5 % safe margin:

| Size | Picture | Panels |
|---|---|---|
| full | 0, 0, 100, 100 | none |
| banner | 9, 2, 82, 82 | banner and notice: 9, 86, 82, 9 |
| guide | 37, 5, 58, 58 | guide and card: 5, 5, 29, 90; now: 37, 66, 58, 29 |

- [ ] **Step 1: Write the failing tests**

```ts
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
it.each(['banner', 'guide'] as const)('lets no panel touch the picture at %s size', (size) => {
  for (const rect of Object.values(BOXES[size].panels)) expect(overlaps(rect!, BOXES[size].picture)).toBe(false)
})
it('keeps every panel inside the 5 % safe margin', () => { /* each panel: x ≥ 5, y ≥ 5, x + w ≤ 95, y + h ≤ 95 */ })
it('picks the size from what is shown', () => {
  expect(pictureSize({ guide: true, card: false, banner: false, notice: false, playing: true })).toBe('guide')
  expect(pictureSize({ guide: false, card: true, banner: false, notice: false, playing: true })).toBe('guide')
  expect(pictureSize({ guide: false, card: false, banner: true, notice: false, playing: true })).toBe('banner')
  expect(pictureSize({ guide: false, card: false, banner: false, notice: true, playing: true })).toBe('banner')
  expect(pictureSize({ guide: true, card: false, banner: false, notice: false, playing: false })).toBe('full')   // nothing to protect
})
// TvApp.test.tsx
it('puts the picture box first inside .tv and sizes it, and Cast\'s player too, from the guide', () => {
  open the guide; expect(container.querySelector('.tv')!.firstElementChild).toHaveClass('tv-picture')
  expect(document.documentElement.dataset.picture).toBe('guide')
})
```

- [ ] **Step 2: Run to see them fail.**
- [ ] **Step 3: Implement.** `TvApp` renders `<div className="tv-picture" style={rect}>` as the first child of `.tv` (the Twitch and YouTube engines' `host`), applies `BOXES[size].picture` as `left / top / width / height` in `%`, and sets `document.documentElement.dataset.picture = size`. `tv.css`: `html[data-picture=banner] cast-media-player` and `html[data-picture=guide] cast-media-player` take the same boxes; no transition in this piece (snap). The guide, card, now card, banner and notice take their `BOXES` rects; the clock moves into the guide's header (and the banner band when the guide is closed); the debug line stays inside the banner / now card. Every panel with a ring clips it (`overflow: hidden` on the panel), so its turning layer never reaches the picture. If Task 1 found resizing breaks a playing Twitch picture, keep the boxes and add spec rule 6: with the interface up, `tuner.control('play')` is called when it goes.
- [ ] **Step 4: Run** `squeeze`, `TvApp`, `TvBanner`, `TvRing` tests and see them pass.
- [ ] **Step 5: Commit:** `git commit -m "feat(cast): squeeze-back: the picture makes room for the guide, card and banner"`

---

### Task 9: The TV's own idle close

**Files:**
- Create: `src/cast-receiver/idle.ts`
- Modify: `src/cast-receiver/main.tsx` (`options.disableIdleTimeout = true`), `src/types/cast-sdk.d.ts` (the field on `CastReceiverOptions`), `src/cast-receiver/TvApp.tsx`
- Test: `src/cast-receiver/__tests__/idle.test.ts`, `src/cast-receiver/__tests__/TvApp.test.tsx`

**Interfaces:**
- Produces:
  ```ts
  export const IDLE_CLOSE_MS = 600_000
  export const PAUSED_HIDE_MS = 600_000
  export const PAUSED_CLOSE_MS = 1_800_000
  export type IdleAction = 'none' | 'hide' | 'close'
  /** `quietSince`: the later of the last key (or computer message) and the last change of state. */
  export function idleAction(state: TvState, onAir: boolean, quietSince: number, now: number): IdleAction
  ```

- [ ] **Step 1: Write the failing tests**

```ts
it('never times out while a picture plays, starts or buffers', () => { for (const s of ['playing', 'tuning', 'buffering'] as const) expect(idleAction(s, true, 0, 99 * 60_000)).toBe('none') })
it('closes after 10 minutes with nothing playing', () => {
  expect(idleAction('idle', false, 0, 599_999)).toBe('none'); expect(idleAction('idle', false, 0, 600_000)).toBe('close')
  expect(idleAction('failed', true, 0, 600_000)).toBe('close'); expect(idleAction('ended', true, 0, 600_000)).toBe('close')
})
it('hides the interface after 10 minutes paused and closes after 30', () => {
  expect(idleAction('paused', true, 0, 600_000)).toBe('hide'); expect(idleAction('paused', true, 0, 1_800_000)).toBe('close')
})
// TvApp.test.tsx, fake timers
it('leaves after 10 quiet minutes on the start screen, and a key starts the count again', () => { /* advance 9 min, key, advance 9 min: leave not called; advance 1 more min: leave called */ })
```

- [ ] **Step 2: Run to see them fail.**
- [ ] **Step 3: Implement.** `TvApp` keeps `quietSince` (set on every claimed key, every computer message and every change of `tuner.view().state`), checks `idleAction` on its 250 ms tick, calls `leave()` on `close`, and on `hide` draws nothing but the picture (the paused banner, clock and mark go; `pictureSize` is `full`).
- [ ] **Step 4: Run to see them pass.**
- [ ] **Step 5: Commit:** `git commit -m "feat(cast): the TV closes itself when idle (Cast's own idle close is off for embeds)"`

---

### Task 10: The TV speaks the new messages

**Files:**
- Modify: `src/cast-receiver/main.tsx`, `src/cast-receiver/TvApp.tsx`, `src/cast-receiver/TvGuide.tsx`, `src/cast-receiver/TvBanner.tsx`, `src/cast-receiver/tvText.ts`, `src/cast-receiver/tv.css`
- Test: `src/cast-receiver/__tests__/TvApp.test.tsx`, `src/cast-receiver/__tests__/tvText.test.ts`

**Interfaces:**
- Consumes: `parseToTv`, `ToTv`, `CapsMessage`, `TV_KINDS`, `NowMessage` (Task 3); `surfFor`, `guideGroups`, `PushedLists`, `NO_LISTS` (Task 4); `Engines`, `createTuner` (Task 5); `createTwitchEngine` (Task 6); `createYoutubeEngine` (Task 7); `BOXES`, `pictureSize` (Task 8); `idleAction` (Task 9).
- Produces: `TvAppProps` becomes `{ engines: Engines; sendNow(message: NowMessage): void; leave(): void; onMessage(listener: (message: ToTv) => void): () => void }` (replaces `onContext`). `main.tsx` sends `{ v: 1, type: 'caps', tv: 2, kinds: TV_KINDS }` before the last `now` to every sender that connects (and on `READY`).

- [ ] **Step 1: Write the failing tests**

```ts
it('plays what the computer sends with watch', () => { send({ v: 1, type: 'watch', channel: TWITCH('vio') }); expect(engines.twitch.load).toHaveBeenCalledWith(TWITCH('vio')) })
it('keeps the follows it has when an empty list arrives', () => {
  send(LISTS(['audrareins', 'denims', 'vio'])); send({ v: 1, type: 'lists', youtube: [YTE('aqz-KE-bpKQ')] })
  openGuide(); expect(groupLabels()).toContain('Twitch Live')
})
it('turns a key from the computer into the same press as the remote', () => { send({ v: 1, type: 'key', key: 'ok' }); expect(screen.getByRole('listbox')).toBeInTheDocument() })
it('opens and closes the guide with the computer\'s Guide key', () => { send(key('guide')); expect(guide()).toBeVisible(); send(key('guide')); expect(guide()).toBeNull() })
it('tells the computer the kind, the reason and what Up / Down go through', () => {
  send(LISTS(['audrareins', 'denims', 'vio'])); send(watch(TWITCH('denims'))); engines.twitch.fail('offline')
  expect(lastNow()).toMatchObject({ kind: 'twitch', id: 'denims', state: 'failed', reason: 'offline', surf: { list: 'twitch-live', name: 'Twitch Live', count: 3 } })
})
it('says a follow is offline and lets Up move on', () => {
  send(LISTS(['audrareins', 'denims', 'vio'])); send(watch(TWITCH('denims'))); engines.twitch.fail('offline')
  expect(screen.getByRole('alert')).toHaveTextContent('denims is offline. Press Up or Down for another channel.')
  press('ArrowUp'); vi.advanceTimersByTime(700); expect(engines.twitch.load).toHaveBeenLastCalledWith(expect.objectContaining({ login: 'audrareins' }))
})
it('shows the player bar on a VOD with OK, and seeks from where the picture is', () => {
  send(watch(VOD('2231234567', 0))); engines.twitch.playAt(100, 3600)        // sample time 100, report duration 3600
  press('Enter'); expect(screen.getByRole('status', { name: /player/i })).toHaveTextContent('1:40 / 1:00:00')
  press('ArrowRight'); expect(engines.twitch.control).toHaveBeenCalledWith('seek', 130)
  press('Enter'); expect(engines.twitch.control).toHaveBeenCalledWith('pause', undefined)
})
it('says a refused video cannot be played on a TV', () => { /* youtube fail('not-embeddable') → "<name> can't be played on a TV. Press Up or Down for another channel." */ })
it('passes play, pause and seek to the playing engine', () => { send(watch(YT('aqz-KE-bpKQ'))); send({ v: 1, type: 'control', action: 'pause' }); expect(engines.youtube.control).toHaveBeenCalledWith('pause', undefined) })
it('shows a Twitch row with its game and Twitch\'s colour', () => { /* guide row for twitch:vio has text 'Just Chatting' and class tv-row-twitch */ })
it('sends the remote\'s play / pause key to a playing embed, and leaves it to Cast for a stream', () => {
  send(watch(TWITCH('vio'))); press(MEDIA_KEY); expect(engines.twitch.control).toHaveBeenCalledWith('pause', undefined)
  send(watchStream('news')); expect(keyClaimed(MEDIA_KEY)).toBe(false)
})   // only if Task 1 found the key reaching the page; MEDIA_KEY is the `key` name it recorded
// tvText.test.ts
it('labels quality as 1080p60 from height and fps', () => { expect(qualityLabel({ engine: 'twitch', step: null, height: 1080, fps: 59 })).toBe('1080p60'); expect(qualityLabel({ engine: 'shaka', step: null, height: 720 })).toBe('720p') })
```

- [ ] **Step 1b:** `main.tsx` builds `engines = { stream: createCastEngine(manager), twitch: createTwitchEngine(pictureBox, location.hostname), youtube: createYoutubeEngine(pictureBox, location.origin) }` where `pictureBox = () => document.querySelector<HTMLElement>('.tv-picture')!`; the custom-message listener passes every `parseToTv(event.data)` to `onMessage` listeners.
- [ ] **Step 2: Run to see them fail.**
- [ ] **Step 3: Implement** in `TvApp`: `pushed: PushedLists` (a list in a message replaces only that list); `watch` → `tuner.tune(channel)` and `handle({ type: 'taken' })`; `key` → `handle({ type: 'press', key: KEY_NAMES[key] })` with `KEY_NAMES = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', ok: 'Enter', back: 'BrowserBack' }` and `guide` as `Enter` when the guide is closed, `BrowserBack` when open; `control` → `tuner.control`; `context` as today. The player bar: `RemoteContext.seekable` is true for a `twitch-vod`, or a `youtube` channel with `live: false`, once the engine reports a `duration`; `paused` comes from the tuner's state; a `seekBy` effect becomes `tuner.control('seek', clamp(sample.time + seconds, 0, duration))`; the bar (`TvPlayerBar.tsx`, a `role="status"` region named "Player") shows the name, `m:ss / h:mm:ss`, a progress line and Paused / Playing in the banner's band, and `pictureSize` treats it as `banner`. If Task 1 found the remote's play / pause key reaching the page, that `key` is claimed only while an embed is live and becomes `tuner.control('play' | 'pause')` by the sample's `paused`; otherwise leave it out (and this test with it). The context uses `surfFor(view.channel, …)` and `guideGroups(list, favorites, pushed)`. Messages: `offline` → "<name> is offline. Press Up or Down for another channel."; `not-embeddable` → "<name> can't be played on a TV. Press Up or Down for another channel."; `blocked` → phase 1's "not available" message with the debug line. `sendNow` fills `kind`, `id: channelId`, `login` (a VOD's), `reason`, `surf: { list, name, count }`, `quality: qualityLabel(report)` (in `tvText.ts`: height → `${height}p`, plus `60` when fps ≥ 45), `at` / `duration` for VODs and YouTube. Guide rows of kind `twitch` / `twitch-vod` get class `tv-row-twitch` (colour `#9146FF`), `youtube` gets `tv-row-youtube` (`#FF0000`), with `detail` (Twitch's game) under the name.
- [ ] **Step 4: Run** the receiver suite and see it pass; run `node ./node_modules/vite/bin/vite.js build --config vite.cast.config.ts` and see it build.
- [ ] **Step 5: Commit:** `git commit -m "feat(cast): the TV plays what watch sends, keeps the lists, takes keys and controls, and tells the kind and reason"`

---

### Task 11: A staging copy of the TV page

**Files:**
- Modify: `tools/deploy-cast.mjs`, `tools/lib/castDeploy.mjs`
- Test: `tools/__tests__/castDeploy.test.mjs` (or the existing test file for `castDeploy`)

**Interfaces:**
- Produces: `node tools/deploy-cast.mjs --staging [--go]` builds with `--base /staging/` and uploads to `PRISM/casting/staging`; without `--staging` nothing changes. `planCastUpload(files, remoteDir)` already takes the folder; `deployCast` gains `remoteDir` (default `'PRISM/casting'`) and logs it.

- [ ] **Step 1: Write the failing test**: `deployCast({ …, remoteDir: 'PRISM/casting/staging', go: false })` logs `DRY RUN: N files would go to …:PRISM/casting/staging` and every planned remote path starts with `PRISM/casting/staging/`.
- [ ] **Step 2: Run to see it fail:** `node ./node_modules/vitest/vitest.mjs run tools/__tests__`.
- [ ] **Step 3: Implement**, then build with `--staging` (dry run) and check `dist-cast/tv/index.html`: every `src=` and `href=` starts with `/staging/` (including `cast-device.js`); if Vite does not prefix the public script, reference it so that it does.
- [ ] **Step 4: Run to see it pass.**
- [ ] **Step 5: Owner step:** register a Cast app for staging (spec: "PRISM-Staging" or PRISM-Lab repointed) with receiver `https://prism-cast.nooroticx.tv/staging/tv/`, and note its id in the spec's Review section.
- [ ] **Step 6: Commit:** `git commit -m "feat(cast): deploy the TV page to a staging copy with --staging"`

---

### Task 12: The sender speaks the new messages

**Files:**
- Modify: `src/lib/cast/castSender.ts`, `src/components/cast/castContext.ts`, `src/lib/cast/__tests__/fakeCast.ts`, `src/pages/HlsPage.tsx`
- Test: `src/lib/cast/__tests__/castSender.test.ts`, `src/pages/__tests__/HlsPage.castFlow.test.tsx`

**Interfaces:**
- Consumes: `EmbedChannel`, `RemoteKey`, `TwitchListEntry`, `YoutubeListEntry`, `parseNow`, `parseCaps`, `ChannelKind`, `MAX_LIST` (Tasks 2 and 3).
- Produces on `CastSender` (and so on `CastApi`):
  ```ts
  watch(channel: EmbedChannel): void
  sendLists(lists: { twitchLive?: TwitchListEntry[]; youtube?: YoutubeListEntry[] }): void
  sendKey(key: RemoteKey): void
  control(action: 'play' | 'pause' | 'seek', value?: number): void
  ```
  `CastView` gains `tvKinds: ChannelKind[] | null` (null until `caps` arrives: a phase 1 TV), and `now` becomes `{ kind, id, login, name, state, reason, surf, quality, at, duration } | null`.

- [ ] **Step 1: Write the failing tests**

```ts
it('sends watch, keys and controls on PRISM\'s namespace while connected', () => {
  connected(); sender.watch(TWITCH('vio')); sender.sendKey('up'); sender.control('pause')
  expect(fake.sendMessage.mock.calls.map((c) => c[1].type)).toEqual(['watch', 'key', 'control'])
})
it('sends nothing while not connected', () => { sender.watch(TWITCH('vio')); expect(fake.sendMessage).not.toHaveBeenCalled() })
it('sends a list only when it has entries and has changed', () => {
  connected(); sender.sendLists({ twitchLive: [] }); sender.sendLists({ twitchLive: [TWE('vio')] }); sender.sendLists({ twitchLive: [TWE('vio')] })
  expect(listsSent()).toHaveLength(1)
})
it('learns what the TV plays from caps, and treats a TV that never says as phase 1', () => {
  connected(); expect(sender.view().tvKinds).toBeNull()
  fake.message({ v: 1, type: 'caps', tv: 2, kinds: ['hls', 'dash', 'twitch', 'twitch-vod', 'youtube'] }); expect(sender.view().tvKinds).toContain('twitch')
})
// HlsPage.castFlow.test.tsx
it('does not follow the TV to a Twitch channel', () => { tvSays({ kind: 'twitch', id: 'vio', name: 'vio', state: 'playing' }); expect(location().pathname).toBe('/hls-dash/news') })
it('does not record a Twitch login as where the TV stopped', () => { /* now kind twitch, then Stop: stoppedOn stays null and the page plays its own stream */ })
```

- [ ] **Step 2: Run to see them fail.**
- [ ] **Step 3: Implement.** `attach()` parses `caps` and `now` from the same listener; `stop()` records `stoppedOn` only for `kind` `hls` / `dash`; the remembered last lists are sent again on every new session. `fakeCast.ts` keeps working for phase 1 tests (no `caps` unless a test sends it). `HlsPage` follows the TV only when `now.kind` is `hls` or `dash`.
- [ ] **Step 4: Run** `castSender`, `CastProvider`, `HlsPage.cast*` tests and see them pass.
- [ ] **Step 5: Commit:** `git commit -m "feat(cast): the sender sends watch, lists, keys and controls, and reads caps and the TV's kind"`

---

### Task 13: Keeping the TV supplied with lists

**Files:**
- Create: `src/components/cast/useCastLists.ts`
- Modify: `src/App.tsx` (mount it inside `CastProvider`, beside `useAuthProfile`)
- Test: `src/components/cast/__tests__/useCastLists.test.tsx`

**Interfaces:**
- Consumes: `useCast()` (`connected`, `tvKinds`, `sendLists`); `useFollowedChannels(userId)` (`data: EnrichedFollow[]`); `sortNewestLiveFirst` (`src/lib/sortLiveFollows.ts`); `readQueueSnapshot()` (`src/lib/videoContext.ts`, `ContextItem { id, title, thumbnail }`); `safeLogo` (Task 2).
- Produces: `export function useCastLists(userId: string | null): void` and the pure `export function toLists(follows: EnrichedFollow[], queue: ContextItem[]): { twitchLive: TwitchListEntry[]; youtube: YoutubeListEntry[] }`.

- [ ] **Step 1: Write the failing tests**

```ts
it('lists live follows, newest live first, with game and a 320x180 thumbnail', () => {
  const lists = toLists([follow('vio', { isLive: true, startedAt: '2026-11-29T10:00:00Z', gameName: 'Just Chatting', thumbnailUrl: 'https://static-cdn.jtvnw.net/x-{width}x{height}.jpg' }), follow('hasanabi', { isLive: false })], [])
  expect(lists.twitchLive).toEqual([{ login: 'vio', name: 'vio', game: 'Just Chatting', logo: 'https://static-cdn.jtvnw.net/x-320x180.jpg' }])
})
it('lists the Catch up queue as YouTube entries', () => { expect(toLists([], [{ id: 'aqz-KE-bpKQ', title: 'Big Buck Bunny', thumbnail: 'https://i.ytimg.com/vi/aqz-KE-bpKQ/mq.jpg' }]).youtube[0]).toMatchObject({ videoId: 'aqz-KE-bpKQ', live: false }) })
it('sends only to a TV that plays Twitch and YouTube', () => { /* connected, tvKinds null → sendLists not called; tvKinds with twitch → called */ })
it('sends again when the follows change', () => { /* rerender with a new data array → second call */ })
it('records a YouTube video the TV has played for 30 s as watched', () => { /* now { kind: 'youtube', id, state: 'playing' } held 30 s (fake timers) → recordWatched(id) once (src/lib/catchupStore.ts) */ })
```

- [ ] **Step 2: Run to see them fail.**
- [ ] **Step 3: Implement.** Re-read the queue on connect, on a `storage` event for `prism_catchup_queue`, and when follows change. Logins are lower-cased; entries the patterns refuse are dropped (Task 3's parser rules, applied before sending).
- [ ] **Step 4: Run to see them pass.**
- [ ] **Step 5: Commit:** `git commit -m "feat(cast): while casting, PRISM keeps the TV's Twitch Live and YouTube lists up to date"`

---

### Task 14: "Put this on the TV" on the Twitch and YouTube pages

**Files:**
- Create: `src/components/cast/CastThisLine.tsx`
- Modify: `src/components/cast/CastPanel.tsx`, `src/pages/TwitchPlayerPage.tsx`, `src/pages/YoutubePlayerPage.tsx`
- Delete: `src/components/cast/CastComingSoon.tsx` and its test (replaced)
- Test: `src/components/cast/__tests__/CastThisLine.test.tsx`, `src/pages/__tests__/TwitchPlayerPage.fill.test.tsx`, `src/pages/__tests__/YoutubePlayerPage.live.test.tsx`

**Interfaces:**
- Consumes: `useCast()` (`connected`, `device`, `now`, `tvKinds`, `watch`, `control`, `stop`); `detectTwitchURL` (`src/lib/urlDetection.ts`) on `state.player.currentUrl`; `getPlayerMetrics()?.currentTime` (`src/lib/playerMetrics.ts`).
- Produces: `CastThisLine({ channel, onSent }: { channel: EmbedChannel | null; onSent(): void })`; `CastPanel` gains Play / Pause for embeds through `control` (CAF channels keep `togglePause`).

- [ ] **Step 1: Write the failing tests**

```ts
it('shows what the TV plays and a button to put this page on it, only while casting', () => {
  render(<CastThisLine channel={TWITCH('vio')} onSent={onSent} />, { cast: { connected: true, device: 'Living room', now: NOW('news', 'News'), tvKinds: TV_KINDS } })
  expect(screen.getByRole('status')).toHaveTextContent('Your TV is playing News.')
  click('Put this on the TV'); expect(api.watch).toHaveBeenCalledWith(TWITCH('vio')); expect(onSent).toHaveBeenCalled()
})
it('says to update the TV app when the TV does not play Twitch', () => { /* tvKinds null → button disabled, title 'Update the TV app' */ })
it('sends the recording an offline channel page is playing, at its position', () => { /* currentUrl https://www.twitch.tv/videos/2231234567, metrics currentTime 125 → watch({ kind: 'twitch-vod', videoId: '2231234567', at: 125, login: 'vio', name }) */ })
it('replaces the page\'s player with the panel once sent, and brings it back on Stop', () => { /* TwitchPlayerPage: after send, PlayerHost unmounted and CastPanel shown; Stop casting → PlayerHost back */ })
```

- [ ] **Step 2: Run to see them fail.**
- [ ] **Step 3: Implement.** The line sits where `CastComingSoon` was (TwitchPlayerPage.tsx:145; YoutubePlayerPage.tsx:174 and :191), never over the player. The Twitch page sends `{ kind: 'twitch', login: channel, name: display name or login, logo: null }`, or the VOD the page plays; the YouTube page sends `{ kind: 'youtube', videoId, name: title, live: data.live.state === 'live', logo: thumbnail via safeLogo, at: currentTime }`. After sending, the page keeps a local `onTv` flag; while `onTv && connected` its player area shows `CastPanel` (PlayerHost unmounted: one stream, not two); a session that ends by itself shows `CastEndedPanel` (nothing plays by itself); Stop casting brings the player back and it plays. The pages never follow the TV.
- [ ] **Step 4: Run** the cast, Twitch page and YouTube page suites and see them pass.
- [ ] **Step 5: Commit:** `git commit -m "feat(cast): Put this on the TV on Twitch and YouTube pages"`

---

### Task 15: The lab's sender stands in for the cast view

**Files:**
- Modify: `tools/cast-lab/site/sender.html`, `tools/cast-lab/README.md`

**Interfaces:** none in `src/`. With `?app=<staging id>&ns=prism` the sender talks PRISM's namespace and shows: ▲ ▼ ◀ ▶ OK Back Guide (`key`), Play / Pause (`control`), a Twitch channel field with Watch (`watch`), a Send lists button (the three Twitch channels as `twitchLive`), and the TV's `now` and `caps` in its log.

- [ ] **Step 1: Implement** the mode (lab code, no tests), messages shaped exactly as Task 3's types.
- [ ] **Step 2: Check it in the browser pane** against the TV page's `?dev` stand-in where possible (messages logged), upload with the owner's go, `cmp` the live files.
- [ ] **Step 3: Commit:** `git commit -m "chore(cast-lab): the sender speaks PRISM's phase 2 messages to a staging TV"`

---

### Task 16: Device checklist on staging, then `/tv/`

**Files:**
- Modify: `docs/superpowers/specs/2026-11-29-casting-phase-2-design.md` (Review section: results)

- [ ] **Step 1:** Whole suite, lint, both builds: `node ./node_modules/vitest/vitest.mjs run`, `npm run lint`, `npm run build`, `npm run build:cast`. All pass; test count higher than before Task 1.
- [ ] **Step 2:** With the owner's go: `node tools/deploy-cast.mjs --staging --go`; `curl` `/staging/tv/` and check it is the new build.
- [ ] **Step 3: Owner runs the checklist on the Gen 5** through the staging app, the lab's sender and PRISM's pages (spec "Testing"): Twitch from a Twitch page, flip through follows, the guide beside a playing Twitch picture, an offline follow, a VOD from an offline channel page, a YouTube video and one that refuses embedding, the guide's Twitch Live → a starred stream, keys and controls from the lab sender, close the laptop and keep flipping, the idle close (10 minutes), Stop casting back to the page. Results go into the spec's Review section.
- [ ] **Step 4:** On a pass, with the owner's go: `node tools/deploy-cast.mjs --go` (production `/tv/`), and the site's PR (site first, then the TV: spec "Deploy order"). Push and the PR only on the owner's word; PR description ends with the Claude Code line.

---

### Task 17: The bar on the sender, and YouTube chapters (owner, after Task 3)

Spec: "The player bar", second **Owner** line. Runs after Task 14 (it extends Tasks 3, 10, 12 and 14's pieces).

**Files:**
- Create: `src/lib/cast/chapters.ts`
- Modify: `src/lib/cast/messages.ts` (`EmbedChannel` youtube / twitch-vod gain `markers?: Marker[]`; `NowMessage` gains `ui: 'guide' | 'bar' | 'card' | null`), `src/cast-receiver/TvApp.tsx`, `src/cast-receiver/TvPlayerBar.tsx`, `src/lib/cast/castSender.ts`, `src/components/cast/CastPanel.tsx`, `src/pages/YoutubePlayerPage.tsx`
- Test: `src/lib/cast/__tests__/chapters.test.ts`, `src/lib/cast/__tests__/messages.test.ts`, `src/cast-receiver/__tests__/TvApp.test.tsx`, `src/components/cast/__tests__/CastPanel.test.tsx`

**Interfaces:**
- Produces: `export interface Marker { at: number; title: string }`; `export function parseChapters(description: string): Marker[]` (YouTube's rule: lines with a leading `h:mm:ss` / `m:ss` time, the first at 0:00, at least three, strictly rising, each at least 10 s; otherwise `[]`; at most 100; titles trimmed to 100 characters); `export function chapterAt(markers: Marker[], at: number): Marker | null`.

- [ ] **Step 1: Write the failing tests**

```ts
it('reads chapters as YouTube does', () => {
  expect(parseChapters('Intro\n0:00 Start\n1:30 Part one\n12:05 Part two\n1:02:10 End')).toEqual([{ at: 0, title: 'Start' }, { at: 90, title: 'Part one' }, { at: 725, title: 'Part two' }, { at: 3730, title: 'End' }])
  expect(parseChapters('0:30 a\n1:00 b\n2:00 c')).toEqual([])          // must start at 0:00
  expect(parseChapters('0:00 a\n1:00 b')).toEqual([])                  // fewer than three
  expect(parseChapters('0:00 a\n0:05 b\n1:00 c')).toEqual([])          // a chapter under 10 s
})
it('keeps markers on a YouTube watch and caps them', () => { /* parseChannel with 150 markers → 100; a marker with a negative at is dropped; titles over 100 cut */ })
it('reads what is open on the TV, and a phase 1 TV as nothing', () => { expect(parseNow({ ...NOW, ui: 'bar' })?.ui).toBe('bar'); expect(parseNow(NOW)?.ui).toBeNull() })
// TvApp.test.tsx, fake timers
it('tells PRISM the bar is open and the position every second while it is', () => { /* VOD playing at 100 s; Enter → a now with ui 'bar', at 100; advance 1 s → another now with at 101 */ })
it('tells the position every 10 s while a VOD plays and nothing is open', () => { /* 10 s → one more now */ })
it('shows a tick per chapter and the current chapter\'s name in the bar', () => { /* watch YT with markers [0 Start, 90 Part one, 725 Part two], at 100 → bar text has 'Part one', 3 ticks */ })
// CastPanel.test.tsx
it('shows the TV\'s position, progress and chapter for a VOD or video, and says when the bar is open on the TV', () => { /* now { kind: 'youtube', at: 100, duration: 3600, ui: 'bar' } with the channel's markers known → '1:40 / 1:00:00', 'Part one', 'Player bar open on the TV' */ })
```

- [ ] **Step 2: Run to see them fail.**
- [ ] **Step 3: Implement.** The TV keeps the channel's markers and shows ticks at `marker.at / duration` on the bar's progress line plus `chapterAt(...)?.title`. `now.ui` follows what is open; the re-sends are a 1 s timer while the bar is open and a 10 s timer while a VOD or video plays (both stop otherwise). The YouTube page's "Put this on the TV" adds `markers: parseChapters(description)` when there are any. `CastPanel` keeps the markers of the channel it sent (the TV does not send them back) and shows `chapterAt(markers, now.at)`.
- [ ] **Step 4: Run to see them pass.**
- [ ] **Step 5: Commit:** `git commit -m "feat(cast): the sender mirrors the TV's player bar, and YouTube chapters show on both"`
