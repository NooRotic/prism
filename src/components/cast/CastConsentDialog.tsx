import { useId, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useDialogFocus } from '../../hooks/useDialogFocus'

interface CastConsentDialogProps {
  signedIn: boolean
  hasQueue: boolean
  /** The TV being cast to already; null before one is picked. */
  device: string | null
  /** Called from the click itself, which Chrome's picker needs. */
  onAnswer(share: boolean): void
  /** Closed without an answer. */
  onCancel(): void
}

const PLAIN = 'rounded px-3 py-1.5 text-sm cursor-pointer'
const PLAIN_STYLE = { color: 'var(--text-secondary)', background: 'none', border: '1px solid var(--border)' } as const

/** What goes, and where. The answer is remembered, so a queue the viewer does not have yet is named too: it would go later. */
function whatGoes(signedIn: boolean, hasQueue: boolean, where: string): string {
  if (!signedIn) return `Catch up queue to ${where}`
  if (hasQueue) return `Twitch sign-in, live follows and Catch up queue to ${where}`
  return `Twitch sign-in and live follows to ${where}, and your Catch up queue once you have one`
}

/**
 * Asks before anything of the viewer's account goes to a TV (spec 2026-12-16-cast-consent-design.md): before the picker, or
 * while casting without it. It names everything a yes covers. Not closed by a click beside it: the second click of a double
 * click on the Cast button would land there.
 */
export default function CastConsentDialog({ signedIn, hasQueue, device, onAnswer, onCancel }: CastConsentDialogProps) {
  const box = useRef<HTMLDivElement>(null)
  const id = useId()
  // The box takes the keys, not its first button: an Enter still held from the Cast button must not answer for the viewer.
  useLayoutEffect(() => box.current?.focus(), [])
  useDialogFocus(box, onCancel)

  const mine = signedIn ? 'account' : 'queue'
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ backgroundColor: 'rgba(0,0,0,0.6)' }}>
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-text`}
        tabIndex={-1}
        className="flex w-full max-w-md flex-col gap-4 rounded-lg p-5 outline-none"
        style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border)' }}
      >
        <h2 id={`${id}-title`} className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
          {device === null ? 'Cast to a TV' : `Use my ${mine} on this TV`}
        </h2>
        <div id={`${id}-text`} className="flex flex-col gap-2 text-sm" style={{ color: 'var(--text-secondary)' }}>
          <p style={{ color: 'var(--text-primary)' }}>{`PRISM will send your ${whatGoes(signedIn, hasQueue, device ?? 'the TV you pick')}. `}</p>
          <p>{`${signedIn ? 'They stay' : 'It stays'} there until you stop casting or the TV closes PRISM. `}</p>
          <p>PRISM remembers your answer. You can change it under Accounts.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onAnswer(true)}
            className="rounded px-3 py-1.5 text-sm font-medium cursor-pointer"
            style={{ backgroundColor: 'var(--accent-green)', color: '#000', border: 'none' }}
          >
            {device === null ? `Cast with my ${mine}` : `Use my ${mine}`}
          </button>
          {device === null && (
            <button type="button" onClick={() => onAnswer(false)} className={PLAIN} style={PLAIN_STYLE}>
              Cast without it
            </button>
          )}
          <button type="button" onClick={onCancel} className={`${PLAIN} ml-auto`} style={{ ...PLAIN_STYLE, border: 'none' }}>
            Cancel
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
