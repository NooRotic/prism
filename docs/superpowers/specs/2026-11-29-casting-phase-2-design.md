# Casting PRISM, phase 2: Twitch and YouTube on the TV, and the cast view

Status: approved by the owner 2026-11-29, after the builder check. Built in three pieces, each with its own plan. Builds on `2026-11-25-casting-phase-1-design.md` and
`2026-11-25-casting-tv-look-design.md`; what the TV can do was measured with the cast lab (`tools/cast-lab/FINDINGS.md`,
PR #141).

**Whose words are whose:** lines marked **Owner** are the owner's decisions. Everything else is the writer's proposal;
"Calls made by the writer" at the end lists them for the owner to check.

The mockups the owner chose from are kept beside this document, in `2026-11-29-casting-phase-2/`: `cast-view-layout.html`
(layout C) and `tv-picture-box.html` (squeeze-back, option A). Open them in a browser.

## Intent

**Owner:** "lets take findings and implement". Twitch and YouTube play on PRISM's TV page and work with the remote the way
the HLS / DASH channels do.

**Owner:** with a Twitch channel on the TV, Up / Down go through the viewer's **live follows**, sent to the TV by the
computer (option 1 of three: follows from the sender, a list kept by the history server, no Twitch surfing).

**Owner:** "since we're casting the sender UI can change to a /cast-view and have columns of streams to choose from
including YT/Twitch VODs and hls-dash, etc, while casting is happening we can present a true cast-UI and not just
cast-and-forget-host".

**Owner** (picked layout C of three mockups): the cast view has a panel that mirrors the TV and works as a remote, beside
the columns: "when a remote is not available, this is great ... if user wants to use physical or virtual buttons is open
to them".

**Owner:** "resize embed player to show any UI and keep video playing" (Twitch pauses when anything covers it), and
picked **squeeze-back** (option A of three) for how the picture makes room.

**Owner:** one tuner with more players (approach 1 of two), so one guide and one remote cover every kind of channel.

**Owner:** "Twitch's own Casting app does not really support chat. We can within the current channel tuning, have a
chat-view+input. keeping the cast view uncovered". **Owner** confirmed the reading: the cast view shows the chat of
whatever the TV is on, with its input, in its own column, never over the remote panel or the columns, and never on the TV.

Success: from the couch, Up / Down flip through the Twitch channels you follow that are live, the guide opens beside the
playing picture without pausing it, and from the laptop or phone the cast view puts any live follow, YouTube video, VOD
or stream on the TV in one click.

## Goals

1. The TV plays Twitch live channels, Twitch VODs and YouTube videos (live or not) besides HLS / DASH, through one tuner,
   one guide and one remote.
2. Whenever PRISM shows anything on the TV while a picture plays, the picture shrinks to make room (squeeze-back); nothing
   is ever drawn over a playing Twitch or YouTube picture.
3. With a Twitch channel on, Up / Down go through the live follows the computer sent.
4. A cast view, `/cast-view`: a panel that mirrors the TV and works as a remote, and columns of things to put on the TV.
   The TV's own remote and the panel's buttons do the same things.
5. Twitch and YouTube pages can put their channel or video on the TV ("coming soon" goes away).
6. The cast view shows the chat of the channel on the TV, with its input, beside everything else and following the TV's
   flips.

## Non-goals (phase 2)

Kick. Chat or YouTube comments on the TV (chat is in the cast view instead, goal 6). Signing in on the TV, or the TV calling Twitch's or YouTube's data APIs.
Search on the TV. Clips. Media status on phones and
Google Home for Twitch and YouTube (they are not Cast media; PRISM's own sender shows them). Publishing the Cast app. The TV
page in a TV's own browser. A list of Twitch channels kept by the history server (option 2, not picked).

## Anti-goals

Phase 1's anti-goals stand (a black or frozen screen with no explanation; needing the computer after casting started; Back
leaving by accident or never; an address on screen or in a log; breaking pages for people with no Cast). Also:

- PRISM's own banner, guide or card pausing a Twitch picture.
- The remote feeling sticky. Changing channel within Twitch uses one player (keys wait under 25 ms). A switch into Twitch
  from another kind starts a new player, and keys may wait up to 0.9 s once while it starts: accepted.
- A muted TV because a player "tried muted first" (the site's Twitch player does this after 3 s; the TV never does).
- A token or a viewer account reaching the TV. The TV gets names and ids only. **Reversed 2026-12-03** by the owner's pick in
  `2026-12-03-tv-twitch-sign-in-design.md`: a TV whose caps accept it gets the computer's Twitch token, for Twitch Live and raids.
- The cast view becoming a second site that behaves differently from the pages it lists.

## What the lab measured (Gen 5, 2026-11-28 / 29)

Full numbers in `tools/cast-lab/FINDINGS.md`. In short:

- Cast puts an invisible full-screen `touch-controls` layer (z-index 1000000) over the page. Twitch will not play while
  anything covers its frame (it checks with IntersectionObserver v2); YouTube plays covered.
- A player stacked above that layer (z-index 2147483647) plays at 1080p60 with crisp sound, ran 4 h 28 min unattended,
  and every key still reaches the page.
- A new Twitch player takes 6.5 to 11.2 s to start and makes keys wait up to 0.9 s. One player changing channel with
  `setChannel()` takes 1.8 to 3.4 s, keys 6 to 21 ms. An offline channel says `offline`.
- Anything over a playing Twitch picture pauses it within a second; `play()` resumes it after.
- IntersectionObserver v2 also counts a picture as hidden when it or an ancestor is scaled down, faded (opacity under 1)
  or filtered.

Not measured: Twitch inside PRISM's real TV page (see piece 1, step 1); resizing the picture while it plays; YouTube
over many hours; the Chromecast Ultra.

## Approaches

- **1. One tuner, more players (Owner's pick).** A channel can be HLS, DASH, a Twitch live channel, a Twitch VOD or a
  YouTube video. The tuner hands each to the player for its kind: Cast's own (as today), one long-lived Twitch player, or
  the YouTube player. One guide, one remote, one set of states; another kind of channel is one guide away.
- **2. An embed mode beside the tuner.** Phase 1 untouched; a separate embed screen with its own state, surfing and
  guide. Faster to a first version, but two guides and two remote rules to keep in step. Not picked.
- **Ruled out:** dropping Cast's player and playing everything in the page. Phase 1 found that two players in one receiver
  page disturb each other, and Cast's player (with Shaka) already plays the streams well.

**Owner** also picked, for the sender: option 1 for the Twitch list, layout C for the cast view.

## Channels

A channel becomes one of:

```ts
type CastChannel =
  | { kind: 'hls' | 'dash'; id: string | null; name: string; url: string; live: boolean; logo?: string } // as today
  | { kind: 'twitch';     login: string;   name: string; logo?: string }
  | { kind: 'twitch-vod'; videoId: string; name: string; login?: string; at?: number }   // at: seconds in
  | { kind: 'youtube';    videoId: string; name: string; live?: boolean; at?: number }
```

Checked by pattern on both sides: Twitch login `^[a-z0-9_]{3,25}$`, VOD id `^[0-9]{6,12}$`, YouTube id
`^[A-Za-z0-9_-]{11}$`, names at most 100 characters, logos https only and only from Twitch's and YouTube's image hosts
(`static-cdn.jtvnw.net`, `i.ytimg.com`, `yt3.ggpht.com`). An HLS / DASH address follows phase 1's rules (http(s) only,
never shown).

## The TV

### Players

The engine boundary from phase 1 (`CastEngine`: `load`, `stop`, `sample`, `report`, `onError`) is kept; the tuner holds
three engines and **only one is live at a time**. Moving between kinds stops the old engine first.

- **Cast's player** for HLS / DASH, unchanged. Stopping it to hand over to an embed must not be read as "stopped" (today
  the tuner shows the start screen when Cast reports STOPPED); the tuner knows it stopped it on purpose.
- **Twitch**: the Embed SDK (`https://embed.twitch.tv/embed/v1.js`), **one player for as long as Twitch kinds are on**:
  a live channel with `setChannel(login)`, a VOD with `setVideo(videoId, at)`. `parent` is the TV page's host,
  `layout: 'video'`, `autoplay: true`, `muted: false`. It is destroyed when an HLS / DASH or YouTube channel is tuned.
  Never the site's `TwitchEmbedPlayer` (it rebuilds the player per channel and mutes after 3 s).
- **YouTube**: the IFrame API (`https://www.youtube.com/iframe_api`), `controls: 0`, `origin` set to the TV page's
  origin, `loadVideoById(id, at)`. Errors 101 / 150 (embedding refused) and 100 (not found) are a failure with a reason.
  One player for as long as YouTube videos are on, destroyed when another kind is tuned.
- **Movement is still the test for "playing"** (phase 1): `sample()` reads the embed's current time. The 20 s rule for
  "not available" stays; an embed start of up to 11 s fits in it.
- **Late events.** Each tune keeps its number (phase 1); an embed event counts only for the tune that caused it. For
  Twitch: after `setChannel`, a start counts only after this tune's own `online` (the lab once credited the previous
  channel's late start to the next one).
- **Offline, refused, blocked** are failures with a reason the TV shows and sends: `offline` ("<name> is offline"),
  `not-embeddable` ("<name> can't be played on a TV"), `blocked` (Twitch reports `online` with known codecs and 0 frames
  for 8 s: a covered player; it should never happen, and shows the debug line).
- **Ads and mature channels.** The TV is never signed in, so Twitch may show ads, and a mature-content gate the TV cannot
  click. An ad never counts as a failure (the 20 s and 8 s rules must not fire during one); how an ad shows up, and
  whether the gate can be passed, is part of piece 1, step 1. A gate that cannot be passed is `not-embeddable`.
- **The remote's play / pause key.** Phase 1 leaves media keys to Cast, which has no media while an embed plays. If step 1
  shows the key reaching the page, the TV sends it to the playing embed; otherwise play / pause for Twitch and YouTube is
  the cast view's button.
- Embeds never take the keyboard focus: the frame gets `tabindex="-1"`, no fullscreen permission, and PRISM's layer keeps
  `pointer-events: none`. Keys keep arriving through Cast's layer, as the lab showed.

### Where the picture goes (stacking)

PRISM's interface layer `.tv` is already full screen at z-index 2147483647, above `touch-controls`. The Twitch and YouTube
frames go **inside `.tv`, as its first child**, so no PRISM element is above them unless it overlaps them on screen, and
rule 2 below keeps them apart. `touch-controls` stays faded (`opacity: 0`, phase 1); it sits below the picture, so its
opacity does not affect the picture. Piece 1 starts by checking this on the Gen 5 before anything else is built.

### Squeeze-back (Owner)

The picture box has three sizes, for every kind of channel (one look; see the writer's calls):

| State | Picture | PRISM's interface |
|---|---|---|
| Nothing shown | full screen | nothing |
| Banner (after a tune, "Tuning…", "Paused", "Press Back again") | about 82 % wide, centred, lifted to the top | the banner in the band below |
| Guide, or the share card | about 60 % wide, at the top right | guide or card in the left column, channel info along the bottom |

```
┌──────────────────────────────────────────┐   ┌──────────────────────────────────────────┐
│ ┌ Guide 19:38 ──┐ ┌──────────────────────┐│   │     ┌──────────────────────────────┐     │
│ │ ★ Favorites   │ │                      ││   │     │                              │     │
│ │▸Twitch Live 3 │ │    picture (60 %)    ││   │     │      picture (82 %)          │     │
│ │ All streams   │ │                      ││   │     │                              │     │
│ │ News          │ └──────────────────────┘│   │     └──────────────────────────────┘     │
│ │ Music         │ ┌ On now ──────────────┐│   │     ┌ 2 · audrareins · playing ────┐     │
│ └───────────────┘ └──────────────────────┘│   │     └──────────────────────────────┘     │
└──────────────────────────────────────────┘   └──────────────────────────────────────────┘
           guide open                                    banner after a tune
```

1. The picture is resized by its real box (left, top, width, height), **never** by `transform: scale`, `opacity` or
   `filter` on it or anything around it (they count as hidden for Twitch).
2. No PRISM element overlaps the picture box while a picture plays, the rainbow ring's turning layer included (it is
   clipped to its panel). The clock, notices and the debug line move into the interface area.
3. Piece 1 snaps between sizes. A short animation is added only if the lab measures it as smooth on the Gen 5 with Twitch
   playing (piece 3). The lab also logs the picture's resolution at each size: if Twitch drops quality and rebuffers on
   every guide open, the sizes are revisited.
4. With nothing playing (start screen, failure, finished, offline) there is no picture to protect; the messages stay as in
   phase 1.
5. YouTube does not pause when covered, but gets the same layout: one look, one set of rules.
6. **If a playing Twitch picture does not survive being resized** (step 1 checks it), the fallback is the measured one:
   PRISM's interface is drawn over the picture, Twitch pauses, and the TV calls `play()` as soon as the interface goes
   (about 1 s and a short stutter each time).

### Surfing and the guide

- **Surf list by kind** (Owner's option 1, for Twitch): a Twitch live channel or VOD goes through **Twitch Live** (the
  follows the computer sent); a YouTube video through the **YouTube** list the computer sent; HLS / DASH by phase 1's rule
  (favorites, the page's group, everything). **Up / Down never cross into another kind** (**Owner**: "Stay in the kind"):
  the guide (Left / Right between groups) and the cast view do that. A list with fewer than two entries is nothing to move through (phase 1), so Up /
  Down fall back to the HLS / DASH surf list. A channel that is not in its list: the first Down goes to the first entry,
  the first Up to the last (phase 1).
- **Guide groups:** Favorites, Twitch Live, YouTube, All, then the stream list's groups. Empty groups are skipped (phase 1),
  so a TV that got no lists looks as it does today.
- **Twitch Live** lists only channels that were live when the computer sent the list. A channel that has gone offline
  since then answers `offline` within a second and shows "<name> is offline. Press Up or Down for another channel." No
  automatic skipping (phase 1's rule for dead streams).
- Rows show the logo (Twitch from the list; YouTube the video's thumbnail), the name and, for Twitch, the game.
- The rest of the remote is phase 1's, including held keys, double Back and the share card on Left / Right.

### The player bar (Owner)

**Owner** (2026-11-29, after the lab showed the remote's play / pause key never reaches the page, so a VOD could not be
paused or moved from the couch): "Player bar on OK".

- On a **Twitch VOD** or a **YouTube video that is not live**, OK with nothing open shows the player bar instead of the
  guide: the picture takes the banner size (squeeze-back) and the bar below it shows the name, position / length, a
  progress line and Paused or Playing. Live channels keep phase 1's OK (the guide).
- In the bar: **OK** pauses or plays; **Left / Right** seek back 10 s / forward 30 s (held, one step every 250 ms);
  **Down** closes the bar and opens the guide; **Up** and **Back** close it. It closes by itself after 6 s with no key.
- It works through the same `control` message the cast view sends (`play`, `pause`, `seek`).

**Owner** (2026-11-29): "update sender view when ok pressed, if vod has metadata like youtube markers can we use?"

- **The sender mirrors the bar.** `now` also says what is open on the TV (`ui`: `'guide' | 'bar' | 'card' | null`); while
  the bar is open the TV sends `now` every second with the position, and while a VOD or video plays, every 10 s. The
  sender's panel shows the same position, progress line and chapter, and says when the bar is open on the TV.
- **Chapters (YouTube).** A YouTube video's chapters are the timestamps in its description, read as YouTube reads them (a
  list that starts at 0:00, at least three, in order, each at least 10 s long). The sender sends them with `watch` as
  `markers: Array<{ at, title }>` (at most 100, titles at most 100 characters); the bar shows a tick for each and the
  current chapter's name. Left / Right stay 10 s / 30 s; jumping to a chapter is the cast view's (a chapter list, piece 2).
- **Twitch VODs have none to use.** Twitch's public API gives no chapters for other people's VODs (its own chapter list
  comes from its private API, which PRISM does not use). The muted parts of a VOD (`muted_segments` in Helix `/videos`)
  could be marked on the progress line later (piece 3, with the VOD column).

### Idle

Cast closes an app after a while with no Cast media playing, and Twitch and YouTube are not Cast media, so the TV sets
`disableIdleTimeout` when it starts (it cannot be switched later) and closes itself instead: **after 10 minutes with
nothing playing and no key pressed** (start screen, failure, offline, finished), whether or not a computer is connected.
A playing picture never times out. Paused counts too, more slowly: after 10 minutes paused with no key the interface goes
(only the still picture stays), and after 30 minutes the TV closes. This replaces phase 1's "Cast closes the idle app
after its own time".

## The cast view (`/cast-view`)

### Getting there

- **A Cast button in the header**, beside the Accounts pill (in the Accounts row below 640 px, like the gear), shown only
  when Cast reports a device. It connects without choosing anything (the TV keeps what it has, or waits for a choice).
- **Google's sender script loads:** on the HLS page and in a tab that was casting (phase 1), on `/cast-view`, and on every
  page in a browser that has cast before (a `localStorage` mark set when a cast starts). A visitor who has never cast
  never loads it outside the HLS page. This widens phase 1's rule only for people who cast.
- **Starting a cast with PRISM's own buttons opens `/cast-view`.** The header button only connects (the TV keeps what it
  has, or waits). A page's own button sends that page's channel first: the HLS page's Cast button its stream (phase 1,
  join rule included); "Put this on the TV" on a Twitch or YouTube page its channel or video, always (pressing it is an
  explicit choice). The cast view keeps the page you came from for a "Back to <page>" link. A reload that rejoins, or a
  cast started from Chrome's own menu, does not move you; the header then shows a "Casting · Open cast view" pill.
- `/cast-view` opened with no cast: "Not casting", the Cast button, and the columns, which work as links to the pages.

### Layout (Owner: C)

```
┌────────────────────┬────────────────────────────────────────────────────────┬────────────────────┐
│ ON THE TV · Living │ Twitch Live │ Twitch VODs │ YouTube    │ YT Live │ Str… │ Chat · audrareins  │
│ [picture]          │ your follows│ of a channel│ Catch up   │ subs    │ ★    │ ⧉ pop out   ✕ hide │
│ audrareins         │ ▣ audrareins│ ▣ last night│ ▣ upload   │ ▣ ● live│ ▣ ★  │ viewer1: hi        │
│ ● playing 1080p60  │ ▣ denims    │ ▣ duos      │ ▣ later    │         │ ▣    │ viewer2: lol       │
│ ▲▼: Twitch Live (3)│ ▣ vio       │             │            │         │      │ …                  │
│      ▲             │             │             │            │         │      │                    │
│   ◀  OK  ▶         │       (the columns scroll sideways when the chat is open)   │                    │
│      ▼             │             │             │            │         │      │                    │
│ Back Guide ⏯ 🔇 🔉🔊│             │             │            │         │      │                    │
│ ━━━━○━━━━ (VOD)    │             │             │            │         │      │ [ Send a message ] │
│ Stop casting       │             │             │            │         │      │                    │
└────────────────────┴────────────────────────────────────────────────────────┴────────────────────┘
```

- **The panel** shows what the TV says (`now`): the kind, the name, the state in words (phase 1's `WORDS`), the picture's
  quality when the TV reports it, the reason of a failure, and what Up / Down go through. Its buttons send the same keys
  as the TV's remote (▲ ▼ ◀ ▶ OK, Back, Guide), control play / pause and seeking (`control`), and set mute and volume
  through Cast's own receiver volume (the volume the remote's keys change, for every kind). With the panel focused, the computer's arrow keys, Enter and Backspace drive the
  TV too. Each click is one press (the TV's held-key rules apply to the real remote only). For a VOD or YouTube video a
  progress bar seeks (piece 3).
- **The columns.** A click puts the card on the TV; the card the TV is on has a green outline (it follows `now`, as the
  HLS page follows the TV). Cards show what each source already has: picture, name, one line of detail.

| Column | Source (exists today unless marked) | Needs | Piece |
|---|---|---|---|
| Twitch Live | `useFollowedChannels` (the rail's shared store, refreshed every 60 s), live ones, newest live first | Twitch sign-in; signed out: a sign-in button | 2 |
| YouTube (Catch up) | the saved queue `prism_catchup_queue` (no cost); a Refresh button runs Catch up's own loading and saves the queue | imported subscriptions | 2 |
| Streams | `useStreamSnapshot` + `useFavoriteIds`, starred first (a new pure helper shared with the TV's surf order) | nothing | 2 |
| Twitch VODs | **new**: `getVideos(userId, type: 'archive')` for **one channel** (the one on the TV, or one picked in Twitch Live), cached 15 min | Twitch sign-in | 3 |
| YouTube Live | `useYoutubeLive` (the rail's; checks stay at 1 an hour, 5 a day) | imported subscriptions | 3 |

- **Below 48rem (Tailwind's md)** the panel sits on top, folded to one line with the pad behind a button, and the columns
  become tabs (real ARIA tabs; the app has none yet).
- The page sits inside the app layout (it needs the sign-in, the header and the cast session), as a lazy chunk like
  `admin/*`, with the rail's gutter, and without the header's paste box.

### Chat (Owner: goal 6)

- **It follows the TV.** The chat is the one for what `now` says the TV is on: a Twitch live channel gets Twitch's chat
  embed for that login (the same chat PRISM's Twitch page uses; typing works when the browser is signed in to Twitch); a
  live YouTube video gets YouTube's live chat embed (as `YoutubeChatEmbed`; posting from PRISM works, PR #125). A VOD, a
  YouTube video that is not live, or an HLS / DASH stream: "No chat for this channel."
- **A flip with the remote switches the chat** once the TV reports the new channel; held flips switch only where they
  stop (the TV only tunes there), so the chat does not reload for every name passed.
- **Its own column at the right edge**, the full height of the page: it never covers the remote panel or the columns; with
  the chat open the columns area narrows and scrolls sideways. A button hides it (remembered in this browser), and one
  opens PRISM's existing chat pop-out window for the channel instead.
- **On a phone** the chat is one of the tabs.
- **Never on the TV.** Nothing about chat is sent to the TV.

### Keeping the TV supplied

While connected, the cast view (and any page, once casting) sends `lists` to the TV: the live follows and the YouTube
queue, each capped at 200 entries, on connect and whenever one changes. The TV keeps the last lists in memory; a TV that
relaunches waits for the next send. Nothing the TV shows needs the computer after that. A missing or empty list never
replaces one the TV has (a signed-out phone joining must not wipe the owner's follows). A YouTube video the TV plays for
30 s is recorded as watched on the computer, as the YouTube page does (it feeds Catch up).

### Stopping and ending

- **Stop casting** in the cast view: you go to the page of what the TV was showing (`/twitch/<login>`, the channel page for
  a VOD, `/youtube/<id>`, `/hls-dash/<id>`), and it plays there (an explicit stop means "here now", as on the HLS page). A
  recording has no address of its own, so a VOD opens its channel's page without resuming the recording.
- **The cast ending any other way** (Back on the TV, the idle close, the network): the cast view says "Casting ended" with
  a "Play here" button. Nothing makes sound by itself (phase 1).

### Twitch and YouTube pages while casting

"Coming soon" is replaced by one line above the player, never over it: "Your TV is playing <name>." with **Put this on
the TV** and **Cast view**. The page otherwise works as today. **Put this on the TV** sends the page's channel or video
(on an offline channel page that is playing a recording, that recording at its current position) and opens the cast
view, so the page's own player goes (one stream, not two). These pages never get a casting panel of their own and never
follow the TV: that is the cast view's job.

## Messages

Media for HLS / DASH still goes through Cast's own load (so phones and Google Home show it). Everything else is on the
namespace `urn:x-cast:tv.nooroticx.prism`, JSON, `v: 1`, parsed strictly on both sides, unknown types ignored (phase 1).

Sender to TV:

| Type | Payload |
|---|---|
| `context` (phase 1) | `{ favorites: string[] }` |
| `watch` | `{ channel: CastChannel }` (twitch, twitch-vod or youtube; the surf list follows from the kind) |
| `lists` | `{ twitchLive?: Array<{ login, name, game?, logo? }>, youtube?: Array<{ videoId, name, live?, logo? }> }` |
| `key` | `{ key: 'up' \| 'down' \| 'left' \| 'right' \| 'ok' \| 'back' \| 'guide' }` |
| `control` | `{ action: 'play' \| 'pause' \| 'seek', value?: number }` (seek in seconds). Volume and mute use Cast's own receiver volume, not a message. |

TV to sender:

| Type | Payload |
|---|---|
| `caps` | `{ tv: 2, kinds: ['hls','dash','twitch','twitch-vod','youtube'] }`, once per connect, before `now` |
| `now` (extended) | `{ kind, id, login?, name, state, reason?, surf?: { list, name, count }, quality?, at?, duration? }` (`login` for a VOD; `quality` such as `1080p60`) |

- `now.state` keeps phase 1's seven words; `reason` is `'offline' | 'not-embeddable' | 'blocked'`, and an unknown reason
  is read as none (a later reason needs no new version). An older sender ignores the new fields.
- **A sender that gets no `caps` is talking to a phase 1 TV:** the Twitch and YouTube cards are disabled with "Update the
  TV app".
- **Deploy order:** the site first, the TV after, so an old HLS page never reads a Twitch login as a stream id for long.
- Cast's limit is 64 KB a message; 200 list entries are about 20 KB.
- The TV runs nothing it is sent and loads only the Twitch and YouTube scripts from their own addresses, and logos from
  the hosts above.

## Counting (Matomo)

`/cast-view` joins the page allow-list as "Cast view" (today it would count as "Not found"). One new event category,
**Cast**: `picked` with the kind as its name (`twitch`, `youtube`, `twitch-vod`, `hls`, `dash`), never an id, login or
address. Remote presses are not counted. `CountedNote` says so.

## Pieces

Each piece gets its own plan and PR.

1. **The TV.** It starts after PR #141 (the lab) is merged.
   - **Step 1, before anything else**, in the cast lab on the Gen 5, with a test page built like PRISM's (the full-screen
     `.tv` layer, `touch-controls` faded): a Twitch player plays and keys arrive; a playing Twitch picture survives being
     resized to the squeeze-back sizes (frames, quality and key waits logged); what an ad and a mature channel do; whether
     the remote's play / pause key reaches the page. If the stacking fails, stop and redesign it; if resizing fails, use
     squeeze-back rule 6.
   - Then: channels and messages (`watch`, `lists`, `key`, `control`, `caps`, `now`), the Twitch and YouTube engines, the
     tuner across kinds, surfing and guide groups, squeeze-back, the idle close, failure reasons. On the sender: the
     message support, "Put this on the TV" on the Twitch and YouTube pages, and sending lists while casting.
   - **It is tried on a staging copy of the TV page** (`PRISM/casting/staging/`, uploaded by the TV deploy tool with a
     `--staging` switch) through a Cast app whose receiver is that copy; `/tv/` is replaced only after the device
     checklist passes, so the working HLS casting is never broken on the way.
   - Until piece 2, the lab's sender (given that app's id and PRISM's namespace) stands in for the cast view's `key`,
     `control` and `lists`.
2. **The cast view.** The header Cast button and the script-loading rule, `/cast-view` with the panel and the Twitch
   Live, YouTube (Catch up) and Streams columns, the chat column following the TV, the phone tabs, arriving and leaving,
   counting.
3. **The rest.** Twitch VODs and YouTube Live columns, seeking, a squeeze-back animation if the lab finds one smooth, and
   whatever the device checklist turns up.

## Testing

- Unit: channel and message parsing (every type, every pattern, caps), surf list by kind, guide groups with and without
  lists, the picture box per state, engine hand-over, the tuner with fake Twitch and YouTube engines (late events after a
  channel change, offline, refused, blocked), the idle close, `key` messages through the remote reducer, starred-first
  order.
- The cast view with React Testing Library and the existing `CastContext` harness; `fakeCast.ts` gains volume, mute and
  the namespace messages. The chat column switches with `now` (Twitch, live YouTube, none) and not during held flips.
- Existing phase 1 tests keep passing.
- The cast lab gains a test for resizing a playing Twitch picture (sizes snapped and animated, the picture's frames and
  the keys' waits measured), and is the device check for piece 1, step 1.
- On the Gen 5, by the owner, from a written checklist: Twitch from the cast view, flip through follows, the guide beside a
  playing Twitch picture, an offline follow, a VOD, a YouTube video and one that refuses embedding, Up from Twitch to a
  starred stream, volume and mute from the panel, the remote panel's keys, the chat following a flip and a message sent
  from it, close the laptop and keep flipping, the idle close, Stop casting back to the page. The Gen 5 is the target; one
  run on the Chromecast Ultra is recorded, not required (as in phase 1), so `caps` stays one fixed list.

## Left to the builder

File names and component split; how the tuner holds its engines; exact sizes within the proportions above; the guide
row's look for the new kinds; the phone tabs' component; wording of small labels; caching details; test structure;
whether the HLS page's "follow the TV" and "return on Stop" logic moves into a hook shared with the cast view.

## Calls made by the writer, for the owner to check

1. Squeeze-back applies to HLS / DASH too, for one look (the owner's rule was for embeds). If Cast's player misbehaves
   when resized on the device, HLS / DASH keep phase 1's overlays.
2. The TV turns off Cast's idle close and closes itself after 10 minutes with nothing playing and no key; paused, the
   interface goes after 10 minutes and the TV closes after 30 (phase 1 kept Cast's own close; embeds are not Cast media,
   so it cannot stay).
3. Google's sender script loads on every page only in a browser that has cast before (phase 1 loaded it on the HLS page
   only).
4. PRISM's own buttons open the cast view: the header button only connects; a page's button sends its channel first.
   A rejoin or Chrome's own menu does not move you.
5. Stop casting in the cast view goes to the TV's channel's page and plays it there; a VOD opens its channel's page
   without resuming.
6. **Owner changed this** ("Player bar on OK"): a VOD or a YouTube video that is not live is paused and moved from the TV's
   remote through the player bar (see "The player bar"); the writer's parts are the 10 s / 30 s steps, 250 ms while held,
   and the 6 s close. Left / Right with nothing open still open the share card.
7. The Twitch VODs column shows one channel's VODs at a time (the one on the TV, or one picked), not every follow's
   (that would be one Twitch request per follow).
8. The YouTube column uses the saved Catch up queue, with a Refresh button for a full load.
9. Twitch Live on the TV holds only channels live when it was sent; an offline one shows a message and is not skipped.
10. **Owner confirmed** ("Stay in the kind"): Up / Down stay inside the playing kind's list (a VOD's go through Twitch
    Live); kinds change through the guide or the cast view. The writer's part: a list under two entries falls back to the
    HLS / DASH surf list.
11. The TV keeps the lists in memory only; a relaunched TV waits for a computer to send them again, and a missing or
    empty list never replaces one it has.
12. Each click on the panel is one press; held keys stay the real remote's.
13. Volume and mute are Cast's own receiver volume, the same one the remote changes, for every kind.
14. Counting: one `Cast` / `picked` event named by kind, nothing else.
15. Twitch and YouTube pages get no casting panel and never follow the TV; "Put this on the TV" sends the page's channel,
    video or playing recording and opens the cast view.
16. The chat is a column at the right edge of the cast view (hideable, with a pop-out), switches when the TV reports a
    new channel, and is a tab on a phone. VODs, non-live YouTube and streams show no chat.
17. If a playing Twitch picture does not survive resizing, PRISM's interface covers it and the TV calls `play()` when
    the interface goes.
18. Piece 1 is tried on a staging copy of the TV page through a Cast app pointed at it; `/tv/` is replaced only after
    the device checklist passes.
19. The Gen 5 is the target; the Ultra gets one recorded run; `caps` is one fixed list.
20. An ad never counts as a failure; a mature gate that cannot be passed is `not-embeddable`.

## Review

A fresh builder read the draft (2026-11-29) with the phase 1 specs and the cast code. It found Up / Down across kinds
stated two ways (settled in call 10), and open points on what the Twitch and YouTube pages do after "Put this on the TV"
(call 15), what PRISM's Cast buttons send (call 4), piece 1's sender, staging and the lab (piece 1, call 18), volume (call
13), a fallback if resizing fails (call 17), recordings (calls 5 and 15), pausing and the idle close (call 2) and other
devices (call 19). Its ideas also brought in: the ring clipped to its panel, ads and the mature gate, quality at each
size, the remote's play / pause key, unknown reasons read as none, empty lists ignored, a YouTube player destroyed on a
change of kind, `quality` and `login` in `now`, and Catch up's watched record. Two points went to the owner: whether Up /
Down cross kinds (**Owner**: stay in the kind), and which Cast app serves the staging copy (a new "PRISM-Staging" app, or
PRISM-Lab pointed at `/staging/` for the duration; open until piece 1 needs it).

