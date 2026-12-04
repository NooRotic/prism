# TV Twitch sign-in, raids and the stop guide: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the approved design in three pieces, in order:
1. A TV whose picture stops opens the guide with "<streamer> is offline".
2. The computer hands the TV its Twitch token, and the TV keeps Twitch Live current by itself.
3. A signed-in TV follows raids.

**Architecture:**
- Piece 1 is a new remote event (`stopped`) plus words and a banner note. `TvApp` fires the event when the tuner sees a picture that was on go to failed or ended.
- Piece 2 adds three things:
  - a message (`twitch-sign-in`, announced in `caps.accepts`);
  - a sender method (`signIn`);
  - one TV module (`twitchSignIn.ts`), which holds the token in memory, checks it, fetches who is live, and offers an authorized `helix()` call so that no other module ever sees the token.
- Piece 3 is one TV module (`raids.ts`) that owns the EventSub socket, plus a `fresh` option on `tuner.tune` for the dead-player rebuild.

**Tech Stack:** Vite 6, React 19, TypeScript, Vitest with fake timers (jsdom).

**Spec:** `docs/superpowers/specs/2026-12-03-tv-twitch-sign-in-design.md`. Read it alongside this plan. Rule numbers below ("rule 6", "raid rule 9") are the spec's.

## Global Constraints

- The token goes only to `https://id.twitch.tv/oauth2/validate` and `https://api.twitch.tv/helix/...`, and only in headers.
  - It never appears in a TV message, the console, a log, the debug line, the screen, an address, storage, `window` or the socket.
  - Errors are reduced to a status number before they are kept.
- The validate call sends the `Authorization: OAuth <token>` header and no other.
- Helix calls send `Authorization: Bearer <token>` and `Client-Id: <client_id from validate>`.
  - POST also sends `Content-Type: application/json`.
- The token pattern is `/^[A-Za-z0-9]{20,64}$/`, or `null`. `caps.tv` stays `2`. The new `caps.accepts` is `['twitch-sign-in']`.
- Timings:
  - fetch every 60 s;
  - one early fetch on a Twitch `offline`, only if the last fetch started more than 30 s ago, and it restarts the cycle;
  - an hourly check;
  - at most 2 pages of 100 (`MAX_LIST` 200).
- Sign-out is unchanged: no revoke, and no new call to Twitch from the site.
- The TV bundle must not import `src/components/**`, `src/hooks/**`, `followsStore.ts` or `twitchApi.ts`.
- Commit messages carry no Co-Authored-By line. Never push.
- Run tests with `node ./node_modules/vitest/vitest.mjs run <path>`, because rtk can swallow the runner's output.
- Typecheck with `node ./node_modules/typescript/bin/tsc -b --noEmit` if the project uses build mode, otherwise `-p tsconfig.app.json` (pick what `npm run build` runs).

## Review Focus

1. **A picture stops while a flip is waiting, or while the bar or card is open.** The waiting flip wins (no guide). The bar or card closes, and the guide opens.
2. **Two tokens close together, with checks answering out of order.** The later good one wins. A refused later token leaves the earlier good one.
3. **The computer's list arrives while the TV's fetch is failing, then the sign-in is dropped.** Twitch Live shows the newer of the two, never an empty or stale one.
4. **A raid notification arrives after the viewer tuned elsewhere, or for a channel the TV no longer follows.** It is ignored.
5. **The token in any output.** Run a single path through sign-in, fetch, failure, raid and drop with a known token. Assert it is in no `sendNow` payload, `console` call, page text or socket URL.

Each line has its test in the task that owns it: 1 in Task 2 and Task 3, 2 in Task 7, 3 in Task 8, 4 in Task 10 and Task 11, 5 in Task 11.

---

## Piece 1: When the picture stops (TV only)

### Task 1: The stop words, and a note in the banner

**Files:**
- Modify: `src/cast-receiver/tvText.ts`
- Modify: `src/cast-receiver/TvBanner.tsx`
- Test: `src/cast-receiver/__tests__/tvText.test.ts`, `src/cast-receiver/__tests__/TvBanner.test.tsx`

**Interfaces:**
- Produces:
  - `stopText(name: string, state: TvState, reason: FailReason | null): string | null` in `tvText.ts`.
  - `TvBannerProps.note?: string | null`: shown in place of the state word, with the group after it.

