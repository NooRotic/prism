# What the cast lab found

Runs on 2026-11-28 and 2026-11-29 on the owner's Chromecast with Google TV ("Gen5 Ardmore": CrKey/1.56.500000, Android
TV, Chrome 140, a 959 x 539 page at device pixel ratio 2, d-pad, no touch). Numbers are from the TV's own logs unless they
say "pane" (desktop Chrome on the owner's computer).

## 1. Cast covers every embed with an invisible layer

The Cast receiver framework adds a `<touch-controls>` element even on a TV with no touch screen: `position: fixed`,
`z-index: 1000000`, the whole screen, transparent, and it holds the focus. The remote's keys reach the page through it.

- **Twitch will not play under it.** The embed checks whether its frame is uncovered (IntersectionObserver v2, which
  counts any element on top, even a transparent one). Covered, it reports `online`, knows the stream's codecs, says it is
  not paused, and shows 0 frames forever. `play()` does not change that.
- **YouTube plays under it.** The IFrame player makes no such check: ready in 1.6 s, playing in about 4 s.

## 2. Stack the player above it

Giving the player's box `z-index: 2147483647` (the layer sits in the page's root stacking context, so a higher z wins)
uncovers it within about 250 ms. Cast's layer stays where it is and keeps the focus, and every key still arrives,
including while Twitch plays full screen. Hiding the layer (`display: none`) also lets Twitch play, but the focus falls
to the page's body.

## 3. Twitch on the TV

- **Start-up of a new player:** 6.5 to 11.2 s from creating the embed to playing (`VIDEO_READY` at 5.2 to 8.8 s).
- **Quality:** the adaptive stream climbs from 360p to 1080p at 60 fps within 30 s, about 8 to 9 s behind live, with
  about 1 to 2 % of frames skipped. The owner: "video and sound have been crisp when startup succeeds".
- **Endurance:** one channel played 4 h 28 min unattended, until its stream ended and the embed said `offline`. The lab
  sets the receiver's `disableIdleTimeout`; PRISM's TV page does not yet, and needs it while an embed shows, because an
  embed is not Cast media. The phone stayed connected that night, so a run without it is untested.

## 4. Changing channel

On one player, `setChannel()` played the next channel **1.8 to 3.4 s** after the key; a new player takes 6.5 to 11.2 s.
Each switch goes `pause` (after 0.7 to 1.1 s), `online` (1.5 to 2 s), then the start (`VIDEO_PLAY` / `playing`). A
channel that is not live answers `offline` instead (in 0.3 s in the pane).

A late start event from the channel before can arrive after the next key: tie each start to the switch that caused it
(this switch's `online` first, then its start). The lab once counted such a late event as "300 ms"; the real time was
2.1 s.

## 5. The remote's keys

| While | A key waited |
|---|---|
| Twitch plays | 3 to 8 ms |
| `setChannel()` changes channel | 6 to 21 ms (once 119 ms) |
| A new Twitch player starts | 150 to 900 ms |

Two keys pressed 480 ms apart were handled 74 ms apart while a new player started: the page's thread was busy, not the
remote.

## 6. Anything over the picture pauses Twitch

A banner over the bottom fifth of a playing Twitch picture made its frame count as covered within 20 ms, and Twitch
paused 0.6 to 0.95 s later (twice on the TV; 0.2 to 0.9 s in the pane). It stayed paused after the banner went. `play()`
then started it in about 0.9 s, at the cost of about 20 skipped frames and a short dip (13 fps 2.5 s later), back to
60 fps within a minute. Not tested: a banner during a channel change; since a player covered at start never plays (1),
it would likely stop the new channel starting.

## 7. Telling the states apart

| State | What the embed says |
|---|---|
| Offline channel | `offline`, no codecs, paused |
| Blocked (covered) | `online`, codecs known, not paused, 0 fps, frame not uncovered, for good |
| Starting | the same as blocked, for about 2 s after `online` |

So a player is only "blocked" once that has lasted several seconds.

## Rules for PRISM's TV page

1. Stack an embed above `touch-controls`; never hide the layer.
2. Keep one Twitch player and change channel with `setChannel()`.
3. Never draw over a Twitch picture: to show the banner, guide or anything else, **shrink the picture and draw beside it**
   (the owner, 2026-11-29: "resize embed player to show any UI and keep video playing").
4. Turn on `disableIdleTimeout` while an embed shows.
5. Tie the embed's events to the switch that caused them.
