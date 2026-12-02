/** What the TV's Twitch and YouTube players share: loading their script, and keeping their frame out of the keys' way. */

export function loadScriptTag(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = src
    script.onload = () => resolve()
    script.onerror = () => reject(new Error(`could not load ${src}`))
    document.head.appendChild(script)
  })
}

/**
 * The frame never takes the remote's keys and is never allowed full screen: keys that went into a frame from another site
 * would stop reaching PRISM's page (the lab's rule: Cast's own layer keeps the focus, and keys arrive through it).
 */
export function keepOutOfTheWay(frame: HTMLIFrameElement): void {
  frame.tabIndex = -1
  frame.removeAttribute('allowfullscreen')
  const allow = (frame.getAttribute('allow') ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part !== '' && !part.startsWith('fullscreen'))
  frame.setAttribute('allow', allow.join('; '))
}