- [ ] **Step 1: Write the failing tests**

  `stopText`:
  - `('Vio','failed','offline')` returns `'Vio is offline'`.
  - `('Vio','ended',null)` returns `'Vio has finished'`.
  - `('Vio','failed','not-embeddable')` returns `"Vio can't be played on a TV"`.
  - `('Vio','failed',null)` and `('Vio','failed','blocked')` return `'Vio is not available right now'`.
  - `'playing'`, `'tuning'` and `'paused'` return `null`.

  `TvBanner`:
  - With `note="Vio is offline"`, `state="failed"` and `compact`, the `tv-now` element's text contains `Vio is offline`.
  - With `note` and `state="tuning"`, the text shows the note and not `Tuning…`.

- [ ] **Step 2: Run them and see them fail**

  Run: `node ./node_modules/vitest/vitest.mjs run src/cast-receiver/__tests__/tvText.test.ts src/cast-receiver/__tests__/TvBanner.test.tsx`

  Expected: FAIL (`stopText` is not exported, and the note is not shown).

- [ ] **Step 3: Implement**
  - Add `stopText`.
  - `TvBanner`: `word = note ?? (existing word)`. Keep the rainbow class only for the `tuning` state with no note.

- [ ] **Step 4: Run them and see them pass**

- [ ] **Step 5: Commit** `feat(cast): the TV's words for a stopped picture, and a note in its banner`

### Task 2: The remote opens the guide when the picture stops

**Files:**
- Modify: `src/lib/cast/remote.ts`
- Modify: `src/lib/cast/surf.ts`
- Test: `src/lib/cast/__tests__/remote.test.ts`, `src/lib/cast/__tests__/surf.test.ts`

**Interfaces:**
- Produces:
  - `RemoteEvent` gains `{ type: 'stopped'; groupKey: string; stoppedId: string | null }` and `{ type: 'hopped' }`.
  - `RemoteState` gains `stopGuide: boolean`, which is `false` in `REMOTE_START`. It is true while the open guide is one a stop opened, and goes back to false whenever `guide` becomes null.
  - `export function guideAfterStop(groups: GuideGroup[], groupKey: string, stoppedId: string | null): GuidePosition | null`:
    - `null` when `groups` is empty;
    - otherwise the group whose key is `groupKey` (the first group when there is none), standing on the row after `stoppedId` (wrapping round), or on row 0 when `stoppedId` is not in it.
  - `export function guideKeyFor(channel: CastChannel, surf: SurfList): string` in `surf.ts`:
    - `'twitch-live'` for `twitch` and `twitch-vod`;
    - `'youtube'` for `youtube`;
    - otherwise `` `group:${surf.name}` `` when `surf.key === 'group'`, else `surf.key`.

- [ ] **Step 1: Write the failing tests** (in `remote.test.ts`, with its `hand(ctx)` helper)
  - `'stopped'` with the guide closed:
    - opens the guide on the group with that key, standing on the row after the stopped id;
    - pushes `{type:'refreshList'}`;
    - sets `stopGuide`;
    - is not claimed.
  - The stopped id is the group's last row: the guide stands on row 0.
  - The stopped id is not in the group: row 0.
  - No group has that key: the first group.
  - `ctx.groups` is empty: no guide, and no effects.
  - With a flip waiting (`pending`), `'stopped'` changes nothing.
  - With the guide already open, `'stopped'` changes nothing.
  - With the bar or the card open, `'stopped'` closes it and opens the guide. (Review Focus 1.)
  - The tick closes no guide while `ctx.retry`, even 60 s after the last key.
  - With `retry: false`, the tick closes it after 15 s, as today.
  - `'hopped'`:
    - closes a guide that `stopGuide` marks, and clears `pending`, `card` and `bar`, as `'taken'` does;
    - leaves a guide the viewer opened with OK alone.
  - Back on the stop guide closes it and clears `stopGuide`.

  `surf.test.ts`: `guideKeyFor` for a Twitch channel whose surf fell back to `'all'` gives `'twitch-live'`, and for a stream in a group surf gives `'group:News'`.

- [ ] **Step 2: Run them and see them fail**

  Run: `node ./node_modules/vitest/vitest.mjs run src/lib/cast/__tests__/remote.test.ts src/lib/cast/__tests__/surf.test.ts`

- [ ] **Step 3: Implement**
  - The tick's guide close gets `&& !ctx.retry`.
  - Clear `stopGuide` in one place at the end of `remote()` whenever `state.guide` is null, so every path that closes the guide is covered.

- [ ] **Step 4: Run them and see them pass**, the whole `remote.test.ts` included

- [ ] **Step 5: Commit** `feat(cast): the remote opens the guide on the next channel when the picture stops`

### Task 3: TvApp opens the stop guide

**Files:**
- Modify: `src/cast-receiver/TvApp.tsx`
- Test: `src/cast-receiver/__tests__/TvApp.test.tsx`

