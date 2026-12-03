# Casting: the TV keeps Twitch Live up to date with the computer's Twitch sign-in

Status: draft, 2026-12-03, for the owner to approve. Builds on `2026-11-29-casting-phase-2-design.md` (phase 2: Twitch and
YouTube on the TV) and changes one of its anti-goals (see "Approaches").

**Whose words are whose:** lines marked **Owner** are the owner's decisions. Everything else is the writer's proposal;
"Calls made by the writer" at the end lists them for the owner to check.

## Intent

**Owner** (the question that started it): "Can we pass (if user is logged in) a refresh token to reciever to allow
receiver to log the same profile into twitch? We will have to add prism casting to twitch dev console to allow an external
device login to twitch".

**Owner** (why, first answer): "the main, biggest reason: Channel points. When watching twitch streams, logged in users gain
points for amount of time + buffs. UnAuth state that is lost." That cannot be done (see "What was checked", 3), so it is a
non-goal.

**Owner** (why, the one this design serves): "if streamers being followed end/start streams, the follow list sent by sender
becomes stale, let's have the client follow list sent as the init-list to use and if login fails, keep it. if login
successful, pull latest etc since logged in".

**Owner** (scope): "who's live of your follows is the only i can think of since channel points and streaks are off".

**Owner** (approach): "Phone hands it over" (approach 1 below). **Owner** (two accounts): "Newest wins".

Today the computer sends the TV its live follows (`lists`, kept current by `useCastLists` while it is connected). Once the
computer closes, nothing updates the TV: a follow who goes live never appears in Twitch Live, and one who ended stays until
someone lands on it and sees "<name> is offline". With this design the TV keeps that list current by itself for as long as
it runs.

Success: cast from a signed-in computer, close the computer, and an hour later Twitch Live on the TV holds exactly the
follows who are live now (within about a minute), flipping with Up / Down as before.

## What was checked (2026-12-03)

1. **PRISM has no refresh token.** Its Twitch sign-in is the implicit grant (`src/lib/twitchAuth.ts:84`,
   `response_type: 'token'`): an access token only, kept in `localStorage`, never renewable without the viewer.
2. **A token cannot sign in the TV's Twitch picture.** The TV plays Twitch through the Embed SDK (`twitchEngine.ts`). Its
   options take no token; Twitch's Embed docs say embedded viewers "are authenticated in the same way as the Twitch
   website": twitch.tv's own sign-in inside the player's frame, whose login opens a pop-up a TV cannot use. So a signed-in
   TV still gets ads, no sub or Turbo benefits and no mature-content setting.
3. **Channel points and watch streaks are never earned in an embed.** Twitch's Channel Points FAQ: points come only from
   the channel page on twitch.tv or Twitch's app. A developer on Twitch's forum (October 2026) tested real signed-in accounts:
   the embed counted as a view but earned no points and no streak; a muted twitch.tv tab earned both. twitch.tv cannot be
   shown inside the TV page instead (`X-Frame-Options: SAMEORIGIN`). No design of PRISM's TV page can earn them.
4. **The TV page can call Twitch directly.** `id.twitch.tv` (`/oauth2/validate`, `/oauth2/device`, `/oauth2/token`) and
   `api.twitch.tv/helix` answer any web page (`Access-Control-Allow-Origin: *`, Helix allows the `Authorization` and
   `Client-Id` headers). No server is needed.
5. **Twitch requires apps to check a token when they start and every hour after** (`GET id.twitch.tv/oauth2/validate`,
   header `Authorization: OAuth <token>`). A good token answers 200 with `client_id`, `login`, `user_id`, `scopes` and
   `expires_in`; a bad one 401. Twitch audits apps that skip the hourly check.
