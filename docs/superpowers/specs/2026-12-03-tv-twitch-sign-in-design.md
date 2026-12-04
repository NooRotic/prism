# Casting: the TV keeps Twitch Live up to date with the computer's Twitch sign-in, and follows raids

Status: **approved by the owner, 2026-12-03** ("Approve it"), with the writer's calls below as written. Raids, the owner's
sign-out answer and "When the picture stops" were added the same day, before approval. Builds on
`2026-11-29-casting-phase-2-design.md` (phase 2: Twitch and YouTube on the TV) and changes one of its anti-goals (see
"Approaches").

**Built 2026-12-03** on branch `claude/tv-twitch-signin-design-ac003d`, from `docs/superpowers/plans/2026-12-03-tv-twitch-sign-in.md`
(12 tasks, all three pieces). Not yet pushed, merged or uploaded to the TV; the plan ends with the Gen 5 checklist for the
owner. The builder's own calls: the hop's new player comes after 15 s (`HOP_REBUILD_MS`), and the 5 s wait before
listening (`FOLLOW_AFTER_MS`) runs from the tune, whatever the picture does in it.

A whole-branch review then found one blocker and eleven smaller defects, all fixed on the branch:
- The stop guide's 15 s count starts at the stop. Before, a stop the tuner found in its own tick closed the guide before it drew.
- Every Twitch call the TV makes gives up after 15 s (`CALL_TIMEOUT_MS`), so a hung fetch no longer stops the minute's cycle.
- A first token check that cannot be read is tried again after 5 s, then 15 s, then every minute (`RECHECK_MS`, rule 8).
- A Twitch or YouTube player that stopped moving with no word from it is rebuilt on the next pick of its kind, raid or not.
- A raid that comes while the viewer's flip is waiting is not followed.
- A hop is done once it plays. Before that, an `offline` also earns the hop its one new player, since it may be the raider's own.
- Another account's token restarts the raid watch at once.
- A subscription made across a `session_reconnect` is kept.

Two of these are the builder's calls: the 15 s limit and the retry steps.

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

**Owner** (raids, added the same day): "check twitch's api if we can support raid hopping with streamers when they raid out
to other streamers. currently any ending of stream stops there, before a stream ends, a raid message event might be fired.
Only add if we can support raids to new streamers". It can (see "What was checked", 8): Twitch's raid event names any
target, followed or not. So it is in, as "Following a raid".

**Owner** (after the builder check, asked whether signing out should revoke the token): "leave sign-out and do not cause
user to need to re-login anywhere after a prism cast session. TV should keep going and if detects a dead/offline stream
present the guide and show a '<streamer> is offline' message". So sign-out is unchanged, and "When the picture stops" is
new.

Today the computer sends the TV its live follows (`lists`, kept current by `useCastLists` while it is connected). Once the
computer closes, nothing updates the TV: a follow who goes live never appears in Twitch Live, and one who ended stays until
someone lands on it and sees "<name> is offline". With this design the TV keeps that list current by itself for as long as
it runs.

