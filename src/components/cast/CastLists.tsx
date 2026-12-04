import { useApp } from '../../contexts/AppContext'
import { useCastLists } from './useCastLists'
import { useCastSignIn } from './useCastSignIn'

/**
 * Keeps the TV's Twitch and YouTube lists up to date while casting, and hands a TV that takes it the viewer's Twitch sign-in;
 * placed inside the cast provider (the layout renders it).
 */
export default function CastLists(): null {
  const { state } = useApp()
  useCastLists(state.auth.user?.id ?? null)
  useCastSignIn(state.auth.token)
  return null
}
