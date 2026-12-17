import './tv.css'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { CAST_NAMESPACE, parseToTv, TV_ACCEPTS, TV_KINDS, type CapsMessage, type NowMessage, type ToTv } from '../lib/cast/messages'
import { createCastEngine } from './castEngine'
import { createTwitchEngine } from './twitchEngine'
import { createYoutubeEngine } from './youtubeEngine'
import NotOnDevice from './NotOnDevice'
import { quietCast } from './quietCast'
import TvApp, { type TvAppProps } from './TvApp'
import { createTwitchSignIn } from './twitchSignIn'
import { raidsFor } from './raids'

declare global {
  interface Window {
    /** Set by cast-device.js, the page's first script: true once Google's receiver script has loaded on a Cast device. */
    prismCastReady?: Promise<boolean>
    /** Set by cast-device.js: 'tv' on a Cast device (or with ?tv), 'browser' anywhere else. */
    prismCast?: { isDevice(userAgent: string): boolean; page: string }
  }
}

/** A sender that comes back after a reload may start listening a moment after it is announced, so it is told twice. */
const TELL_AGAIN_MS = 1_500

function draw(props: TvAppProps): void {
  const root = createRoot(document.getElementById('root') as HTMLElement)
  // At once, so the page is listening before Cast can hand it anything.
  flushSync(() => root.render(<TvApp {...props} />))
}

/** Not on a Cast device (or Google's script did not load there): say what this page is instead. */
function notOnDevice(): void {
  const onDevice = window.prismCast?.page === 'tv'
  createRoot(document.getElementById('root') as HTMLElement).render(<NotOnDevice failed={onDevice} />)
}

/** The box TvApp sizes for squeeze-back: the Twitch and YouTube players are built inside it. */
const pictureBox = (): HTMLElement => document.querySelector<HTMLElement>('.tv-picture') ?? document.body

function startOnTv(): void {
  // The page's own fetch, taken before Twitch's and YouTube's scripts load (at the first tune): a script that replaced
  // window.fetch later never sees the Twitch token.
  const twitch = createTwitchSignIn(window.fetch.bind(window))
  const { framework } = cast
  const context = framework.CastReceiverContext.getInstance()
  let last: NowMessage | null = null
  let ready = false
  const messageListeners = new Set<(message: ToTv, senderId: string) => void>()
  /** What this TV plays, told to every computer before what is on: a computer that never hears it is talking to a phase 1 TV. */
  const caps: CapsMessage = { v: 1, type: 'caps', tv: 2, kinds: TV_KINDS, accepts: [...TV_ACCEPTS] }

  const tell = (senderId?: string, withCaps = false) => {
    if (!ready || last === null) return
    try {
      if (withCaps) context.sendCustomMessage(CAST_NAMESPACE, senderId, caps)
      context.sendCustomMessage(CAST_NAMESPACE, senderId, last)
    } catch {
      /* nobody is connected */
    }
  }

  draw({
    engines: {
      stream: createCastEngine(context.getPlayerManager()),
      twitch: createTwitchEngine(pictureBox, window.location.hostname),
      youtube: createYoutubeEngine(pictureBox, window.location.origin),
    },
    sendNow: (message) => {
      last = message
      tell()
    },
    leave: () => context.stop(),
    twitch,
    raids: raidsFor(twitch),
    connected: (senderId) => context.getSenders().some((sender) => sender.id === senderId),
    onMessage: (listener) => {
      messageListeners.add(listener)
      return () => {
        messageListeners.delete(listener)
      }
    },
  })
  quietCast()

  context.addEventListener(framework.system.EventType.READY, () => {
    ready = true
    tell(undefined, true)
  })
  context.addEventListener(framework.system.EventType.SENDER_CONNECTED, (event) => {
    tell(event.senderId, true)
    setTimeout(() => tell(event.senderId, true), TELL_AGAIN_MS)
  })
  context.addCustomMessageListener(CAST_NAMESPACE, (event) => {
    const message = parseToTv(event.data)
    if (message) for (const listener of [...messageListeners]) listener(message, event.senderId)
  })

  const options = new framework.CastReceiverOptions()
  options.customNamespaces = { [CAST_NAMESPACE]: framework.system.MessageType.JSON }
  options.useShakaForHls = true
  // Twitch and YouTube are not Cast media, so Cast's own idle close would end a playing embed; the TV closes itself
  // instead when idle (idle.ts, TvApp).
  options.disableIdleTimeout = true
  // Errors only: at its fullest, Cast's own log prints every message it receives, and one of them carries the viewer's Twitch token.
  context.setLoggerLevel(framework.LoggerLevel.ERROR)
  context.start(options)
}

if (import.meta.env.DEV && new URLSearchParams(window.location.search).has('dev')) {
  // On the dev server only: the page with a pretend player, driven by the keyboard.
  void import('./devStandIn').then(({ devProps }) => devProps().then(draw))
} else {
  void (window.prismCastReady ?? Promise.resolve(false)).then((ready) => (ready ? startOnTv() : notOnDevice()))
}