Success: cast from a signed-in computer, close the computer, and an hour later Twitch Live on the TV holds exactly the
follows who are live now (within about a minute), flipping with Up / Down as before; and when the channel on the TV raids
out at the end of its stream, the TV moves to the raided channel within a few seconds instead of stopping.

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
8. **A signed-in TV can hear where the playing channel raids.** Twitch's EventSub `channel.raid` (version 1) fires "when
   the raid starts and viewers are sent to the target channel" and names the target (`to_broadcaster_user_id`, `_login`,
   `_name`), the raider (`from_...`) and `viewers`. Its condition `from_broadcaster_user_id` picks the channel whose
   outgoing raids to hear, and it needs **no authorization** from anyone, so the sign-in's token needs no new scope. A web
   page gets it over Twitch's EventSub WebSocket (`wss://eventsub.wss.twitch.tv/ws`), which takes subscriptions made with
   a user token only (an app token fails): so it works only while the TV is signed in. The target can be any channel.
   Limits per account (PRISM's app plus the viewer): 3 sockets, and a total subscription cost of 10, where one raid
   subscription costs 1 (0 if the raiding streamer has signed in to PRISM). A socket that has no subscription 10 s after
   Twitch's welcome is closed; Twitch replays nothing missed while a socket is down; a client may send nothing on the
   socket but pongs. Twitch sends nothing for a raid it does not announce to the target channel. `POST` and `DELETE
   /helix/eventsub/subscriptions` answer any page (preflights checked 2026-12-03: `Access-Control-Allow-Origin: *`, and
   `POST` allows `Content-Type`). Not tested: the socket from the Gen 5 (ordinary Chrome 140).
9. **Twitch's own player cannot follow a raid.** A raided embed tries to load the target's twitch.tv page inside its
   frame, twitch.tv refuses (`X-Frame-Options`), and the frame is left dead (twitchdev/issues#246: reported 2020, marked
   fixed, reported again in 2021, 2023 and June 2025). Whether PRISM's video-only embed does this on the Gen 5 is untested.
   Either way PRISM has to make the hop itself, and survive a dead frame.

## Goals

1. A TV that has been handed a working Twitch token keeps its Twitch Live list current by itself: who is live among that
   account's follows, refreshed about every minute, whether or not any computer is still connected.
2. The computer's list stays the starting list (**Owner**: "init-list") and the fallback: a TV with no token, or whose
   token fails, behaves exactly as today.
3. The token never leaves the TV except to Twitch, and is never shown, stored or logged.
4. **Owner** (raids): a signed-in TV playing a live Twitch channel follows that channel's raid to whichever channel it
   raids, followed or not, the way twitch.tv moves its own viewers.
5. **Owner**: "TV should keep going": once the computer has gone, a stream that dies or goes offline on the TV opens the
   guide with "<streamer> is offline", so the next channel is one pick away. Every TV, signed in or not.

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
- Following raids on a TV that is not signed in (Twitch's event socket needs a user token, checked 8), or while the TV
  plays anything but a live Twitch channel.
- Asking before a raid hop, or adding a raided channel to Twitch Live.

## Anti-goals

- The token reaching anything but Twitch's two API hosts (`id.twitch.tv`, `api.twitch.tv`), or appearing in a message
  the TV sends, a log, the console, the debug line, the screen, an address or the raid socket.
- Anything in casting that makes the viewer sign in again, anywhere (**Owner**).
- A signed-out phone that joins taking the TV's sign-in or list away.
- A TV whose Twitch Live goes blank or breaks because Twitch is down or the token was refused.
- The TV fetching the list more than twice a minute (about once, plus at most one early fetch), beyond the hourly check
  and the raid subscription's two or three calls per channel that stays on.
- Any change in what a TV that never gets a token does beyond "When the picture stops", or in a phase 1 TV.
- A raid moving the TV off a channel the viewer picked after the raid began, or leaving the TV with a dead Twitch player.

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
  per connection (each `attach()`, a resumed session included), and again whenever the token changes (a new sign-in).
  The TV sends `caps` twice per connection (on connecting and 1.5 s later); the page sends the token only once for both.
- Every connection counts as newest (**Owner**: "Newest wins"): a laptop that wakes and resumes its session takes the TV's
  Twitch Live back to its own account, as casting from it again would. Re-sending on every connection is also what lets a
  reloaded tab, which comes back under a new sender id, still take its token back.
- When the viewer signs out (the token goes from a value to none, including PRISM's own logout after an expired session)
  and this connection was sent a token, the page sends `token: null`.
- **Sign-out stays as it is** (**Owner**: "leave sign-out"): it does not revoke the token at Twitch. So a sign-out made
  in another tab, or after the computer left the TV, does not reach the TV, which keeps refreshing until it closes. The
  help page says so.
- **Nothing in casting ever makes the viewer sign in again** (**Owner**: "do not cause user to need to re-login anywhere
  after a prism cast session"). The token works on the computer and the TV at once; the TV only checks it and uses it,
  never revokes, renews or replaces it; a 401 on the TV changes nothing on the computer (the TV tells the computer
  nothing about the sign-in); and the TV closing ends nothing at Twitch.
- A page that is signed out when it connects sends nothing, so it cannot take a signed-in TV's list away (phase 2's rule
  for empty lists).
- `lists` is sent exactly as today: it is the TV's starting list, and its fallback (rule 6 below).

### The TV's side

The TV holds at most one sign-in: the token, the sender that gave it, and what Twitch's check said (`user_id`,
`client_id`). It lives in memory in one module and goes when the page closes.

1. **A token arrives** from sender S: the TV checks it (`/oauth2/validate`, sending the `Authorization` header and no
   other: Twitch's CORS for that address allows only it). It is taken only if Twitch answers 200 and its scopes include
   `user:read:follows`. Taken, it **replaces any sign-in the TV had** (**Owner**: newest wins), even one from another
   account, and the TV fetches at once. Refused (401, scope missing): it is dropped, and the TV keeps what it had (an
   older sign-in, or the computer's list). **Owner**: "if login fails, keep it".
2. **Newest means newest sent**, as one rule: a check that succeeds is taken unless a token that arrived after it has
   already been taken; a refused token displaces nothing; a `null` from a sender also cancels that sender's check still
   in flight. So two tokens close together end with the later one if it is good, else the earlier one if it is good.
3. **Fetching:** `GET /helix/streams/followed` for the checked `user_id`, with `Authorization: Bearer <token>` and
   `Client-Id` from the check (so the TV build needs no Twitch settings of its own). Up to two pages (`MAX_LIST`, 200
   entries). Every 60 s while signed in (the rail's own pace), plus **one early fetch** when a Twitch channel answers
   `offline` and the last fetch is more than 30 s old; an early fetch restarts the 60 s cycle, so the list is fetched at
   most twice a minute. A result equal to the last one changes nothing (the guide is not rebuilt).
4. **The result becomes Twitch Live**, mapped as the computer maps its list (`toLists` in `useCastLists.ts`): login,
   name, game, and the stream's thumbnail at 320 x 180 as the picture, checked by the same rules (`isLogin`, `nameOf`,
   `safeLogo`). Ordered as the computer orders it: the channel that went live most recently first (`sortNewestLiveFirst`'s
   rule, on `started_at`), ties in Twitch's order.
5. **An empty answer counts.** Nobody live means an empty Twitch Live, and Up / Down fall back to the HLS / DASH list as
   phase 2 does for a list under two. (A list from a computer is still never replaced by an empty one.)
6. **While the TV's own fetch works, it is Twitch Live.** `lists.twitchLive` from a computer is still kept, with the time
   it came, but not shown. When the TV's fetches are failing, or its sign-in has been dropped, Twitch Live shows
   whichever of the two is newer: its own last good fetch or the computer's last list. (The computer never sends an
   unchanged list twice in one connection, so the TV must keep the one it got.) `lists.youtube` is taken as always.
7. **The hourly check** repeats step 1's check for the token in use. A 401 or 403 there or from a fetch, or the token's
   `expires_in` running out, **drops the sign-in** (an `expires_in` of 0 is not read as expired). After a drop the TV
   goes back to taking the computer's `lists` as today, starting from the newer list (rule 6).
8. **Other failures** (no network, Twitch 5xx, 429, any other 4xx): the TV keeps the list it had and tries again at the
   next tick. Nothing is shown on screen beyond the debug line.
9. **`token: null`** from the sender that gave the sign-in drops it (the list stays). From any other sender it is
   ignored. A sender that disconnects leaves the sign-in in place: that is the point. (A reloaded tab gives its token
   again on reconnecting, so it is that sender again.)

### What Up / Down use for Twitch

| The TV | Twitch Live is |
|---|---|
| Never got a token, or none was accepted | the computer's last list (today) |
| Signed in, last fetch worked | the TV's own fetch, including an empty one |
| Signed in, fetches failing | the newer of its last good fetch and the computer's last list |
| Sign-in dropped (401 / 403, sign-out, expired) | the newer of those two, then each new list a computer sends (today) |

### Following a raid

A raid is when a streamer, usually as their stream ends, sends their viewers to another live channel. Today the TV stays
on the raiding channel until its embed says `offline`. With a sign-in, it goes along (checked 8). Everything here is the
TV's; the computer sends nothing new.

1. **When.** Only while the TV is signed in and plays a live Twitch channel (not a recording, a YouTube video or a stream
   from the list). Anything else, and a TV that is not signed in, does what it does today.
2. **Listening.** Once a live channel has been on for 5 s (so flipping through channels costs no calls; raids come at
   the end of a stream, so the wait loses nothing), the TV subscribes to `channel.raid` with `from_broadcaster_user_id`
   set to that channel's id: `POST /helix/eventsub/subscriptions` with the sign-in's token and `Client-Id`, over its one
   EventSub socket. It opens the socket just before its first subscription (Twitch closes a socket with none after 10 s).
   The channel's id comes from the TV's own Twitch Live rows (`user_id`) when it is there, else from one
   `GET /helix/users?login=`.
3. **One at a time.** When the TV moves to another live channel and has subscribed for it, it deletes the subscription
   for the channel before (`DELETE /helix/eventsub/subscriptions?id=`), so it holds one (cost 1 of the account's 10).
   Leaving live Twitch, the TV closing, or the sign-in being dropped closes the socket, which ends its subscription.
4. **The hop.** A notification whose `from_broadcaster_user_id` is the channel playing now tunes the TV to
   `to_broadcaster_user_login` (checked with `isLogin`; a bad one is ignored) through the same path as Up / Down: the one
   Twitch player, `setChannel`. A notification for any other channel (the viewer moved on as the raid began) is ignored.
   The hop is automatic: twitch.tv moves its viewers without asking.
5. **Any channel.** The target need not be a follow, and is not added to Twitch Live. Up / Down from it start at an end of
   Twitch Live, as they do from any channel not in the list (`step` in `surf.ts`).
6. **Chains.** Once the raided channel has been on for 5 s, the TV listens to it in turn, so a raid from there hops again.
7. **A dead player.** If the hop's channel change gets no answer before the tuner would call it failed (Twitch's player
   may have killed its own frame trying to follow the raid, checked 9), the TV builds a new Twitch player for the target,
   once. A new player takes 6.5 to 11 s to play on the Gen 5, against 2 to 3 s for a change.
8. **The banner** shows on a hop as on any channel change, saying "Raid from <raider's name>" in place of its usual
   state word until the new channel plays.
9. **The socket's upkeep** follows Twitch's rules. No message (notification or keepalive) within the time the welcome
   names means the socket is lost. `session_reconnect` means connecting to the address it gives and closing the old
   socket after the new one's welcome (the subscription carries over). A lost socket is opened again, after a wait that
   grows to at most a minute, and the subscription made again. A raid in a gap is missed (Twitch replays nothing), and
   the stream then ends as today. The TV sends nothing on the socket; the browser answers Twitch's pings itself.
10. **When it cannot** (a subscription refused, for cost or anything else; no network): no hop for that channel, tried
    again when the TV next moves to a live channel. The debug line says so.
11. **The computer** sees the hop in `now` as any channel change, so the cast panel follows. Nothing new is sent.

### When the picture stops

**Owner**: "TV should keep going and if detects a dead/offline stream present the guide and show a '<streamer> is
offline' message". This part needs no sign-in and no computer: every TV does it.

Today a channel that stops leaves a message in the middle of an empty screen ("<name> is offline. Press Up or Down for
another channel.", `failureText` in `TvApp.tsx`), and the TV closes itself after 10 minutes with no key (`idle.ts`).

1. **When.** A picture that was on (playing, buffering or paused) stops for good: the tuner goes to `failed` or `ended`.
   For Twitch that is the embed's `offline` (the stream ended), or a picture that stopped moving until the tuner called
   it failed (a frame that died, checked 9). The same for a YouTube live video that ends, an HLS / DASH stream that
   fails, and a recording or video that reaches its end.
2. **Not when a tune never starts.** A channel picked with Up / Down that turns out to be offline before its picture
   ever played keeps today's message, so Up / Down keep flipping channels instead of suddenly moving through a guide (a
   list can be a minute behind, and flipping past a channel that just ended must stay one key).
3. **The guide opens** on the stopped channel's group (Twitch Live for a Twitch channel, YouTube for a YouTube video, the
   stream's own group for a list stream), standing on the channel after it, or on the group's first channel (for Twitch
   Live, the one that went live most recently) when the stopped one has left the list. If that group is empty, on the
   guide's first group, as the guide opens today.
4. **The message.** For a Twitch channel that answered `offline`, the panel beside the guide that names what is on
   (`now`, the compact banner) says "<streamer> is offline". Other stops say what they say today without the Up / Down
   hint: "<name> has finished", "<name> is not available right now", "<name> can't be played on a TV".
5. **It stays open** while nothing plays: the guide's 15 s close (`GUIDE_CLOSES_MS` in `remote.ts`) does not apply, so
   the screen never sits empty. Up / Down move through it, OK tunes (picking the stopped channel tries it again, as
   today), Back closes it and shows today's message. The TV's own idle close is unchanged: 10 minutes with nothing
   playing and no key, and it closes, so a TV nobody is watching still turns off.
6. **With a sign-in**, the early fetch on `offline` (rule 3 of "The TV's side") runs as the guide opens, so the ended
   channel leaves Twitch Live and the guide shows who is live now.
7. **A raid still wins.** If a raid from the stopped channel arrives while this guide is open (the event can come a
   moment after the embed says `offline`, or after the frame died trying to follow the raid), the TV makes the hop and
   the guide closes, unless the viewer has tuned something else since.
8. **The computer** sees the open guide in `now`'s `ui`, as for a guide opened with the remote.

### Keeping the token safe

1. Memory only, in the one module that uses it: never on `window`, in storage, cookies, an address or a query string.
2. Sent only to `https://id.twitch.tv/oauth2/validate` and `https://api.twitch.tv/helix/...`, in headers. The raid socket
   (`wss://eventsub.wss.twitch.tv`) never carries it: its address and messages hold only Twitch's session id, and the
   token goes only in the headers of the Helix calls that make and delete the subscription.
3. The TV page also runs other people's scripts in its own context: Google's receiver script (loaded first, part of the
   Cast platform), and Twitch's embed script and YouTube's IFrame API (loaded at the first tune). The module keeps its own
   reference to `fetch` taken when the page starts, before Twitch's and YouTube's scripts load, so a script that replaced
   `window.fetch` would never see the token. The remaining exposure, Twitch's and Google's own scripts, is accepted.
4. Never in `now`, `caps` or any other TV message, the debug line, a notice, `console` or the logger, including in error
   text (an error from a fetch is reduced to its status before it is kept). Google's receiver framework has its own
   logger: if, on the device, it logs incoming messages at its default level, the TV turns it off
   (`setLoggerLevel(NONE)`), since a test in jsdom cannot see that.
5. Cast's link between a computer and the TV is encrypted. Any device on the network can join the TV's session and send
   it messages, but cannot read what another sender sent. A device that sends its own token switches the TV's Twitch Live
   to its follows (newest wins), which `lists` already allows today.

### What the screen shows

- Beyond "When the picture stops", nothing new on the TV, except the banner's "Raid from <name>" on a hop and, once a
  token has arrived, the debug line
  (where it already shows) saying where Twitch Live came from and how old it is ("Twitch Live: TV, 40 s", "Twitch Live:
  sent") and whether raids are followed ("raids: on", "raids: off", "raids: failing"). Never the account. A TV that never
  gets a token shows exactly what it shows today.
- The cast help page (`src/cast-receiver/help/HelpPage.tsx`) gains one line: the TV uses the computer's Twitch sign-in,
  if it has one, to keep Twitch Live current and to follow raids, and forgets it when it closes; signing out of PRISM in
  another tab, or after the computer has left the TV, does not reach it.
- When a stream stops, the guide and its message ("When the picture stops").
- No setting to turn it off, and no new Matomo event.

## Deploy order

Either order is safe: a sender only sends the token to a TV whose `caps` say it takes it, and an old TV ignores a type it
does not know. The TV first is better, so the feature works the moment the site lands. The owner's rule while the Cast app
is unpublished applies: PR, merge, prod TV upload, no staging round.

Raids are TV-only and need the sign-in, so they are built second, as their own step: in the same TV upload if both are
ready, else the next one. "When the picture stops" needs neither the sign-in nor the computer: it is TV-only and can be
built and uploaded first, on its own.

## Testing

- **Messages:** `twitch-sign-in` parsing (token pattern, null, wrong types, missing fields); `caps.accepts` both ways (a
  phase 2 TV's `caps` without it still parses, and gets no token).
- **The computer:** sends only to a TV that accepts it; once per connection per token, even with `caps` arriving twice;
  again on a resumed session and on a new token; `null` only on a sign-out after a token was sent on this connection;
  nothing when signed out at connect; sign-out itself is unchanged (no call to Twitch).
- **The TV's sign-in**, with a fake `fetch` and a fake clock: a good token, then a fetch that becomes Twitch Live; a
  refused token or a missing scope keeps the older sign-in or list; the newest-wins rule (rule 2) with checks answering
  out of order, a refused later token, and a `null` cancelling a check in flight; `null` from the giving sender drops it,
  from another is ignored; a disconnect keeps it; a 401 or 403 on fetch or check drops it and keeps the list; network
  errors, 5xx, 429 and other 4xx keep the list; an empty answer empties Twitch Live; an unchanged answer changes
  nothing; the hourly check; the early fetch after `offline`, its 30 s floor and the restarted cycle (never more than two
  fetches a minute); the computer's list kept but not shown while fetches work, and the newer of the two shown while they
  fail and after a drop; `lists.youtube` taken; the second page; expiry, and `expires_in: 0`; the validate call sends no
  header but `Authorization`.
- **Raids**, with a fake socket, `fetch` and clock: nothing before a live channel has been on 5 s, and nothing for a
  recording, YouTube or a list stream, or without a sign-in; the socket opened only with a subscription to make, and the
  subscription made within the welcome's 10 s; the id taken from the rows, else looked up; the old subscription deleted
  after the new one is made; a notification from the playing channel tunes to its target, from another channel or with
  a bad login is ignored; a chain; the dead-player rebuild, once; keepalive timeout, `session_reconnect` and a lost
  socket each end with one live subscription; a refused subscription means no hop and no retry until the next channel;
  leaving live Twitch or losing the sign-in closes the socket; nothing is ever sent on the socket, and the token is in
  neither its address nor anything it carries.
- **When the picture stops** (`TvApp` and `remote.ts` tests): a playing Twitch channel answering `offline` opens the
  guide on Twitch Live, standing on the next channel (or the first when it has left the list), with "<streamer> is
  offline" beside it; a channel that fails before it ever plays keeps today's message and Up / Down still flip; a
  YouTube live end, an HLS failure, a dead Twitch picture and a finished recording each open the guide with their own
  words; that guide does not close after 15 s while nothing plays; Back closes it to today's message; OK on the stopped
  channel tries again; the idle close still comes at 10 minutes; a raid from the stopped channel hops and closes the
  guide, and one after the viewer tuned elsewhere is ignored.
- **Mapping and order:** rows with a bad login or name dropped, thumbnail size and host check, newest live first, ties,
  the 200 cap.
- **No leaks:** a run through every path with a known token, asserting it appears in no `sendNow` payload, no debug line,
  no `console` call (spied) and no text on the page.
- Phase 1 and phase 2 tests keep passing.
- **On the Gen 5, by the owner:** cast from a signed-in computer and close it; a followed channel going live appears in
  Twitch Live within about a minute and one that ends leaves it; Up / Down through the new list; a cast from a signed-out
  page behaves as today; signing out on the computer while connected keeps the last list and stops the refresh (the debug
  line says so); with chrome://inspect, Google's receiver logger prints no incoming message. Raids need a real one: put
  on a channel that is about to end (many streamers raid as they end), close the computer, and the TV should move to the
  raided channel within a few seconds; the debug line says whether the player had to be rebuilt, which answers whether
  PRISM's embed dies on a raid (checked 9). A channel that ends without a raid (or any ending, on a TV not signed in)
  should open the guide with "<streamer> is offline", and the computer may be closed throughout; afterwards the
  computer's PRISM tab is still signed in.

## Left to the builder

File names and module split (the sign-in and fetch on the TV side, the raid socket apart from both). The pure mapping and
ordering shared with `useCastLists`, and the 60 s pace, move into `src/lib/cast/`: importing `useCastLists.ts` or
`followsStore.ts` from the TV build would pull the site's Twitch client into the TV's bundle. How `main.tsx` hands the
sender's id to the TV app with the message, and the fake sender id the dev stand-in (`devStandIn.ts`) then needs.
Timers; how a check that gets no answer at all is retried; how the tuner offers "build a new Twitch player for this
channel" for the raid rebuild; the socket's wait between tries; the exact debug line, banner and help page wording; test
structure. On building it, the phase 2 spec's anti-goal ("names and ids only") and the casting entry in `CLAUDE.md` get a
note that this design reverses it.

## Calls made by the writer, for the owner to check

1. The message is `twitch-sign-in` with `token: string | null`; the TV says it takes it in `caps.accepts`, and `caps.tv`
   stays 2.
2. A token is 20 to 64 letters and digits.
3. The TV checks a token when it arrives and every hour, and takes it only with `user:read:follows`.
4. Fetch every 60 s, plus one early fetch when a Twitch channel answers `offline` (not within 30 s of the last fetch, and
   restarting the cycle): at most twice a minute; up to 200 entries.
5. While the TV's fetch works, its list is Twitch Live and an empty answer empties it; while fetches fail or after a
   drop, the newer of its own last list and the computer's last list.
6. A refused, expired, 401 or 403 token drops the sign-in and keeps the last list; other failures keep the list and
   retry.
7. Only the sender that gave the token can take it back (`null`); a disconnect keeps it. The computer gives its token on
   every connection, so a reloaded tab can still take it back, and a laptop resuming its session takes the TV back to
   its account (newest wins).
8. The token lives in memory only, behind a `fetch` reference taken at start, and appears in no message, log, screen or
   socket; Google's receiver logger is turned off if it logs messages.
9. Nothing new on the TV screen beyond the debug line (once a token arrived) and the banner's "Raid from <name>"; a line
   on the cast help page; no account shown anywhere; no setting to turn it off; no new counting.
10. The TV deploys first (either order is safe); raids are built second; "When the picture stops" can go first of all.
11. Twitch Live keeps the computer's order: newest live first.
12. Raid hops are automatic, with no prompt, and only on a signed-in TV playing a live Twitch channel.
13. The TV listens to a channel once it has been on 5 s, with one subscription at a time; the socket is open only while
    it has one.
14. Only a raid from the channel playing now moves the TV; the raided channel is not added to Twitch Live.
15. If a hop's channel change gets no answer, one new Twitch player for the target.
16. A raid missed while the socket was down is missed: the stream then ends, and the guide opens.
17. The guide opens only when a picture that was on stops (failed or ended, every kind, a finished recording too); a
    channel that fails before it ever plays keeps today's message, so Up / Down keep flipping.
18. That guide opens on the stopped channel's group, on the channel after it; it stays open while nothing plays; Back
    gives today's message; the TV still closes itself after 10 minutes with nothing playing and no key.
19. A raid that arrives after the stop still makes the hop and closes the guide.
20. A sign-out from the tab that gave the token still drops the TV's sign-in (`null`): the picture plays on, only the
    list's refresh and raids stop. Sign-out elsewhere does not reach the TV.

## Ideas for later (not in this design)

- Opening the guide could fetch early when the list is more than 30 s old, as the HLS / DASH list's `refreshIfOld` does.
- A raid could put the raided channel into the guide for the rest of the visit.
- The same request already carries each stream's title and viewer count: the guide could show them.
- A signed-in TV could list a channel's past broadcasts or schedule.
- Approach 2 (the TV's own code), after a lab run on whether the Gen 5 keeps storage between launches.
- Twitch's UserVoice request to let approved apps earn channel points:
  <https://twitch.uservoice.com/forums/310213-developers/suggestions/51815463-let-approved-multi-view-apps-earn-channel-points-a>
