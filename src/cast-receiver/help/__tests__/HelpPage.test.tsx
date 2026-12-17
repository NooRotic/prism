import { render, screen } from '@testing-library/react'
import HelpPage from '../HelpPage'

it('says what PRISM is and links to its three sections, each in its platform colour', () => {
  render(<HelpPage />)
  expect(screen.getByRole('heading', { name: 'PRISM' })).toBeInTheDocument()
  const links = [
    ['Twitch', 'https://prism.nooroticx.tv/twitch', '#9146FF'],
    ['YouTube', 'https://prism.nooroticx.tv/youtube', '#FF0000'],
    ['HLS / DASH', 'https://prism.nooroticx.tv/hls-dash', '#3B82F6'],
  ] as const
  for (const [name, href, colour] of links) {
    // The card's name starts with the section; its one-line description follows.
    const link = screen.getByRole('link', { name: new RegExp(`^${name.replace(/[/]/g, '\\/')}`) })
    expect(link).toHaveAttribute('href', href)
    expect(link).toHaveStyle({ color: colour })
  }
})

it('does not call itself the TV page', () => {
  render(<HelpPage />)
  expect(document.body.textContent).not.toMatch(/page PRISM shows on a TV/)
})

it('tells a TV viewer where the Cast button is', () => {
  render(<HelpPage />)
  expect(screen.getByText('To watch on your TV, open HLS / DASH in Chrome and press the Cast button')).toBeInTheDocument()
})

it('says how Twitch and YouTube get to the TV, and that the account only goes with a yes', () => {
  render(<HelpPage />)
  const text = document.body.textContent
  expect(text).toContain('While it is casting, any Twitch or YouTube page in PRISM has a “Put this on the TV” button.')
  expect(text).toContain('PRISM asks before it sends the TV your Twitch sign-in, live follows and Catch up queue.')
  expect(text).toContain('“Take it off this TV”')
  expect(text).toContain('Signing out of PRISM in another tab, or after the computer has left the TV, does not reach it.')
})

it('never loads Google’s receiver script', () => {
  render(<HelpPage />)
  expect(document.querySelector('script[src*="cast_receiver"]')).toBeNull()
})