**Interfaces:**
- Consumes: `stopText`, the `TvBanner` `note`, `guideKeyFor`, and the `stopped` event.
- Produces: `failureText` in `TvApp` becomes `` `${stopText(...)}. Press Up or Down for another channel.` ``, with unchanged output.

- [ ] **Step 1: Write the failing tests**
  - A Twitch channel playing (`embedPlays`), then its engine's `offline` error:
    - the guide is open (`guide()`) on Twitch Live, standing on the channel after it;
    - `now()` contains `<name> is offline`;
    - no `role="alert"` message is shown.
  - The same channel answering `offline` before it ever played: no guide, and today's message `"<name> is offline. Press Up or Down for another channel."`.
  - An HLS stream playing, then an engine error: the guide opens on its group, and `now()` says `is not available right now`.
  - A recording reaching its end: the guide opens, and `now()` says `has finished`.
  - That guide is still open after `wait(60_000)` with no key, and the TV leaves after 10 minutes, as `idle.ts` decides.
  - Back on it shows today's message.
  - OK on the stopped channel tunes it again.
  - A flip waiting when the stop comes: no guide. (Review Focus 1.)
  - The `now` message sent after the stop has `ui: 'guide'`.

  Update the existing tests that expected today's message after a picture that was playing:
  - "says so at once on an error…"
  - "steps aside for the names of a flip"
  - "says when a recording has finished"
  - "is not over a channel that does not play"
  - "puts the player's error under a channel that does not play"
  - "keeps the picture full when nothing plays…"

  Each should now either assert the guide and its note, or start from a channel that never played, whichever keeps the test's own point.

- [ ] **Step 2: Run them and see them fail**

  Run: `node ./node_modules/vitest/vitest.mjs run src/cast-receiver/__tests__/TvApp.test.tsx`

- [ ] **Step 3: Implement**
  - In the tuner subscribe of the "What PRISM is told" layout effect: when `last.channel === before.channel`, and `before.state` is `playing`, `buffering` or `paused`, and `last.state` is `failed` or `ended`, call `handle({ type: 'stopped', groupKey: guideKeyFor(last.channel, surfNow.current), stoppedId: entryId(last.channel) }, at)`.
  - Pass `note={stopText(channel.name, state, reason)}` to the compact `TvBanner`.

- [ ] **Step 4: Run the whole cast-receiver and cast folders and see them pass**

  Run: `node ./node_modules/vitest/vitest.mjs run src/cast-receiver src/lib/cast`

- [ ] **Step 5: Commit** `feat(cast): a stopped picture opens the guide with "<streamer> is offline"`

---

## Piece 2: The token hand-over and the TV's own Twitch Live

### Task 4: The message and `caps.accepts`

**Files:**
- Modify: `src/lib/cast/messages.ts`
- Test: `src/lib/cast/__tests__/messages.test.ts`

**Interfaces:**
- Produces:
  - `export interface TwitchSignInMessage { v: 1; type: 'twitch-sign-in'; token: string | null }`, added to the `ToTv` union.
  - `export const TV_ACCEPTS = ['twitch-sign-in'] as const`
  - `export type TvAccept = (typeof TV_ACCEPTS)[number]`
  - `CapsMessage.accepts?: TvAccept[]`
  - `parseCaps` keeps only known names, and leaves out `accepts` when the input has none.

- [ ] **Step 1: Write the failing tests**
  - `parseToTv`:
    - `{v:1,type:'twitch-sign-in',token:'a'.repeat(30)}` is kept;
    - `token: null` is kept;
    - a 19-character token, a 65-character one, `'abc-def…'`, `42`, a missing token and `v:2` are each `null`.
  - `parseCaps`:
    - `{…, accepts:['twitch-sign-in','other']}` gives `accepts: ['twitch-sign-in']`;
    - a phase 2 caps without `accepts` parses, and has no `accepts`.

- [ ] **Step 2: Run them and see them fail**

  Run: `node ./node_modules/vitest/vitest.mjs run src/lib/cast/__tests__/messages.test.ts`

- [ ] **Step 3: Implement**

- [ ] **Step 4: Run them and see them pass**

- [ ] **Step 5: Commit** `feat(cast): the twitch-sign-in message, and caps.accepts`

### Task 5: One mapping for Twitch Live, shared by the computer and the TV

**Files:**
- Create: `src/lib/cast/twitchLive.ts`
- Modify: `src/lib/sortLiveFollows.ts` (make it generic)
- Modify: `src/components/cast/useCastLists.ts`
- Modify: `src/lib/followsStore.ts` (import the pace from the new module, and re-export it)
- Test: `src/lib/cast/__tests__/twitchLive.test.ts`, plus `src/components/cast/__tests__/useCastLists.test.tsx` kept green

