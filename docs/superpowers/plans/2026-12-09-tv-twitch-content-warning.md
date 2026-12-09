# TV content warning Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A signed-in TV knows which Twitch channels carry a content warning, marks them in the guide, says "Content warning" while one tunes, and explains why it never started; plus a Gen 5 lab test of two ways past the warning.

**Architecture:** The TV's sign-in (`twitchSignIn.ts`) already holds the token and the login-to-id map. It gains one map of answers (`warnings`, login -> warned or not, and when), filled after every good Twitch Live fetch (`/helix/channels`, 100 ids a call) and, for a channel outside the list, by `lookUp(login, id?)` at tune time. `TvApp` reads it through `hasWarning(view, login)` for the guide row, the banner word and the failure words (now in `tvText.ts`).

**Tech Stack:** React 19, TypeScript, Vitest (fake timers), Testing Library; the lab page is plain ES5 HTML.

**Spec:** `docs/superpowers/specs/2026-12-06-tv-twitch-content-warning-design.md`

## Global Constraints

- A channel with **any** `content_classification_labels` entry counts as warned (spec, "What shaped it"). `is_mature` is never read.
- Every Twitch call goes through the sign-in's own signed path and gives up after `CALL_TIMEOUT_MS` (15 s). The token never reaches anything but Twitch's two API hosts.
- Not signed in: no lookup, nothing changes from today.
- A failed list lookup keeps the last answers. A drop (sign-out, refused or expired token) or another account empties them.
- A single lookup's answer is asked again only after `WARNING_HOLD_MS = 600_000` (10 minutes).
- The wait stays `EMBED_FAIL_AFTER_MS` (60 s). Up and Down still go through warned channels. OK while tuning still opens the guide.
- Words, exactly: guide detail `⚠ Content warning` (after the game, joined by ` · `); state word `Content warning`; short stop text `<name> has a content warning`; full message `<name> has a content warning that Twitch asks you to accept on screen, and the TV remote can't reach it. Watch it on your phone or computer, or press Up or Down for another channel.` "Offline" wins over all of these.
- Only `kind: 'twitch'` (live channels) is ever marked.
- No change to `messages.ts` or the computer.
- Commit messages carry no Co-Authored-By line (it goes in the PR description only).

## Review Focus

1. **The account changes while a lookup is in flight** (newest wins): its answer must not land in the new account's map. Pinned in Task 1 (list) and Task 2 (single).
2. **A raid to a warned channel:** the banner says "Content warning" while it tunes (it wins over "Raid from …", because it explains the screen the viewer sees), and the failure text is the warning text. Pinned in Task 3.
3. **A tuned channel the TV has never seen, before the token's check has answered:** the lookup must run once the TV is signed in, not be lost. Pinned in Task 2 (TvApp effect re-runs on `signedIn`).
4. **A warned channel that plays anyway** (accepted before, or a label without the screen): it shows "Live" and nothing extra. Pinned in Task 3.
5. **A Twitch answer with odd rows** (no login, labels not an array, a row of another shape): ignored, never throws, never marks. Pinned in Task 1.

---

### Task 1: The sign-in learns which live channels carry a warning

