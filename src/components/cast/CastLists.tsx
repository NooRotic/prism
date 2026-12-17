import { useEffect, useRef, useSyncExternalStore } from 'react'
import { useApp } from '../../contexts/AppContext'
import { getCastConsent, subscribeCastConsent } from '../../lib/cast/castConsent'
import { useCastAccount } from './castAccountContext'
import { useCast } from './castContext'
import { useCastLists } from './useCastLists'
import { useCastSignIn } from './useCastSignIn'

/**
 * Takes the account off the TV when the viewer takes their yes back, in this tab or another: every tab that was sending it does
 * so for itself. A TV this page connects to without a yes is told as well, once it has said what it takes: the yes may have been
 * taken back while nothing was casting, and that TV plays on with the account. It drops only what this browser gave it. Only the
 * stored answer counts: signing out, or into another account, stops the sending and no more.
 */
function useCastForget(): void {
  const { forget, tvKinds } = useCast()
  const heard = tvKinds !== null
  const yes = useSyncExternalStore(subscribeCastConsent, getCastConsent)?.share === true
  const was = useRef(yes)
  useEffect(() => {
    if (!yes && (heard || was.current)) forget()
    was.current = yes
  }, [yes, heard, forget])
}

/**
 * The one place the viewer's account reaches the cast, and only with their yes for the account in use: the TV's Twitch and
 * YouTube lists, kept up to date while casting, and the Twitch sign-in for a TV that takes it. Placed inside the cast provider
 * and the account provider (the layout renders it).
 */
export default function CastLists(): null {
  const { state } = useApp()
  const share = useCastAccount().answer === 'share'
  // First: the sign-out that the next one sends then has nothing left to say.
  useCastForget()
  useCastSignIn(share ? state.auth.token : null)
  useCastLists(state.auth.user?.id ?? null, share)
  return null
}