**Interfaces:**
- Produces in `twitchLive.ts`:
  - `export const LIVE_REFRESH_MS = 60_000`
  - `export interface LiveRow { login: string; name: string | null; game: string | null; thumbnail: string | null; startedAt: string | null }`
  - `export function toTwitchLive(rows: LiveRow[]): TwitchListEntry[]`. It:
    - orders the rows newest live first;
    - lowercases the login and drops it unless `isLogin`;
    - uses `nameOf(name) ?? login` for the name;
    - sizes the thumbnail to 320 × 180 and checks it with `safeLogo`;
    - caps the list at `MAX_LIST`.
- Changes `sortNewestLiveFirst<T extends { startedAt?: string | null }>(rows: T[]): T[]` (same rule).
- `toLists` keeps its signature and maps `EnrichedFollow` to `LiveRow`.

- [ ] **Step 1: Write the failing tests**
  - Bad logins and names are dropped.
  - `{width}x{height}` becomes `320x180`.
  - A thumbnail on another host gives `logo: null`.
  - Newest live comes first, and ties keep their order.
  - 250 rows give 200.

- [ ] **Step 2: Run them and see them fail**

  Run: `node ./node_modules/vitest/vitest.mjs run src/lib/cast/__tests__/twitchLive.test.ts`

- [ ] **Step 3: Implement**, then point `toLists` and `followsStore` at it

- [ ] **Step 4: Run them, `useCastLists.test.tsx` and the followsStore tests, and see them pass**

- [ ] **Step 5: Commit** `refactor(cast): Twitch Live's mapping and pace move to src/lib/cast, for the TV to share`

### Task 6: The computer sends its token

**Files:**
- Modify: `src/lib/cast/castSender.ts`
- Modify: `src/components/cast/castContext.ts`
- Create: `src/components/cast/useCastSignIn.ts`
- Modify: `src/components/cast/CastLists.tsx`
- Test: `src/lib/cast/__tests__/castSender.test.ts`, `src/components/cast/__tests__/useCastSignIn.test.tsx`

**Interfaces:**
- Produces:
  - `CastSender.signIn(token: string | null): void`, also in `CastApi`'s `Pick` and in `CastContext`'s default (`nothing`).
  - `useCastSignIn(token: string | null): void` calls `signIn(token)` when the token changes and on mount.
- The sender keeps:
  - `token` (the latest the page gave);
  - per connection, `accepted: boolean` (from `caps.accepts`) and `tokenSent: string | null`. Both are reset in `attach()` and in `detach()`.
- The sender sends `{v:1,type:'twitch-sign-in',token}`:
  - when accepted, `token` is not null, and `token !== tokenSent`;
  - with `token: null` when the token goes to null and `tokenSent !== null`.

- [ ] **Step 1: Write the failing tests** (with the `fakeCast` helper)
  - Caps with `accepts: ['twitch-sign-in']` and a token: the token is sent once, even when caps comes twice.
  - Caps without `accepts`: nothing is sent.
  - A new token: it is sent.
  - The same token again: nothing.
  - `signIn(null)` after a send: `token: null` is sent.
  - `signIn(null)` with nothing sent: nothing.
  - Signed out at connect: nothing.
  - A resumed session (`SESSION_RESUMED`) with caps again: the token is sent again.
  - Not connected: nothing is sent.

  `useCastSignIn` (a render with a fake `CastContext`): `signIn` is called with the token on mount and again with `null` after a rerender.

- [ ] **Step 2: Run them and see them fail**

  Run: `node ./node_modules/vitest/vitest.mjs run src/lib/cast/__tests__/castSender.test.ts src/components/cast/__tests__/useCastSignIn.test.tsx`

- [ ] **Step 3: Implement**
  - The `caps` branch of the message listener sets `accepted` and calls the send rule.
  - `CastLists` calls `useCastSignIn(state.auth.token)`.

- [ ] **Step 4: Run them and see them pass**, the whole `src/components/cast` folder included

- [ ] **Step 5: Commit** `feat(cast): the computer hands a TV that accepts it its Twitch token`

### Task 7: The TV's sign-in module

**Files:**
- Create: `src/cast-receiver/twitchSignIn.ts`
- Test: `src/cast-receiver/__tests__/twitchSignIn.test.ts`

**Interfaces:**
- Consumes: `toTwitchLive`, `LiveRow` and `LIVE_REFRESH_MS` (Task 5).
- Produces:

