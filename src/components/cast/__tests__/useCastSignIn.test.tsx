import { renderHook } from '@testing-library/react'
import { NO_CAST } from '../../../lib/cast/castSender'
import { useCast, type CastApi } from '../castContext'
import { useCastSignIn } from '../useCastSignIn'

vi.mock('../castContext', async (original) => ({ ...(await original<object>()), useCast: vi.fn() }))

it('gives the sender the viewer\u2019s token as it is, and again when it changes', () => {
  const signIn = vi.fn()
  vi.mocked(useCast).mockReturnValue({ ...NO_CAST, signIn } as unknown as CastApi)
  const { rerender } = renderHook(({ token }: { token: string | null }) => useCastSignIn(token), { initialProps: { token: 'abcdefghij0123456789abcdefghij' as string | null } })
  expect(signIn).toHaveBeenLastCalledWith('abcdefghij0123456789abcdefghij')
  rerender({ token: null })
  expect(signIn).toHaveBeenLastCalledWith(null)
  expect(signIn).toHaveBeenCalledTimes(2)
})
