import { createContext, useContext } from 'react'
import type { CastAnswer } from '../../lib/cast/castConsent'

/** The viewer's account, as far as casting is concerned: what there is of it to send, and whether it may go to the TV. */
export interface CastAccount {
  signedIn: boolean
  /** Whether Catch up has a saved queue the TV would take, read when asked. */
  hasQueue(): boolean
  answer: CastAnswer
  /** Remembers the answer for the account in use. */
  remember(share: boolean): void
  /** Forgets it: a TV that has the account loses it, now or when this browser next casts to it, and the next cast asks. */
  askAgain(): void
}

const nothing = () => {}

export const CastAccountContext = createContext<CastAccount>({ signedIn: false, hasQueue: () => false, answer: 'ask', remember: nothing, askAgain: nothing })

/** Outside the layout (and in a page's tests) there is nothing to send, so nobody is asked. */
export function useCastAccount(): CastAccount {
  return useContext(CastAccountContext)
}
