# TV: say when a Twitch channel has a content warning (short design)

2026-12-06. Status: approved by the owner 2026-12-09 and built (plan `docs/superpowers/plans/2026-12-09-tv-twitch-content-warning.md`).

## Why

The owner, casting Twitch to the Gen 5: one channel opened on Twitch's screen that says the stream may hold content for
mature audiences and asks the viewer to click to start watching. Pressing OK opened PRISM's guide. There was no way past.

The screen is inside Twitch's player frame, which is another site, so the TV page cannot script it. Twitch offers no embed
option or API to accept it: viewers "must provide explicit consent before they can start watching the stream" (Twitch's
Safety Center). The remote's keys never reach that frame either. That is by design: Cast's touch-controls layer holds focus,
and `keepOutOfTheWay` keeps every embed from taking the keys. So today the TV says "Tuning…" for 60 s, then "<name> is not
available right now". The viewer is left guessing.

## Goal

The TV says what is happening. A channel with a warning is marked in the guide. It says "Content warning" while it tunes.
If it never starts, the TV says why and what to do instead.

This is the first half of the owner's "both, message first". The second half is a lab test on the Gen 5: can OK be handed to
Twitch's frame? If it can, the words become "Press OK to accept Twitch's warning", under a design of its own.

**Not goals:**
- Accepting the warning for the viewer. Twitch requires the viewer's own consent, and the frame belongs to another site.
- Hiding or skipping channels that have a warning.
- Changing the computer or the messages between the computer and the TV.

## What shaped it

Twitch's `is_mature` flag on Get Streams and Get Followed Streams is deprecated and **returns only false** (Twitch's API
reference). It cannot tell us anything.

The working signal is `content_classification_labels` on Get Channel Information, `GET /helix/channels?broadcaster_id=…`,
which takes up to 100 ids a call. Twitch's rule is that any label applied means the viewer must consent. So **a channel with
any label counts as warned**. The lab run checks this on a real channel. If one label turns out not to bring up the screen,
it is left out.

## Approaches

1. **The TV looks it up itself (picked).** A TV signed in to Twitch asks Twitch for the labels. This covers every way a
   channel gets on: the guide, the computer's "Put this on the TV", and a raid hop. The messages stay as they are.
2. **The computer sends a flag with its lists and `watch`.** This needs a new message field, plus one more Twitch call a
   minute on the computer while casting. It adds nothing. The computer only has a Twitch Live list when it is signed in,
   and then the TV already has its token (#148) and can look the labels up itself. A TV on an old build would ignore the
   field anyway.
3. **No lookup, a guess.** After some seconds of a Twitch player that loaded but never plays, say "If Twitch shows a
   warning…". It is cheap, but it cannot tell the warning screen from a slow start, so it would say this on slow channels
   too.

## Ideas weighed for getting past the warning (owner, 2026-12-09)

- **Accept it on the computer or phone, then retune the TV.** The idea: the TV finds a warned channel, a PRISM window
  opens that streamer's Twitch player with a note explaining the warning, the viewer accepts there, and the TV tunes the
  channel again. It fails at the last step wherever Twitch keeps the consent:
  - If Twitch keeps it in the browser, it is in the computer's browser. The TV's Twitch player has its own storage on the
    device, which is walled off for its site, and no other device can write to it.
  - If Twitch keeps it on the viewer's account, the TV's Twitch player is not signed in to any account. The TV's sign-in
    (#148) is a token for Twitch's API, not a session of Twitch's player, and a page cannot sign another site's frame in.

  So the TV would show the warning again either way. A quick test could still show which of the two Twitch does, but
  neither answer changes this.
- **A pointer the remote moves.** A pointer PRISM draws cannot click the button. It is only a picture on PRISM's page. A
  page cannot reach into another site's frame, and a click PRISM makes up never counts as the viewer's.
  A pointer from the TV itself might work. The Gen 5 is a Chromecast with Google TV, and Android TV has "mouse toggle"
  apps that turn the remote's arrows into a real system pointer. Their taps are real input, so a tap on Twitch's button
  should reach it, because PRISM's player sits above Cast's touch layer. It needs no PRISM code. It is untried on a Cast
  receiver, so it goes into the lab run below.

## Design

**Lookup** (`src/cast-receiver/twitchSignIn.ts`, which already holds the token and the login-to-id map):
- After each good followed-streams fetch, call `/helix/channels` once per 100 live ids.
- Keep the logins that carry any label as a set in the sign-in view.
- A failed lookup keeps the last set, so the marks do not flicker. A sign-out, or another account, empties it.
- Every call gives up after 15 s, like the module's other calls.

**A channel the list does not hold** (a `watch` from the computer, a raid target):
- Look it up once when it is tuned. The id comes from the list, from the raid event, or from `/helix/users?login=`.
- Each answer is held for 10 minutes per login.

**Not signed in:** no lookup, and nothing changes from today.

**Guide:** a warned Twitch row says so after its game:

```
  ▢  somestreamer
     Just Chatting · ⚠ Content warning
```

**While a warned channel tunes:** the banner's state word reads "Content warning" in place of "Tuning…". This applies to
both the big banner and the small one beside the guide. The debug line is unchanged.

**If it never starts:** the TV still waits the same 60 s. A channel the viewer already accepted on this TV may play, so
nothing is cut short. Then it says:

> <name> has a content warning that Twitch asks you to accept on screen, and the TV remote can't reach it. Watch it on your
> phone or computer, or press Up or Down for another channel.

The short form, beside the guide, is "<name> has a content warning". "Offline" still wins over this when Twitch says so.

**If it plays** (accepted before, or a label that does not bring up the screen): nothing extra. It shows "Live" as now.

**Unchanged:** OK while a warned channel tunes still opens the guide. The lab test is what may change that.

## Tests

- **Sign-in:** lookups in batches of 100; any label marks a channel and no label does not; a failure keeps the last set; a
  sign-out or another account empties it; an unknown login is looked up through `/users`; answers are held 10 minutes.
- **Text:** the stop text and failure text for a warned channel. "Offline" wins.
- **TvApp:** a warned tune shows "Content warning", then the warning text after 60 s. A channel without a warning is
  unchanged. The guide row carries the mark.
- **Leak test:** the token still never reaches the page, the title or a request other than Twitch's.

## Calls I made (for the owner to check)

- Any label counts as a warning.
- The wait stays 60 s.
- Up and Down still go through warned channels.
- The wording above.

## Left to the builder

- Names.
- Whether the set rides on the guide's entries or sits beside them.
- The mark's look.

## After this ships

The lab run on the Gen 5 tries two ways past the warning, on a warned channel.

1. **OK focuses Twitch's frame.** This is a lab page in `tools/cast-lab`: OK calls `frame.focus()`. The run checks:
   - whether the remote's OK and arrows then reach Twitch's button;
   - whether Back still comes back to PRISM.
2. **A system pointer.** This needs no code. With a mouse-toggle app installed on the Chromecast, the run checks:
   - whether its pointer shows over the Cast receiver;
   - whether a tap on Twitch's button starts the stream.

The run also notes whether the TV remembers the consent the next time that channel is tuned.

It gets a short write-up in `FINDINGS.md`. If either way works, a follow-up changes the words. For the first way, the
follow-up also changes what OK does on a warned channel that has not started. For the second, the words say to use the
pointer.