6. **One request lists who is live.** `GET api.twitch.tv/helix/streams/followed?user_id=<id>&first=100` (scope
   `user:read:follows`, which PRISM's sign-in has) returns the viewer's follows that are live, with login, name, game,
   title, viewer count, start time and a thumbnail; 100 a page, with a cursor for more.
7. **For later (approach 2 only):** Twitch's device sign-in needs an app of the "Public" type; PRISM's current app cannot
   become one (public apps may not use the implicit grant PRISM's site uses). Its refresh tokens work once each and lapse
   after 30 days unused; its access tokens last 4 hours. Whether the Chromecast keeps any storage between launches is
   untested on the Gen 5 (a Google Cast engineer said in 2018 that receivers keep nothing, like an incognito window).

## Goals

1. A TV that has been handed a working Twitch token keeps its Twitch Live list current by itself: who is live among that
   account's follows, refreshed about every minute, whether or not any computer is still connected.
2. The computer's list stays the starting list (**Owner**: "init-list") and the fallback: a TV with no token, or whose
   token fails, behaves exactly as today.
3. The token never leaves the TV except to Twitch, and is never shown, stored or logged.

## Non-goals

- **Channel points and watch streaks** (the owner's first reason): Twitch never credits them to an embedded player
  (checked, 3).
- Signing in the TV's Twitch picture (impossible, checked, 2): ads, subs, Turbo and mature settings stay as phase 2 left
  them.
- The TV signing in on its own with a code (approach 2): kept for later.
- Storing the token on the TV, or the TV remembering an account across launches. Every cast starts from a PRISM page,
  which hands over a fresh token.
- Any other Twitch data on the TV (stream titles and viewer counts in the guide, a channel's past broadcasts, schedules):
  ideas for later, not this design.
- Anything about YouTube: its list still comes only from the computer.
- Showing which account the TV uses, on the TV or in any message the TV sends.

## Anti-goals

- The token reaching anything but Twitch's two hosts, or appearing in a message the TV sends, a log, the console, the debug
  line, the screen or an address.
- A signed-out phone that joins taking the TV's sign-in or list away.
- A TV whose Twitch Live goes blank or breaks because Twitch is down or the token was refused.
- The TV calling Twitch more than about once a minute, plus the hourly check.
- Any change for a TV that never gets a token, or for a phase 1 TV.

## Approaches

- **1. The computer hands over its token (Owner's pick).** On connecting to a TV that says it accepts one, PRISM sends the
  TV its current Twitch token. The TV checks it with Twitch, which also names the account and PRISM's app, and fetches who
  is live every minute. Nothing to register in the dev console, no unknowns about the device, one piece of work. The cost:
  the token can do everything PRISM's sign-in can (nine read-only scopes, of which the TV uses one), and a cast started from
  a signed-out page brings none.
- **2. The TV signs in with its own code.** The TV shows a code and QR code, the viewer approves at twitch.tv/activate,
  and the TV gets its own follows-only token that renews itself. Needs a new Public app in the dev console, a code screen
  driven by the remote, and a lab test of whether the Gen 5 keeps anything between launches; if it does not, every cast
  would need a new approval. Kept for a later day, if the TV should ever be signed in whoever casts.
- **Ruled out:** passing a refresh token (PRISM has none, checked 1); signing in the player (checked 2); the history
  server holding viewers' tokens (it would need accounts and token storage on the server, for one list).

**This reverses a phase 2 anti-goal** ("A token or a viewer account reaching the TV. The TV gets names and ids only."):
**Owner**, 2026-12-03, by picking approach 1. The phase 2 non-goal "the TV calling Twitch's data APIs" goes with it, for
this one request.

## How it works

### The message

A new message on PRISM's namespace, computer to TV:

```ts
interface TwitchSignInMessage {
  v: 1
  type: 'twitch-sign-in'
  /** The computer's Twitch access token; null when the computer has signed out. */
  token: string | null
}
```

- Parsed strictly like every other message: `token` is `null` or 20 to 64 ASCII letters and digits (Twitch's tokens are
  30 lowercase letters and digits today; the range leaves room for a change). Anything else is ignored.
- **The TV says it takes it.** `caps` gains an optional `accepts: string[]`, the extra messages this TV takes; this TV
  says `['twitch-sign-in']`. `caps.tv` stays 2 (today's senders read any other number as a phase 1 TV). A sender reads
  `accepts` as a filtered list of names it knows; a TV whose `caps` has none never gets a token.
- Never sent the other way. `now` and `caps` carry nothing about the account.

### The computer's side

- While connected to a TV whose `caps` accept it, the page sends the signed-in viewer's token (`state.auth.token`): once
  per session, and again whenever it changes (a new sign-in).
- When the viewer signs out (the token goes from a value to none, including PRISM's own logout after an expired session)
  and this session was sent a token, the page sends `token: null`.
- A page that is signed out when it connects sends nothing, so it cannot take a signed-in TV's list away (phase 2's rule
  for empty lists).
- `lists` is sent exactly as today: it is the TV's starting list.

### The TV's side

The TV holds at most one sign-in: the token, the sender that gave it, and what Twitch's check said (`user_id`,
`client_id`). It lives in memory in one module and goes when the page closes.

1. **A token arrives** from sender S: the TV checks it (`/oauth2/validate`). It is taken only if Twitch answers 200 and its
   scopes include `user:read:follows`. Taken, it **replaces any sign-in the TV had** (**Owner**: newest wins), even one
   from another account, and the TV fetches at once. Refused (401, scope missing): it is dropped, and the TV keeps what it
   had (an older sign-in, or the computer's list). **Owner**: "if login fails, keep it".
2. **Newest means newest sent.** If two tokens arrive close together, the later one wins even if its check answers first
   or the earlier one's check answers later.
3. **Fetching:** `GET /helix/streams/followed` for the checked `user_id`, with `Authorization: Bearer <token>` and
   `Client-Id` from the check (so the TV build needs no Twitch settings of its own). Up to two pages (`MAX_LIST`, 200
   entries). Every 60 s while signed in (the rail's own pace, `LIVE_REFRESH_MS`), and also at once when a Twitch channel
   answers `offline`, if the last fetch is more than 15 s old.
4. **The result becomes Twitch Live**, mapped as the computer maps its list (`toLists` in `useCastLists.ts`): login,
   name, game, and the stream's thumbnail at 320 x 180 as the picture, checked by the same rules (`isLogin`, `nameOf`,
   `safeLogo`). Ordered as the computer orders it: the channel that went live most recently first (`sortNewestLiveFirst`'s
   rule, on `started_at`), ties in Twitch's order.
5. **An empty answer counts.** Nobody live means an empty Twitch Live, and Up / Down fall back to the HLS / DASH list as
   phase 2 does for a list under two. (A list from a computer is still never replaced by an empty one.)
6. **While signed in, the computer's Twitch Live is not used**: `lists.twitchLive` from any sender is ignored (the TV's
   own is as fresh or fresher, and a different account's token replaces the sign-in within a second). `lists.youtube` is
   taken as always.
7. **The hourly check** repeats step 1's check for the token in use. A 401 there, or from a fetch, or the token's
   `expires_in` running out, **drops the sign-in**: the TV keeps the list it last had and takes the computer's `lists`
   again from then on.
8. **Other failures** (no network, Twitch 5xx, 429): the TV keeps the list it last had and tries again at the next tick.
   Nothing is shown on screen beyond the debug line.
9. **`token: null`** from the sender that gave the sign-in drops it (the list stays). From any other sender it is
   ignored. A sender that disconnects leaves the sign-in in place: that is the point.

### What Up / Down use for Twitch

| The TV | Twitch Live is |
|---|---|
| Never got a token, or none was accepted | the computer's last list (today) |
| Signed in, last fetch worked | the TV's own fetch, including an empty one |
| Signed in, fetches failing | the last list it had, from either source |
| Sign-in dropped (401, sign-out, expired) | the last list it had, until a computer sends a new one |

### Keeping the token safe

1. Memory only, in the one module that uses it: never on `window`, in storage, cookies, an address or a query string.
2. Sent only to `https://id.twitch.tv/oauth2/validate` and `https://api.twitch.tv/helix/...`, in headers.
3. The TV page also runs other people's scripts in its own context: Google's receiver script (loaded first, part of the
   Cast platform), and Twitch's embed script and YouTube's IFrame API (loaded at the first tune). The module keeps its own
   reference to `fetch` taken when the page starts, before Twitch's and YouTube's scripts load, so a script that replaced
   `window.fetch` would never see the token. The remaining exposure, Twitch's and Google's own scripts, is accepted.
4. Never in `now`, `caps` or any other TV message, the debug line, a notice, `console` or the logger, including in error
   text (an error from a fetch is reduced to its status before it is kept).
5. Cast's link between a computer and the TV is encrypted. Any device on the network can join the TV's session and send
   it messages, but cannot read what another sender sent. A device that sends its own token switches the TV's Twitch Live
   to its follows (newest wins), which `lists` already allows today.

### What the screen shows

- Nothing new on the TV, except the debug line (where it already shows) saying where Twitch Live came from and how old it
  is, such as "Twitch Live: TV, 40 s" or "Twitch Live: sent". Never the account.
- The cast help page (`cast/index.html`) gains one line: the TV uses the computer's Twitch sign-in, if it has one, to keep
  Twitch Live current, and forgets it when it closes.
- No setting to turn it off, and no new Matomo event.

## Deploy order

Either order is safe: a sender only sends the token to a TV whose `caps` say it takes it, and an old TV ignores a type it
does not know. The TV first is better, so the feature works the moment the site lands. The owner's rule while the Cast app
is unpublished applies: PR, merge, prod TV upload, no staging round.

## Testing

- **Messages:** `twitch-sign-in` parsing (token pattern, null, wrong types, missing fields); `caps.accepts` both ways (a
  phase 2 TV's `caps` without it still parses, and gets no token).
- **The computer:** sends only to a TV that accepts it; once per session per token; again on a new token; `null` only on
  a sign-out after a token was sent this session; nothing when signed out at connect.
- **The TV's sign-in**, with a fake `fetch` and a fake clock: a good token, then a fetch that becomes Twitch Live; a
  refused token or a missing scope keeps the older sign-in or list; newest wins, including checks answering out of order;
  `null` from the giving sender drops it, from another is ignored; a disconnect keeps it; a 401 on fetch or check drops it
  and keeps the list; network errors and 5xx keep the list; an empty answer empties Twitch Live; the hourly check; the
  early fetch after `offline` and its 15 s floor; `lists.twitchLive` ignored while signed in, `lists.youtube` taken; the
  second page; expiry.
- **Mapping and order:** rows with a bad login or name dropped, thumbnail size and host check, newest live first, ties,
  the 200 cap.
- **No leaks:** a run through every path with a known token, asserting it appears in no `sendNow` payload, no debug line,
  no `console` call (spied) and no text on the page.
- Phase 1 and phase 2 tests keep passing.
- **On the Gen 5, by the owner:** cast from a signed-in computer and close it; a followed channel going live appears in
  Twitch Live within about a minute and one that ends leaves it; Up / Down through the new list; a cast from a signed-out
  page behaves as today; signing out on the computer while connected keeps the last list and stops the refresh (the debug
  line says so).

## Left to the builder

File names and module split (the sign-in and fetch on the TV side, the pure mapping shared with `useCastLists` where it
fits); how `main.tsx` hands the sender's id to the TV app with the message; timers; how a check that gets no answer at all
is retried; the exact debug line wording; the help page's wording; test structure.

## Calls made by the writer, for the owner to check

1. The message is `twitch-sign-in` with `token: string | null`; the TV says it takes it in `caps.accepts`, and `caps.tv`
   stays 2.
2. A token is 20 to 64 letters and digits.
3. The TV checks a token when it arrives and every hour, and takes it only with `user:read:follows`.
4. Fetch every 60 s, plus once early when a Twitch channel answers `offline` (not within 15 s of the last fetch); up to
   200 entries.
5. While signed in, the computer's Twitch Live is ignored, and an empty answer empties the list.
6. A refused or expired token drops the sign-in and keeps the last list; other failures keep the list and retry.
7. Only the sender that gave the token can take it back (`null`); a disconnect keeps it.
8. The token lives in memory only, behind a `fetch` reference taken at start, and appears in no message, log or screen.
9. Nothing new on the TV screen beyond the debug line; a line on the cast help page; no account shown anywhere; no
   setting to turn it off; no new counting.
10. The TV deploys first (either order is safe).
11. Twitch Live keeps the computer's order: newest live first.

## Ideas for later (not in this design)

- The same request already carries each stream's title and viewer count: the guide could show them.
- A signed-in TV could list a channel's past broadcasts or schedule.
- Approach 2 (the TV's own code), after a lab run on whether the Gen 5 keeps storage between launches.
- Twitch's UserVoice request to let approved apps earn channel points:
  <https://twitch.uservoice.com/forums/310213-developers/suggestions/51815463-let-approved-multi-view-apps-earn-channel-points-a>
