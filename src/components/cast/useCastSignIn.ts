import { useEffect } from 'react'
import { useCast } from './castContext'

/**
 * Gives the cast sender the viewer's Twitch token as it stands (null when signed out). The sender decides whether a TV gets
 * it: only one whose caps accept it, once per connection. Nothing here signs anyone out or in.
 */
export function useCastSignIn(token: string | null): void {
  const { signIn } = useCast()
  useEffect(() => {
    signIn(token)
  }, [signIn, token])
}