```ts
export const EARLY_FLOOR_MS = 30_000
export const CHECK_EVERY_MS = 3_600_000
export interface SignInView {
  /** A token has arrived on this TV at some point: the debug line says where Twitch Live comes from only after that. */
  given: boolean
  signedIn: boolean
  /** The TV's own last good fetch (entries keep their identity when a fetch brings the same list). */
  own: { entries: TwitchListEntry[]; at: number } | null
  /** The last fetch failed (a failure that does not drop the sign-in). */
  failing: boolean
  /** login -> Twitch user id, from the TV's own rows (for raids). */
  ids: ReadonlyMap<string, string>
}
export interface HelixAnswer { status: number; body: unknown }
export interface TwitchSignIn {
  give(token: string | null, from: string): void
  /** A Twitch channel answered offline: one early fetch if the last started over 30 s ago. */
  wentOffline(): void
  /** An authorized Helix call for raids; status 0 when not signed in or the network failed. A 401 drops the sign-in. */
  helix(path: string, init?: { method?: 'GET' | 'POST' | 'DELETE'; body?: unknown }): Promise<HelixAnswer>
  view(): SignInView
  subscribe(listener: () => void): () => void
  dispose(): void
}
export function createTwitchSignIn(fetchFn: typeof fetch, now?: () => number): TwitchSignIn
/** Rule 6: what Twitch Live shows, given the TV's state and the computer's last list. */
export function twitchLiveFrom(view: SignInView, sent: { entries: TwitchListEntry[]; at: number } | null): TwitchListEntry[]
```

- `twitchLiveFrom`:
  - signed in, not failing, with `own`: `own.entries`;
  - otherwise the newer of `own` and `sent` (by `at`);
  - with neither, `[]`.
- Each `give` gets a sequence number. A good check is taken if its number is above the number of the sign-in in use. `give(null, from)` cancels checks in flight from `from`, and drops the sign-in if `from` gave it.
- Validate answers:
  - 200 with `client_id`, `user_id` (strings) and `scopes` including `user:read:follows`: good;
  - 401, 403, or no scope: refused (a new token) or dropped (the hourly check);
  - anything else: on a new token it is not taken; on the hourly check it is kept.
- `expires_in > 0` sets the expiry at `now + expires_in * 1000`. It is checked at each tick. `0` never expires.
- A fetch:
  - pages with `after=<pagination.cursor>`, at most 2;
  - maps Helix's `user_id`, `user_login`, `user_name`, `game_name`, `thumbnail_url` and `started_at`;
  - drops on 401 or 403;
  - on any other non-200, or a throw, sets `failing` and keeps `own`.
- Only one fetch runs at a time.

- [ ] **Step 1: Write the failing tests**, with fake timers and a fake `fetch` that records URL, method and headers, and answers from a queue

  The check:
  - A good token: validate is called with exactly one header, `Authorization: OAuth <t>`. Then `/helix/streams/followed?user_id=U&first=100` is called with `Bearer` and `Client-Id`. `own` holds the mapped list, and `signedIn` is true.
  - A refused token (401): the older sign-in stays, and so does its list.
  - A good token without `user:read:follows`: refused.

  Newest wins (Review Focus 2):
  - Tokens A then B, with B's check answering first, then A's: B is in use.
  - Tokens A then B, with B refused: A is in use.
  - `give(null,'s1')` while s1's check is in flight: never taken.
  - `give(null,'s2')` for a sign-in s1 gave: ignored.
  - `give(null,'s1')` for s1's sign-in: dropped, and `own` kept.

  Fetching:
  - Every 60 s.
  - `wentOffline()` at 20 s after a fetch: nothing. At 40 s: a fetch. The next regular fetch comes 60 s after that one.
  - Never more than 2 fetches in any 60 s window, even with `wentOffline()` called every 5 s.

  The list:
  - An empty answer gives empty `own.entries`.
  - The same answer twice keeps the same `entries` array (`toBe`), and only `at` moves.
  - A second page is fetched with `after=`, and only when there is a cursor.

  Drops and failures:
  - A 401 or 403 on a fetch, or on the hourly check: dropped, and `own` kept.
  - 500, 429, 400, and a network throw: kept, `failing` true, retried at the next tick.
  - `expires_in: 3600`: dropped after an hour. `expires_in: 0`: never dropped.

  `helix`:
  - It adds `Bearer` and `Client-Id`, and `Content-Type` on POST.
  - It answers `{status:0}` when signed out.
  - A 401 drops the sign-in.

  `twitchLiveFrom`: all four rows of the spec's table.

  No leaks: `JSON.stringify(view())` never contains the token, and `console.log`, `console.info`, `console.warn` and `console.error` (spied) never receive it.

- [ ] **Step 2: Run them and see them fail**

  Run: `node ./node_modules/vitest/vitest.mjs run src/cast-receiver/__tests__/twitchSignIn.test.ts`

- [ ] **Step 3: Implement** with `setTimeout` (one timer, rescheduled after each fetch) and `setInterval` for the hourly check, all cleared in `dispose()` and on a drop

