import { Cast } from 'lucide-react'
import { useState } from 'react'
import { chapterAt, clockTime } from '../../lib/cast/chapters'
import { channelId, type TvState } from '../../lib/cast/messages'
import { STRIP_BUTTON_LOOK } from '../chat/ChatTab'
import { useCastAccount } from './castAccountContext'
import CastConsentDialog from './CastConsentDialog'
import { useCast } from './castContext'

const WORDS: Record<TvState, string> = {
  tuning: 'Tuning…',
  playing: 'Playing',
  buffering: 'Buffering…',
  paused: 'Paused',
  failed: 'Not available',
  ended: 'Finished',
  idle: 'Nothing playing',
}

const BUTTON = `${STRIP_BUTTON_LOOK} h-9 px-4 text-sm`
const LINK = 'text-sm underline underline-offset-2 text-[color:var(--text-primary)] hover:text-[color:var(--accent-green)] focus-visible:text-[color:var(--accent-green)] cursor-pointer'
const FRAME = 'flex aspect-video w-full flex-col items-center justify-center gap-3 rounded-lg p-4 text-center'
const FRAME_STYLE = { backgroundColor: '#000', border: '2px solid var(--accent-hls)', color: 'var(--text-secondary)' } as const

/**
 * Where the player was, while the stream plays on a TV: what the TV is on (it follows the remote) and the controls. `refused`
 * says why the page's own stream did not go to the TV, when it cannot.
 */
export default function CastPanel({ refused }: { refused: string | null }) {
  const { device, now, sent, togglePause, stop, control } = useCast()
  const canPause = now !== null && (now.state === 'playing' || now.state === 'paused' || now.state === 'buffering')
  // Twitch and YouTube are not Cast media: Cast's own play / pause would do nothing, so they get PRISM's message.
  const embed = now !== null && now.kind !== 'hls' && now.kind !== 'dash'
  const playOrPause = () => (embed ? control(now.state === 'paused' ? 'play' : 'pause') : togglePause())
  // A recording or a video: where the TV is in it (it says so every 10 s, every second while its bar is open), and the chapter,
  // when it is the one this tab sent (only the sender knows its chapters).
  const at = now?.at ?? null
  const length = now?.duration ?? null
  const timed = at !== null && length !== null && length > 0
  const markers = sent && now && channelId(sent) === now.id && (sent.kind === 'youtube' || sent.kind === 'twitch-vod') ? (sent.markers ?? []) : []
  const chapter = timed ? chapterAt(markers, at) : null
  return (
    <div data-testid="cast-panel" className={FRAME} style={FRAME_STYLE}>
      <Cast size={32} aria-hidden="true" />
      <p className="text-sm">{`Playing on ${device ?? 'the TV'}`}</p>
      {now?.name && (
        <p className="max-w-full truncate text-xl font-semibold" style={{ color: 'var(--text-primary)' }}>
          {now.name}
        </p>
      )}
      <p role="status" data-testid="cast-state" className="text-sm">
        {now ? WORDS[now.state] : 'Connecting…'}
      </p>
      {timed && (
        <div className="flex w-full max-w-md flex-col gap-1 text-sm">
          {chapter && <p style={{ color: 'var(--text-primary)' }}>{chapter.title}</p>}
          <div
            role="progressbar"
            aria-label="Position on the TV"
            aria-valuemin={0}
            aria-valuemax={Math.round(length)}
            aria-valuenow={Math.round(at)}
            className="h-1 w-full overflow-hidden rounded"
            style={{ backgroundColor: 'var(--border-accent)' }}
          >
            <div className="h-full" style={{ width: `${Math.min(100, (at / length) * 100)}%`, backgroundColor: 'var(--accent-green)' }} />
          </div>
          <p>{`${clockTime(at)} / ${clockTime(length)}`}</p>
          {now?.ui === 'bar' && <p style={{ color: 'var(--accent-green)' }}>Player bar open on the TV</p>}
        </div>
      )}
      {refused && (
        <p role="status" className="text-sm" style={{ color: 'var(--accent-orange)' }}>
          {refused}
        </p>
      )}
      <div className="flex flex-wrap justify-center gap-3">
        {canPause && (
          <button type="button" onClick={playOrPause} className={BUTTON}>
            {now.state === 'paused' ? 'Play' : 'Pause'}
          </button>
        )}
        <button type="button" onClick={stop} className={BUTTON}>
          Stop casting
        </button>
      </div>
      <AccountOnTv />
    </div>
  )
}

/** Whether this TV has the viewer's account, and the way to change it there. Only for a TV that plays Twitch and YouTube. */
function AccountOnTv() {
  const { device, tvKinds } = useCast()
  const { signedIn, hasQueue, answer, remember, askAgain } = useCastAccount()
  const [asking, setAsking] = useState(false)
  if (!tvKinds?.includes('twitch') || answer === 'wait') return null
  if (answer === 'share') {
    return (
      <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-sm">
        <p>{signedIn ? 'This TV is using your Twitch account and lists.' : 'This TV may use your Catch up queue.'}</p>
        <button type="button" onClick={askAgain} className={LINK}>
          Take it off this TV
        </button>
      </div>
    )
  }
  if (!signedIn && !hasQueue()) return null
  return (
    <>
      <button type="button" onClick={() => setAsking(true)} className={LINK}>
        {`Use my ${signedIn ? 'account' : 'queue'} on this TV`}
      </button>
      {asking && (
        <CastConsentDialog
          signedIn={signedIn}
          hasQueue={hasQueue()}
          device={device ?? 'the TV'}
          onAnswer={(share) => {
            setAsking(false)
            remember(share)
          }}
          onCancel={() => setAsking(false)}
        />
      )}
    </>
  )
}

/** After a cast that ended without Stop being pressed here: the computer makes no sound until it is asked to. */
export function CastEndedPanel({ onPlayHere }: { onPlayHere(): void }) {
  return (
    <div className={FRAME} style={FRAME_STYLE}>
      <Cast size={32} aria-hidden="true" />
      <p className="text-sm">Casting ended</p>
      <button type="button" onClick={onPlayHere} className={BUTTON}>
        Play here
      </button>
    </div>
  )
}