**Files:**
- Modify: `src/cast-receiver/twitchSignIn.ts`
- Modify: `src/cast-receiver/TvApp.tsx:67` (`NEVER_SIGNED_IN_VIEW` gains `warnings: new Map()`)
- Modify: `src/cast-receiver/__tests__/TvApp.test.tsx:86` (`fakeSignIn`'s start view gains `warnings: new Map()`)
- Test: `src/cast-receiver/__tests__/twitchSignIn.test.ts`

**Interfaces:**
- Produces: `export interface Warning { warned: boolean; at: number }`; `SignInView.warnings: ReadonlyMap<string, Warning>` (keys are lowercase logins); `export function hasWarning(view: SignInView, login: string): boolean`; `export const WARNING_HOLD_MS = 600_000`.

- [ ] **Step 1: Give the test fake its own queue for `/helix/channels`**

In the test's `fetchFn`, route `https://api.twitch.tv/helix/channels` to a new `channels: Queued[]` (default `{ status: 200, body: { data: [] } }`) and `https://api.twitch.tv/helix/users` to `users: Queued[]` (default `{ status: 200, body: { data: [] } }`), so the existing `others` queue (used by the `helix` tests) is untouched. Add a helper `channel(login: string, labels: unknown = [])` that builds a `/channels` row `{ broadcaster_id: \`id_${login}\`, broadcaster_login: login, broadcaster_name: login.toUpperCase(), content_classification_labels: labels }`. Run the suite: all existing tests still pass.

- [ ] **Step 2: Write the failing tests** (new `describe('content warnings')`)

```ts
it('after a good fetch, looks up the live channels’ labels, 100 ids a call', async () => {
  const many = Array.from({ length: 150 }, (_, i) => `c${i}`)
  followed.push(live(many.slice(0, 100), 'next'), live(many.slice(100)))
  signIn.give(T1, 's1')
  await flush()
  const lookups = calls.filter((c) => c.url.startsWith('https://api.twitch.tv/helix/channels'))
  expect(lookups).toHaveLength(2)
  expect(new URL(lookups[0].url).searchParams.getAll('broadcaster_id')).toHaveLength(100)
  expect(new URL(lookups[1].url).searchParams.getAll('broadcaster_id')).toEqual(many.slice(100).map((l) => `id_${l}`))
  expect(headersOf(lookups[0])).toEqual({ Authorization: `Bearer ${T1}`, 'Client-Id': 'CID' })
})
it('any label marks a channel, none does not', ...)        // ['vio','denims']: vio labels ['Gambling'], denims [] -> hasWarning vio true, denims false, 'VIO' (case) true
it('a failed lookup keeps the answers it had', ...)       // second minute: channels.push({ status: 500 }) -> vio still warned
it('a drop or another account empties them', ...)         // give(null,'s1') -> warnings.size 0; and: T2 for user U2 -> empty until its own lookup
it('an answer that comes after the account changed is not kept', ...) // hold the /channels answer, give T2 (U2), then release -> U2's map has no 'vio'
it('rows it cannot read are left out', ...)               // data: [null, {broadcaster_login: 'x'}, {broadcaster_login: 'y', content_classification_labels: 'Gambling'}] -> no throw, x and y not warned
it('no lookup when nobody is live', ...)                  // live([]) -> no /channels call
```

`hasWarning` with no answer for a login is `false`.

- [ ] **Step 3: Run to see them fail**

Run: `node ./node_modules/vitest/vitest.mjs run src/cast-receiver/__tests__/twitchSignIn.test.ts`
Expected: the new tests FAIL (`hasWarning` not exported / no `/channels` calls).

- [ ] **Step 4: Implement**

- `NOT_SIGNED_IN` and `take()`'s "another account" branch set `warnings: new Map()`; `drop()` sets `warnings: new Map()`.
- After `fetchNow`'s final `set({ own, ids, failing: false })`, call `void labelsFor(mine, ids)`: for each batch of 100 ids, `GET /channels?broadcaster_id=…&broadcaster_id=…` through the same signed call `helix` uses (a 401 drops, as there). If every batch answered 200 with a `data` array, write `{ warned: labels is a non-empty array, at: now() }` for each row with a `broadcaster_login` (lowercased) into a copy of the map and `set({ warnings })`; if any batch failed, change nothing. Discard the whole result if `inUse !== mine` or `disposed` when it ends. No call when `ids` is empty.
- `hasWarning(view, login)` = `view.warnings.get(login.toLowerCase())?.warned === true`.

- [ ] **Step 5: Run the sign-in tests, then the TvApp tests (the fake's new field)**

Run: `node ./node_modules/vitest/vitest.mjs run src/cast-receiver/__tests__/twitchSignIn.test.ts src/cast-receiver/__tests__/TvApp.test.tsx`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/cast-receiver/twitchSignIn.ts src/cast-receiver/TvApp.tsx src/cast-receiver/__tests__/twitchSignIn.test.ts src/cast-receiver/__tests__/TvApp.test.tsx
git commit -m "feat(cast): the TV's sign-in learns which live Twitch channels carry a content warning"
```

### Task 2: A channel outside the list is looked up when it is tuned

**Files:**
- Modify: `src/cast-receiver/twitchSignIn.ts` (`lookUp`)
- Modify: `src/cast-receiver/raids.ts` (`Raid.toId`)
- Modify: `src/cast-receiver/TvApp.tsx` (calls `lookUp`; `NEVER_SIGNED_IN.lookUp`)
- Test: `src/cast-receiver/__tests__/twitchSignIn.test.ts`, `raids.test.ts`, `TvApp.test.tsx`

**Interfaces:**
- Consumes: `Warning`, `SignInView.warnings`, `WARNING_HOLD_MS` (Task 1).
- Produces: `TwitchSignIn.lookUp(login: string, id?: string | null): void`; `Raid.toId: string | null` (from `to_broadcaster_user_id`).

- [ ] **Step 1: Write the failing tests**

Sign-in (`describe('looking up one channel')`):
```ts
it('finds the id through /users, then the labels', ...)      // signed in, lookUp('cohh'): calls /users?login=cohh then /channels?broadcaster_id=<id>; hasWarning true for labels ['Gambling']
it('uses the id it is given, or the one from the list', ...) // lookUp('cohh','22') -> no /users call; a login in view.ids -> no /users call
it('asks again only after 10 minutes', ...)                  // second lookUp at +599_999 ms: no call; at +600_000: calls
it('a listed channel’s fresh answer needs no call', ...)      // vio answered by the list lookup -> lookUp('vio') makes no call
it('one lookup at a time per login', ...)                    // two lookUp('cohh') before the answer -> one /users call
it('does nothing when signed out, and drops an answer for an account no longer in use', ...)
it('a failed lookup writes nothing, and may be asked again at once', ...)
```
Raids: the existing "is passed on, with names" expectation gains `toId: '9'` (the id `raidFrom` puts in the event); add one case where the event has no `to_broadcaster_user_id` -> `toId: null`.
TvApp (inside `describe('with the computer’s Twitch sign-in')`; `fakeSignIn` gains `lookUp: vi.fn()`):
```ts
it('asks the sign-in about a Twitch channel it tunes, once signed in', ...) // fakeSignIn({given:true,signedIn:false}); watch(TWITCH('denims')) -> lookUp not called; set({signedIn:true}) -> lookUp('denims')
it('asks about a raid’s target with the raid’s id', ...)                  // in 'following a raid': raid {...RAID, toId: '22'} -> lookUp called with ('cohhcarnage','22') before the tune
```
`RAID` in the TvApp tests gains `toId: '22'`.

- [ ] **Step 2: Run to see them fail**

Run: `node ./node_modules/vitest/vitest.mjs run src/cast-receiver/__tests__/twitchSignIn.test.ts src/cast-receiver/__tests__/raids.test.ts src/cast-receiver/__tests__/TvApp.test.tsx`
Expected: FAIL (`lookUp` is not a function, `toId` missing).

- [ ] **Step 3: Implement**

- `lookUp`: return if not signed in, if `warnings.get(key)` is younger than `WARNING_HOLD_MS`, or if `key` is already being looked up (a `Set<string>` of logins in flight, cleared when it ends). Id order: the `id` argument, `current.ids.get(key)`, else `/users?login=` (first row's `id`; none -> stop). Then one `/channels?broadcaster_id=<id>` call; write `{ warned, at: now() }` for that login into a copy of the map only if `inUse` is still the account that asked and not disposed. Every call through the signed path (15 s timeout, 401 drops).
- `raids.ts` `notified`: put the `toId` it already reads into the `Raid` it passes on.
- `TvApp`: `const lookFor = signIn.signedIn && view.channel?.kind === 'twitch' ? view.channel.login : null`; `useEffect(() => { if (lookFor !== null) twitch.lookUp(lookFor) }, [lookFor, twitch])`. In `onRaid`, call `twitch.lookUp(raid.toLogin, raid.toId)` before `tuner.tune(target)`. `NEVER_SIGNED_IN.lookUp` is a no-op.

- [ ] **Step 4: Run the three files**

Same command as Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/cast-receiver/twitchSignIn.ts src/cast-receiver/raids.ts src/cast-receiver/TvApp.tsx src/cast-receiver/__tests__/twitchSignIn.test.ts src/cast-receiver/__tests__/raids.test.ts src/cast-receiver/__tests__/TvApp.test.tsx
git commit -m "feat(cast): the TV looks up a Twitch channel's content warning when it tunes one outside its list"
```

### Task 3: The guide, the banner and the message say so

**Files:**
- Modify: `src/cast-receiver/tvText.ts` (`stopText` gains `warned`; `failureText` moves here from `TvApp.tsx`; `WARNING_WORD`)
- Modify: `src/cast-receiver/TvGuide.tsx` (prop `isWarned`)
- Modify: `src/cast-receiver/TvApp.tsx`
- Test: `src/cast-receiver/__tests__/tvText.test.ts`, `TvApp.test.tsx`

**Interfaces:**
- Consumes: `hasWarning(view, login)` (Task 1).
- Produces: `export const WARNING_WORD = 'Content warning'`; `stopText(name: string, state: TvState, reason: FailReason | null, warned = false): string | null`; `export function failureText(name: string, state: TvState, reason: FailReason | null, warned = false): string | null`; `TvGuide` prop `isWarned?: (login: string) => boolean`.

- [ ] **Step 1: Write the failing tests**

tvText:
```ts
expect(stopText('vio', 'failed', null, true)).toBe('vio has a content warning')
expect(stopText('vio', 'failed', 'blocked', true)).toBe('vio has a content warning')
expect(stopText('vio', 'failed', 'offline', true)).toBe('vio is offline')
expect(stopText('vio', 'tuning', null, true)).toBeNull()
expect(failureText('vio', 'failed', null, true)).toBe("vio has a content warning that Twitch asks you to accept on screen, and the TV remote can't reach it. Watch it on your phone or computer, or press Up or Down for another channel.")
expect(failureText('vio', 'failed', 'offline', true)).toBe('vio is offline. Press Up or Down for another channel.')
expect(failureText('vio', 'failed', null)).toBe('vio is not available right now. Press Up or Down for another channel.')
expect(failureText('vio', 'playing', null, true)).toBeNull()
```
TvApp (new `describe('a channel with a content warning')` inside 'Twitch and YouTube on the TV'; a signed-in `fakeSignIn` whose `warnings` holds `denims: { warned: true, at: Date.now() }`):
```ts
it('says Content warning in place of Tuning…, then why after 60 s', ...)  // watch(TWITCH('denims')): banner has 'Content warning', not 'Tuning…'; wait(EMBED_FAIL_AFTER_MS) -> alert is the full warning text
it('a channel without one is unchanged', ...)                              // watch(TWITCH('vio')): 'Tuning…'; after 60 s 'vio is not available right now. Press Up or Down for another channel.'
it('offline wins', ...)                                                     // twitch.fail('offline') -> 'denims is offline. Press Up or Down for another channel.'
it('shows Live when it plays anyway', ...)                                  // embedPlays -> banner 'Live', no 'Content warning'
it('marks the row in the guide after its game', ...)                       // send(LISTS); press Enter -> denims row 'Fortnite · ⚠ Content warning'; vio row 'Just Chatting' only
it('says so beside the open guide too', ...)                                // after failure, Enter -> compact banner (testid tv-now) 'denims has a content warning'
it('a raid to a warned channel says Content warning, not Raid from', ...)  // in 'following a raid', COHH warned: banner 'Content warning'
```
`EMBED_FAIL_AFTER_MS` comes from `../../lib/cast/tuner`.

- [ ] **Step 2: Run to see them fail**

Run: `node ./node_modules/vitest/vitest.mjs run src/cast-receiver/__tests__/tvText.test.ts src/cast-receiver/__tests__/TvApp.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement**

- `stopText`: a `failed` state with `warned` and a reason other than `'offline'` reads `${name} has a content warning`.
- `failureText` (moved): the warned case returns the full sentence of Global Constraints; otherwise `${stopText(...)}. Press Up or Down for another channel.` as today.
- `TvGuide`: the detail line is `[entry.detail, warned ? '⚠ Content warning' : null]` joined with ` · `, where `warned = entry.channel.kind === 'twitch' && isWarned?.(entry.channel.login) === true`.
- `TvApp`: `const warned = channel?.kind === 'twitch' && hasWarning(signIn, channel.login)`; `const warningNote = warned && state === 'tuning' ? WARNING_WORD : null`; `message` uses `failureText(channel.name, state, reason, warned)`; the compact banner's note is `stopText(channel.name, state, reason, warned) ?? warningNote ?? hopNote`; the big banner's is `preview ? null : (warningNote ?? hopNote)`; `TvGuide` gets `isWarned={(login) => hasWarning(signIn, login)}`.

- [ ] **Step 4: Run the two files**

Same command as Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/cast-receiver/tvText.ts src/cast-receiver/TvGuide.tsx src/cast-receiver/TvApp.tsx src/cast-receiver/__tests__/tvText.test.ts src/cast-receiver/__tests__/TvApp.test.tsx
git commit -m "feat(cast): the TV marks a warned Twitch channel in the guide, says Content warning while it tunes, and why it never started"
```

### Task 4: The leak test, the whole suite, the build, the docs

**Files:**
- Modify: `src/cast-receiver/__tests__/TvApp.test.tsx` (leak test)
- Modify: `CLAUDE.md` (the casting sign-in entry), the spec's status line

- [ ] **Step 1: Extend the leak test**

In its `fetchFn`, answer `/helix/channels` with `200, { data: [{ broadcaster_id: '22', broadcaster_login: 'cohhcarnage', content_classification_labels: ['Gambling'] }, { broadcaster_id: '11', broadcaster_login: 'audrareins', content_classification_labels: ['MatureGame'] }] }`. After the raid, add `expect(signIn.view().warnings.get('audrareins')?.warned).toBe(true)` so the path is proven to have run; every existing assertion (token in no markup, title, socket, log, non-Twitch request) stays.

- [ ] **Step 2: Run everything**

Run: `node ./node_modules/vitest/vitest.mjs run` (whole suite), `pnpm exec tsc -b --noEmit` (or the repo's `typecheck` script), `pnpm lint`, `pnpm build:cast`.
Expected: all green; `dist-cast` built. A suite that fails with `UNKNOWN ... aria-query` is the known Windows flake: run it again before reading anything into it.

- [ ] **Step 3: Docs**

`CLAUDE.md`: one sentence in the "TV's own Twitch sign-in" entry: the sign-in also learns content warnings (`warnings`, `hasWarning`, `lookUp`), shown in the guide, the banner and the failure words; spec `2026-12-06-tv-twitch-content-warning-design.md`. Spec status: "Approved 2026-12-09, built (plan `docs/superpowers/plans/2026-12-09-tv-twitch-content-warning.md`)."

- [ ] **Step 4: Commit**

```bash
git add src/cast-receiver/__tests__/TvApp.test.tsx CLAUDE.md docs/superpowers/specs/2026-12-06-tv-twitch-content-warning-design.md
git commit -m "test(cast): the token stays out of everything through the content-warning lookups; docs"
```

### Task 5: The lab test for the Gen 5 run

**Files:**
- Modify: `tools/cast-lab/site/index.html` (arm `twitch-gate`)
- Modify: `tools/cast-lab/site/sender.html` (button 9)
- Modify: `tools/cast-lab/README.md` (test table), `tools/cast-lab/FINDINGS.md` (the run to make)

- [ ] **Step 1: Add test 9, "Twitch with a content warning: OK hands the keys to the player"**

`ARMS` and `LABEL` gain `'twitch-gate'`. It builds the player exactly as `twitch-above` with `stage.classList.add('full')` (above the touch layer, full screen), and sets `me.gate = true`. In `onKey`, while `current.gate`: OK calls `frameOf(box).focus()` (the embed's `iframe`) and logs the focus before and after and `document.hasFocus()`; it is not the sound test. From then on a key the page still sees is logged as usual (that it reached the page is itself the finding). Log `window` `focus` (the page took the keys back) besides the existing `blur`. A 45 s timer after OK calls `takeKeysBack()` and logs it, so the TV is never left without keys. The existing event logging already shows whether `VIDEO_PLAY` / `playing` came after an accept.

- [ ] **Step 2: Sender and README**

`sender.html`: `<button class="tw" data-arm="twitch-gate" disabled>9 Twitch, content warning: OK into the player</button>`. README: the row `| 9 Twitch, content warning | One full-screen player above the touch layer; OK focuses its frame, so the remote's keys go to Twitch's button. The page takes the keys back 45 s after. |`.

- [ ] **Step 3: FINDINGS.md: the run to make**

A section "Run 7 (to do): the content warning" listing, for a channel that has a label (any warned channel on the TV's guide): try 1, test 9: does OK then reach "Start watching", do the arrows move between Twitch's buttons, does Back return to PRISM, does the stream start (`VIDEO_PLAY`)? Try 2, with an Android TV mouse-toggle app on the Chromecast and PRISM's own TV page: does the pointer show over the Cast receiver, does a tap on the button start the stream? Both: is the consent remembered the next time that channel is tuned (retune it), and does a channel with only a "Mature-rated game" label bring the screen up?

- [ ] **Step 4: Check the page still parses, and commit**

Run: `node -e "const h=require('fs').readFileSync('tools/cast-lab/site/index.html','utf8');const s=h.match(/<script>([\s\S]*?)<\/script>/g);for(const x of s)new Function(x.replace(/<\/?script>/g,''));console.log('ok',s.length)"`
Expected: `ok` and the script count.

```bash
git add tools/cast-lab
git commit -m "test(cast-lab): test 9, OK hands the keys to a Twitch content warning, and the run to make"
```