- [ ] **Step 4: Run them and see them pass**

- [ ] **Step 5: Commit** `feat(cast): the TV checks a handed-over Twitch token and fetches who is live itself`

### Task 8: The TV takes the token: wiring, the list choice, debug line, help page

**Files:**
- Modify: `src/cast-receiver/TvApp.tsx`
- Modify: `src/cast-receiver/main.tsx`
- Modify: `src/cast-receiver/devStandIn.ts`
- Modify: `src/cast-receiver/tvText.ts`
- Modify: `src/cast-receiver/help/HelpPage.tsx`
- Modify: `docs/superpowers/specs/2026-11-29-casting-phase-2-design.md` (a note under its anti-goal)
- Modify: `CLAUDE.md` (the casting entry)
- Test: `src/cast-receiver/__tests__/TvApp.test.tsx`, `src/cast-receiver/__tests__/tvText.test.ts`

**Interfaces:**
- Consumes: `TwitchSignIn` and `twitchLiveFrom` (Task 7), and `TV_ACCEPTS` (Task 4).
- Produces:
  - `TvAppProps.onMessage(listener: (message: ToTv, senderId: string) => void): () => void`.
  - `TvAppProps.twitch?: TwitchSignIn`. With none, `TvApp` uses a stand-in that is never signed in.
  - `signInLine(view: SignInView, source: 'tv' | 'sent', now: number, raids: 'on' | 'off' | 'failing' | null): string | null` in `tvText.ts`:
    - `null` unless `view.given`;
    - otherwise `'Twitch Live: TV, 40 s'` or `'Twitch Live: sent'`, followed by `' · raids: on'` when `raids` is not null.
- `TvApp` keeps the computer's `twitchLive` with the time it came: `sent: { entries, at: Date.now() }`. `pushed.twitchLive` becomes `twitchLiveFrom(signIn view, sent)`, memoized on its inputs. `youtube` is unchanged.
- A Twitch `offline` (the tuner goes `failed` with reason `offline`, from any state but `failed`) calls `twitch.wentOffline()`.
- `main.tsx`:
  - creates the sign-in with `window.fetch.bind(window)` before the first `draw`;
  - adds `accepts: [...TV_ACCEPTS]` to `caps`;
  - passes `event.senderId` to listeners.
- `devStandIn` passes `'dev'`.

- [ ] **Step 1: Write the failing tests**
  - A `twitch-sign-in` from sender `s1` reaches `twitch.give(token, 's1')` (a spy sign-in).
  - A signed-in stand-in whose `own` holds A and B: the guide's Twitch Live shows A and B, even after the computer sends C and D.
  - The stand-in's `failing` set, with the computer's list newer: C and D are shown. (Review Focus 3.)
  - Dropped, with `own` older than `sent`: `sent`.
  - A Twitch channel answering `offline` calls `wentOffline` once.
  - The debug line shows `Twitch Live: TV,` only after a token was given.

  `signInLine`: its forms.

- [ ] **Step 2: Run them and see them fail**

- [ ] **Step 3: Implement**
  - The help page line: "If your computer is signed in to Twitch, the TV uses that sign-in to keep Twitch Live current and to follow raids, and forgets it when it closes. Signing out of PRISM in another tab, or after the computer has left the TV, does not reach it."
  - The docs notes say that `2026-12-03-tv-twitch-sign-in-design.md` reverses "names and ids only".

- [ ] **Step 4: Run `src/cast-receiver` and `src/lib/cast`, typecheck, and run `npm run build:cast`; all pass**

- [ ] **Step 5: Commit** `feat(cast): the TV keeps Twitch Live current with the computer's Twitch sign-in`

---

## Piece 3: Following a raid

### Task 9: The tuner can build a new player for a channel

**Files:**
- Modify: `src/lib/cast/tuner.ts`
- Test: `src/lib/cast/__tests__/tuner.test.ts`

**Interfaces:**
- Produces: `Tuner.tune(channel: CastChannel, options?: { fresh?: boolean }): void`. With `fresh`, it calls `engines[live].stop()` before `load`, so the Twitch engine builds a new embed (its `stop()` drops the old one).

