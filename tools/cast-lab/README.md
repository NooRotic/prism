# PRISM cast lab

Two static pages that test, on a real Chromecast, what PRISM's TV page can do with other players: whether the Twitch
embed and the YouTube IFrame player play, whether the remote's keys still reach the page, how fast channels change, and
what a banner drawn over the picture does. It is not product code and no build includes it. What it found is in
[FINDINGS.md](FINDINGS.md).

| File | What it is |
|---|---|
| `site/index.html` | The TV side: the Cast receiver page. Runs the tests and logs everything. |
| `site/sender.html` | The sender: casts the lab, starts tests, collects the TV's log. With `?ns=prism` it is the remote of PRISM's own TV page instead (below). |
| `upload.mjs` | Uploads both pages to the cast host. |

## Where it runs

- **TV page:** `https://prism-cast.nooroticx.tv/lab/`, the receiver address of the Cast app **PRISM-Lab (`01B82321`)**.
  The app is unpublished, so only the account's registered test devices can run it.
- **The lab app also runs staging.** A Cast app opens one address, and since 2026-11-30 PRISM-Lab's is set, in the Cast
  console, to whichever of the two is being tried: `https://prism-cast.nooroticx.tv/lab/` for a lab run, or
  `https://prism-cast.nooroticx.tv/staging/tv/` for PRISM's staging TV page (PRISM mode, below). A change can take about
  15 minutes to reach the TV (restart the TV if it does not). The lab page logs everything and PRISM's page shows its
  guide and ring, so which one opened is plain at a glance.
- **Sender:** `https://prism-cast.nooroticx.tv/lab/sender.html` in Chrome, on the same Wi-Fi as the TV. `?app=<id>`
  points it at another Cast app.

## A run

1. Open the sender, tap the Cast icon, pick the TV.
2. Fill the fields: Twitch channels (test 7 surfs a comma list, the others use the first), a YouTube live video (a link
   or an 11-character id; `youtube.com/@name/live` opens a channel's live video, and that page's address works) and an
   ordinary video (Big Buck Bunny is filled in).
3. Start a test with its button, or ◀ ▶ on the remote.
4. Tap **Copy log** and keep the log. Times in it are UTC.

| Test | What it shows |
|---|---|
| 1 Twitch SDK | The Twitch Embed SDK as PRISM's site uses it, under Cast's touch layer (it never plays: see the findings). |
| 2 Twitch iframe | The plain `player.twitch.tv` iframe, no API. |
| 3 YouTube live | The IFrame player on a live video. |
| 4 YouTube video | The IFrame player on an ordinary video. |
| 5 Twitch, touch layer hidden | Twitch with Cast's `touch-controls` set to `display: none`. |
| 6 Twitch, player above touch layer | Twitch stacked above Cast's layer (the approach that works). |
| 7 Twitch surf, full screen | One full-screen player; ▲ ▼ change channel with `setChannel()`; OK puts a banner over the picture for 5 s. |
| 9 Twitch, content warning | One full-screen player above the touch layer, for a channel with a content warning. OK focuses the player's frame, so the remote's keys go to Twitch's "Start watching". The page takes the keys back 45 s after. |

Keys on the TV: ◀ ▶ previous / next test, OK sound + play, ▲ take the keys back, ▼ report now, Back twice to leave.
In test 7, ▲ ▼ change channel and OK starts the banner check. Every key logs how long it **waited** before the page
handled it and how long after the previous key it was **pressed**: a long wait with a short gap means keys queued on the
page's thread.

Reports come at 10, 30 and 60 s (and on ▼): where the focus is, what is drawn on top of the player, whether the player's
frame counts as uncovered (IntersectionObserver v2, the check Twitch makes), and the player's own stats.

## PRISM mode: the remote of PRISM's own TV page

`sender.html?ns=prism&app=<staging app id>` (with PRISM-Lab pointed at staging: `sender.html?ns=prism&app=01B82321`)
stops being the lab's sender and becomes a stand-in for the cast view that
phase 2 builds: it casts **PRISM's TV page** (the staging copy that `node tools/deploy-cast.mjs --staging` uploads, at
`/staging/tv/`) and speaks PRISM's own namespace, `urn:x-cast:tv.nooroticx.prism`, with the version 1 messages of
`src/lib/cast/messages.ts`. Without `app=` it warns, because the lab app would start the lab page, which does not speak
them.

| Control | Sends |
|---|---|
| ▲ ▼ ◀ ▶ OK Back Guide | `{ type: 'key', key: 'up' }` and so on: the remote's keys, as the cast view's remote panel will |
| Play, Pause | `{ type: 'control', action: 'play' }` / `'pause'` |
| Watch the first channel | `{ type: 'watch', channel: { kind: 'twitch', login, name, logo: null } }` for the first Twitch channel typed |
| Send lists | `{ type: 'lists', twitchLive: [...] }` with every channel typed, so ▲ ▼ on a Twitch channel go through them |

A login goes in lower case (the TV refuses anything else); the name stays as typed. The log shows each message sent
(`->`) and everything the TV says (`<-`: `caps` on connect, then `now` whenever something changes), as JSON without the
version. The lab's tests and their fields are hidden in this mode.

To see the TV take the same messages without a TV, open `http://localhost:5000/cast/tv/index.html?dev` and pass them
to `window.prismTvSend(...)` in the console, with `v: 1` added. The stand-in pretends a phone cast a stream 3 s after the
page opens, so send them after that.

## Without a TV

The dev server serves the lab: `http://localhost:5000/tools/cast-lab/site/index.html?channel=a,b,c&arm=twitch-surf`
(`arm` is a test name from `ARMS` in the page; leave it out and use ◀ ▶). There is no Cast layer in a browser, so to
reproduce the TV, add a stand-in in the console before starting a test:

```js
const t = document.createElement('touch-controls')
t.style.cssText = 'position:fixed;inset:0;z-index:1000000;display:block'
t.tabIndex = -1
document.body.appendChild(t)
t.focus()
```

Test 1 then fails exactly as on the TV, and tests 6 and 7 play.

## Uploading

```
node tools/cast-lab/upload.mjs        # lists what the host's lab folder holds, uploads nothing
node tools/cast-lab/upload.mjs --go   # uploads index.html and sender.html to PRISM/casting/lab
```

It uses the history server's SFTP code, its pinned host key (`server/deploy.config.json`) and `IONOS_SSH_PASSWORD` from
the environment or `.env`. It never touches the TV page (`/tv/`) or the help page (`/`), and the TV deploy
(`tools/deploy-cast.mjs`) never deletes anything, so `/lab/` survives it. The host sends the pages with
`Cache-Control: no-cache`, so a new cast loads the new page; a TV that is already casting keeps the page it loaded.

## Adding a test

Add its name to `ARMS` and `LABEL`, a branch in `run()`, and a button with that `data-arm` in `sender.html`.
