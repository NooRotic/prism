import { fitName, parseChannel, type ChannelKind, type EmbedChannel } from '../../lib/cast/messages'
import { STRIP_BUTTON_LOOK } from '../chat/ChatTab'
import { useCast } from './castContext'

const ON = ['tuning', 'playing', 'buffering', 'paused']

interface CastThisLineProps {
  /** What this page would put on the TV, for whether the TV can play it. */
  kind: ChannelKind
  /** The channel to send, asked for at the click (a recording goes from where it is then). */
  pick(): EmbedChannel | null
  onSent(): void
}

/** On a Twitch or YouTube page while casting: one line above the player, never over it, with a button to put this on the TV. */
export default function CastThisLine({ kind, pick, onSent }: CastThisLineProps) {
  const { connected, now, tvKinds, watch } = useCast()
  if (!connected) return null
  const playing = now !== null && ON.includes(now.state)
  const canPlay = tvKinds !== null && tvKinds.includes(kind)
  // Checked as the TV will check it (a long title cut to fit first): what the TV would ignore is not sent, and the page keeps
  // its own player.
  const send = () => {
    const picked = pick()
    const channel = picked ? parseChannel({ ...picked, name: fitName(picked.name) }) : null
    if (!channel) return
    watch(channel)
    onSent()
  }
  return (
    <div
      role="status"
      className="fill-hide flex w-full flex-wrap items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm"
      style={{ borderColor: 'var(--border-accent)', color: 'var(--text-secondary)' }}
    >
      <span>{playing ? `Your TV is playing ${now.name}.` : 'Casting to your TV.'}</span>
      <button type="button" onClick={send} disabled={!canPlay} title={canPlay ? undefined : 'Update the TV app'} className={`${STRIP_BUTTON_LOOK} h-8 px-3 text-sm`}>
        Put this on the TV
      </button>
    </div>
  )
}