- [ ] **Step 1: Write the failing test**
  - `tune(twitchB, { fresh: true })` while `twitchA` is on with the Twitch engine calls `engines.twitch.stop()` once, then `load(twitchB)`.
  - Without `fresh`, `stop` is not called (today's behavior).

- [ ] **Step 2: Run it and see it fail**

  Run: `node ./node_modules/vitest/vitest.mjs run src/lib/cast/__tests__/tuner.test.ts`

- [ ] **Step 3: Implement**

- [ ] **Step 4: Run it and see it pass**

- [ ] **Step 5: Commit** `feat(cast): the tuner can start a channel on a new player`

### Task 10: The raid socket module

**Files:**
- Create: `src/cast-receiver/raids.ts`
- Test: `src/cast-receiver/__tests__/raids.test.ts`

**Interfaces:**
- Consumes: `TwitchSignIn['helix']` and `SignInView.ids` (Task 7).
- Produces:

```ts
export const EVENTSUB_URL = 'wss://eventsub.wss.twitch.tv/ws'
export const RETRY_MAX_MS = 60_000
export interface SocketLike {
  onmessage: ((event: { data: unknown }) => void) | null
  onclose: (() => void) | null
  close(): void
}
export interface Raid { fromLogin: string; fromName: string; toLogin: string; toName: string }
export type RaidStatus = 'on' | 'off' | 'failing'
export interface RaidWatch {
  /** The live Twitch channel to listen to (after 5 s on), or null to stop: the socket closes. */
  follow(login: string | null): void
  status(): RaidStatus
  subscribe(listener: () => void): () => void
  dispose(): void
}
export function createRaidWatch(deps: {
  helix: TwitchSignIn['helix']
  idOf(login: string): string | null
  open(url: string): SocketLike
  onRaid(raid: Raid): void
}): RaidWatch
```

- `follow(login)`:
  1. The id comes from `idOf(login)`, else from `helix('/users?login=<login>')` and its `data[0].id`.
  2. If no socket is open, open one at `EVENTSUB_URL`. On `session_welcome`, keep `payload.session.id` and `keepalive_timeout_seconds`.
  3. POST `/eventsub/subscriptions` with `{type:'channel.raid',version:'1',condition:{from_broadcaster_user_id:id},transport:{method:'websocket',session_id}}`.
  4. On 202, keep `data[0].id` and DELETE `/eventsub/subscriptions?id=<old>` if there was one.
  5. On any other status: `failing`, and no retry until `follow` is called with another login.
- A notification for `channel.raid` whose `event.from_broadcaster_user_id` is the followed id calls `onRaid` with the four login and name fields, the logins checked with `isLogin` and the names with `nameOf`. Any other notification is ignored.
- Keepalive: no message for `(keepalive_timeout_seconds + 2) * 1000` ms means the socket is lost.
- `session_reconnect`: open `payload.session.reconnect_url` only if it is `wss:` on a host ending `.twitch.tv`. Close the old socket after the new one's welcome. The subscription id carries over.
- Lost: close the socket, then open again after 1 s, 2 s, 4 s… up to `RETRY_MAX_MS`. On the welcome, POST again. The status is `failing` until then.
- `revocation`: `failing`.
- `follow(null)` and `dispose()` close the socket and clear every timer.
- The module never calls a send method on a socket, and `SocketLike` has none.

- [ ] **Step 1: Write the failing tests** (a fake socket factory recording URLs; a fake `helix` recording calls and answering from a queue; fake timers)
  - `follow('a')`:
    - the id comes from `idOf`;
    - the socket opens only after the id is known;
    - nothing is POSTed before the welcome;
    - the POST carries the welcome's session id;
    - `status()` is `'on'`.
  - An unknown id is looked up with `/users?login=a`.
  - `follow('b')` after `'a'`: POST for b, then DELETE for a's subscription id, in that order. One socket only.
  - A notification from the followed id calls `onRaid({fromLogin:'a', toLogin:'c', …})`.
  - A notification from another id is ignored. (Review Focus 4.)
  - A target login that fails `isLogin` is ignored.
  - Keepalive timeout: the socket is closed, a new one opens after 1 s, a POST follows its welcome, and the status is `on` again.
  - `session_reconnect` to `wss://x.eventsub.wss.twitch.tv/ws?…`: the new socket opens, the old one closes only after the new welcome, and nothing is POSTed again.
  - A reconnect URL on another host: ignored, treated as lost.
  - The retry waits double up to 60 s.
  - A refused POST (429): `failing`, and no new POST on a keepalive or a lost socket. `follow('b')` tries again.
  - `follow(null)` closes the socket, and `status()` is `'off'`.
  - No socket URL ever contains the token (the fake `helix` closes over a known token; assert on the URLs).

- [ ] **Step 2: Run them and see them fail**

  Run: `node ./node_modules/vitest/vitest.mjs run src/cast-receiver/__tests__/raids.test.ts`

- [ ] **Step 3: Implement**

- [ ] **Step 4: Run them and see them pass**

- [ ] **Step 5: Commit** `feat(cast): the TV listens for the playing channel's raid over Twitch's EventSub socket`

### Task 11: TvApp follows the raid

**Files:**
- Modify: `src/cast-receiver/TvApp.tsx`
- Modify: `src/cast-receiver/main.tsx`
- Modify: `src/cast-receiver/devStandIn.ts`
- Test: `src/cast-receiver/__tests__/TvApp.test.tsx`

**Interfaces:**
- Consumes: `RaidWatch` and `Raid` (Task 10), `tune(…, {fresh})` (Task 9), the `hopped` event (Task 2), and the `TvBanner` `note` (Task 1).
- Produces:
  - `TvAppProps.raids?: (onRaid: (raid: Raid) => void) => RaidWatch`, a factory, so that `TvApp` hands in its own hop. With none, there are no raids.
  - `FOLLOW_AFTER_MS = 5_000`
  - `HOP_REBUILD_MS = 15_000`
- Rules in `TvApp`:
  - While signed in, a `kind: 'twitch'` channel that has stayed tuned for 5 s gets `follow(login)`.
  - A channel of another kind, or a dropped sign-in, gets `follow(null)` at once.
- `onRaid` acts only if the tuned channel is `twitch` with `login === raid.fromLogin`. It then:
  - tunes `{kind:'twitch', login: toLogin, name: toName, logo: null}`;
  - calls `handle({type:'hopped'})`;
  - keeps `hop = { toLogin, fromName, rebuilt: false }`.
- While the hop's channel is `tuning`, the banner's `note` is `Raid from <fromName>`.
- If it is still `tuning` 15 s after the hop (or the tuner says `failed` with no reason before that), the same channel is tuned again with `{ fresh: true }`, once. The debug line then adds `raid: new player`.
- The debug line adds `raids: <status>` once a token was given (`signInLine`).
- `main.tsx` creates the watch with `open: (url) => new WebSocket(url)` and the sign-in's `helix` and `ids`.

- [ ] **Step 1: Write the failing tests** (a fake `RaidWatch` factory capturing `onRaid` and `follow` calls)
  - Signed in, Twitch A playing: `follow('a')` after 5 s and not before.
  - An HLS stream: `follow(null)`.
  - A flip from A to B within 5 s: `follow` is never called with `'a'`.
  - A raid from A, while A plays: the TV tunes C, the banner says `Raid from A`, and the guide stays closed.
  - A raid from A after the viewer flipped to B: ignored. (Review Focus 4.)
  - A raid from A while A's stop guide is open: the guide closes, and C is tuned.
  - C still tuning at 15 s: the Twitch engine's `stop` is called once and C is loaded again. At 30 s, no second rebuild.
  - No leaks (Review Focus 5): give a known token through `onMessage`, run a fetch, a failure, a raid and a drop through a real `createTwitchSignIn` with a fake `fetch`. Every `sendNow` payload, every spied `console` call and `document.body.textContent` lack the token.

- [ ] **Step 2: Run them and see them fail**

- [ ] **Step 3: Implement**

- [ ] **Step 4: Run the whole suite** (`node ./node_modules/vitest/vitest.mjs run`), **typecheck, run `npm run build:cast`, and check that the TV bundle has no site Twitch client**: `grep -c "helix/users/follows\|followsStore" dist-cast/assets/*.js` gives 0

- [ ] **Step 5: Commit** `feat(cast): a signed-in TV follows the playing channel's raid`

### Task 12: Close-out

- [ ] Update the spec's status line to say it has been built, with this plan's path.
- [ ] Write a Gen 5 checklist for the owner, taken from the spec's "On the Gen 5" list, at the end of this plan.
- [ ] Commit `docs(cast): TV sign-in built; Gen 5 checklist`.
- [ ] Ask for one whole-branch review (EXPLORATORY, a single agent), and fix what it finds.

## Gen 5 checklist (for the owner, after the TV upload)

1. Cast from a signed-in computer, then close it. A followed channel that goes live appears in Twitch Live within about a minute, and one that ends leaves it.
2. A cast from a signed-out page behaves as before. Signing out on the computer while connected keeps the last list and stops the refresh: the debug line goes on saying `Twitch Live: TV, N s`, with N growing past a minute (no new fetch), and `raids: off`. The TV's own last list is newer than anything the computer sent, so it is the one kept.
3. On `chrome://inspect`, Google's receiver logger prints no incoming message. If it does, the TV needs `setLoggerLevel(NONE)`: tell Claude.
4. A channel that ends with a raid: the TV moves to the raided channel within a few seconds. The debug line says `raid: new player` if the old player had died. Pressing Up or Down just before the raid comes wins: the TV goes where you pressed.
5. A channel that ends without a raid, signed in or not: the guide opens with "<streamer> is offline". The computer's PRISM tab is still signed in afterwards.
