import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import CastConsentDialog from '../CastConsentDialog'

const onAnswer = vi.fn()
const onCancel = vi.fn()
const show = (props: Partial<React.ComponentProps<typeof CastConsentDialog>> = {}) =>
  render(<CastConsentDialog signedIn hasQueue device={null} onAnswer={onAnswer} onCancel={onCancel} {...props} />)
const button = (name: string) => screen.getByRole('button', { name })

beforeEach(() => vi.clearAllMocks())

it('says what goes, where, for how long, and where to change it', () => {
  show()
  const box = screen.getByRole('dialog', { name: 'Cast to a TV' })
  expect(box).toHaveTextContent('PRISM will send your Twitch sign-in, live follows and Catch up queue to the TV you pick.')
  expect(box).toHaveTextContent('They stay there until you stop casting or the TV closes PRISM.')
  expect(box).toHaveTextContent('PRISM remembers your answer. You can change it under Accounts.')
  expect(box).toHaveAccessibleDescription(/^PRISM will send your Twitch sign-in/)
})

it('signed in without a queue, says that the yes covers one later: the answer is remembered', () => {
  show({ hasQueue: false })
  expect(screen.getByRole('dialog')).toHaveTextContent('PRISM will send your Twitch sign-in and live follows to the TV you pick, and your Catch up queue once you have one. They stay')
})

it('signed out, names only the queue', () => {
  show({ signedIn: false })
  expect(screen.getByRole('dialog')).toHaveTextContent('PRISM will send your Catch up queue to the TV you pick. It stays')
  expect(screen.getByRole('dialog')).not.toHaveTextContent('Twitch')
})

it('signed out, offers no account it has not got', () => {
  show({ signedIn: false })
  expect(screen.queryByRole('button', { name: 'Cast with my account' })).toBeNull()
  fireEvent.click(button('Cast with my queue'))
  expect(onAnswer).toHaveBeenCalledExactlyOnceWith(true)
})

it('answers with either Cast button', () => {
  show()
  fireEvent.click(button('Cast with my account'))
  fireEvent.click(button('Cast without it'))
  expect(onAnswer.mock.calls).toEqual([[true], [false]])
  expect(onCancel).not.toHaveBeenCalled()
})

it('answers nothing on Cancel or Esc, and a stray click beside it does not close it', () => {
  show()
  fireEvent.mouseDown(screen.getByRole('dialog').parentElement as HTMLElement)
  fireEvent.click(screen.getByRole('dialog').parentElement as HTMLElement)
  expect(onCancel).not.toHaveBeenCalled()
  fireEvent.click(button('Cancel'))
  fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' })
  expect(onCancel).toHaveBeenCalledTimes(2)
  expect(onAnswer).not.toHaveBeenCalled()
})

it('while casting, names the TV and has one answer', () => {
  show({ device: 'Living room' })
  const box = screen.getByRole('dialog', { name: 'Use my account on this TV' })
  expect(box).toHaveTextContent('PRISM will send your Twitch sign-in, live follows and Catch up queue to Living room.')
  expect(screen.queryByRole('button', { name: 'Cast without it' })).toBeNull()
  fireEvent.click(button('Use my account'))
  expect(onAnswer).toHaveBeenCalledExactlyOnceWith(true)
})

it('takes the keys without choosing for the viewer: an Enter still held from the Cast button is no answer, and Tab stays inside', async () => {
  function Page() {
    const [open, setOpen] = useState(false)
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          Open
        </button>
        {open && <CastConsentDialog signedIn hasQueue device={null} onAnswer={onAnswer} onCancel={() => setOpen(false)} />}
      </>
    )
  }
  render(<Page />)
  button('Open').focus()
  await userEvent.keyboard('{Enter>3/}')
  expect(screen.getByRole('dialog')).toHaveFocus()
  expect(onAnswer).not.toHaveBeenCalled()
  await userEvent.tab({ shift: true })
  expect(button('Cancel')).toHaveFocus()
  await userEvent.tab()
  expect(button('Cast with my account')).toHaveFocus()
  await userEvent.keyboard('{Escape}')
  expect(button('Open')).toHaveFocus()
})
