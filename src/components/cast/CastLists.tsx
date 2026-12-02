import { useApp } from '../../contexts/AppContext'
import { useCastLists } from './useCastLists'

/** Keeps the TV's Twitch and YouTube lists up to date while casting; placed inside the cast provider (the layout renders it). */
export default function CastLists(): null {
  const { state } = useApp()
  useCastLists(state.auth.user?.id ?? null)
  return null
}
