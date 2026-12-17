# Casting: ask before the TV gets the viewer's account

Date: 2026-12-16. Status: approved by the owner 2026-12-16 ("Approve, build it") and built the same day. Follows `2026-12-03-tv-twitch-sign-in-design.md`.

## Why

The Cast app is public since 2026-12-15, so anyone's TV can run it. Today PRISM sends the TV the viewer's Twitch sign-in, live
follows and Catch up queue on every connection and says so only on the cast help page. A viewer should know before it happens,
be able to say no, and be able to take it back.

## Goals

1. Nothing of the viewer's account leaves the computer before they accept.
2. Saying no still casts.
3. "Take it off this TV" removes all of it from the TV, not only the sign-in.
4. A computer that joins a TV stops marking somebody else's YouTube video as watched in its own Catch up.
5. Google's receiver log can never print the sign-in; the help page tells the truth about casting Twitch and YouTube.

**Not in this round:** the header Cast button and on-screen remote, a timer that makes the TV forget (**Owner**: the TV keeps going
after the computer closes), revoking at sign-out (**Owner**: "leave sign-out"), the pasted address in Cast's media status.

## Approaches

| | What | Trade-off |
|---|---|---|
| A | Ask after connecting, once per TV | Knows which TV; but a second step off Cast's usual path |
| B | Send as today, then tell | No click; the account is on the TV before it is read |
| **C (Owner)** | **The Cast button opens an overlay, then Chrome's picker** | Nothing sent before the yes; the TV is not known yet |

**Owner:** "I'd rather consent on the sender client : Hit cast button, show the overlay saying login info is going to the tv, accept,
same cast flow". And, told that a remembered yes is also used on a friend's TV later: "Remember my answer".

## What the viewer sees

The first time they press Cast with something to send:

```
Cast to a TV
PRISM will send your Twitch sign-in, live follows and Catch up queue to the TV you pick.
They stay there until you stop casting or the TV closes PRISM.
PRISM remembers your answer. You can change it under Accounts.

[ Cast with my account ]   [ Cast without it ]   Cancel
```

- It names everything a yes covers: signed out with a queue, "your Catch up queue"; signed in without one, it adds "and your Catch
  up queue once you have one", as the remembered yes would send it later. With nothing to send there is no overlay.
- Either Cast button remembers the answer and opens Chrome's picker from that same click. Cancel and Esc remember nothing.
- From then on the Cast button goes straight to the picker.

While casting to a TV that plays Twitch, the cast panel has one line:

- account in use: "This TV is using your Twitch account and lists." with **Take it off this TV**;
- not in use, with something to send: **Use my account on this TV**, which opens the same overlay (its button says "Use my account").

The Accounts row gets a "Casting" entry once there is an answer: "Your account goes to the TV" or "Your account stays off the TV",
with **Ask me again**. That is how a remembered yes is undone before casting at a friend's.

## How it works

- **The answer** (`src/lib/cast/castConsent.ts`, in localStorage, shared by this browser's tabs): yes or no, and the Twitch user id it
  was given for (none when signed out). Another account, or signing in after answering signed out, is asked again.
- **The gate** is in `CastLists`: the token and both lists reach the cast sender only with a yes for the account in use. So a cast
  from Chrome's own menu, a joined TV and a reload follow the remembered answer, and with no answer send nothing.
- **Take it off this TV** forgets the answer, so the next cast asks. Every tab that was sharing then sends the TV a new message,
  `forget`. Pressing "Ask me again" while casting does the same. A page that connects to a TV with no yes stored says `forget`
  too, once, when the TV has said what it takes: the yes may have been taken back while nothing was casting, and the TV plays on.
- **On the TV**, `forget` drops the sign-in that browser gave, the live list fetched with it, and the two lists it sent. Another
  viewer's stay. The picture plays on; Up and Down fall back to the streams, raids stop.
- **Which browser:** a reloaded page or another tab is a new Cast sender, so the sign-in, the lists and `forget` carry a random name
  for the browser (`src/lib/cast/castBrowser.ts`, in localStorage), told only to the TV.
- **Versions:** the TV names `forget` in its `caps`. A page talking to an older TV sends the old sign-out (`token: null`) instead,
  which leaves the last lists there. An older page ignores the new name. So the TV is uploaded first.
- **Signing out** of Twitch does what it does today: the TV drops the sign-in and keeps its last list.
- **Catch up:** the TV's YouTube video counts as watched here only if this tab put it on, or this browser shares its lists and the
  video is in its saved queue.
- **Log:** `main.tsx` sets the receiver's logger to errors only, before it starts.
- **Help page:** casting starts on HLS / DASH; then "Put this on the TV" on any Twitch or YouTube page. PRISM asks first; how to take
  it off; the sentence about signing out elsewhere stays.

## Writer's calls (say so if one is wrong)

1. Starred streams still go with a cast stream without asking: they are ids from PRISM's public list and decide what Up and Down do.
2. "Cast without it" is remembered too, not only the yes.
3. "Take it off this TV" makes PRISM ask again, rather than remembering a no.
4. Nothing is counted in Matomo about the answer.

## Checks

Tests first for each part: the store, the overlay (names everything a yes covers, focus, Esc), the gate (no answer sends nothing; other
account sends nothing), `forget` on both sides and against an older TV, two senders on one TV, a guide open on Twitch Live when its
list goes, and the Catch up rule. Then in the browser: the overlay on the HLS page and at 375 px. The TV half goes to staging before
prod, on the owner's word, with one round on the Gen 5: cast with the account, take it off with the guide open, cast without it.

## Owner's part, in the Cast console

- Untick "Supports casting to audio-only devices".
- New description: "Watch Twitch, YouTube and HLS / DASH live streams from PRISM on your TV."
