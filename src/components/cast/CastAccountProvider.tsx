import { useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react'
import { useApp } from '../../contexts/AppContext'
import { castAnswer, getCastConsent, NOT_LOADED, setCastConsent, SIGNED_OUT, subscribeCastConsent } from '../../lib/cast/castConsent'
import { readQueueSnapshot } from '../../lib/videoContext'
import { CastAccountContext, type CastAccount } from './castAccountContext'
import { toLists } from './useCastLists'

const hasQueue = () => toLists([], readQueueSnapshot()).youtube.length > 0
const askAgain = () => setCastConsent(null)

/** Reads the remembered answer against the Twitch account in use, for everything that sends to the TV or asks about it. */
export default function CastAccountProvider({ children }: { children: ReactNode }) {
  const { token, user } = useApp().state.auth
  const consent = useSyncExternalStore(subscribeCastConsent, getCastConsent)
  const account = token === null ? SIGNED_OUT : (user?.id ?? NOT_LOADED)
  const answer = castAnswer(consent, account)

  // An answer given while the profile was still loading, now that the account is known.
  useEffect(() => {
    if (consent?.account === NOT_LOADED && account !== NOT_LOADED && account !== SIGNED_OUT) setCastConsent({ share: consent.share, account })
  }, [consent, account])

  const value = useMemo<CastAccount>(
    () => ({ signedIn: token !== null, hasQueue, answer, remember: (share) => setCastConsent({ share, account }), askAgain }),
    [token, answer, account],
  )
  return <CastAccountContext value={value}>{children}</CastAccountContext>
}
