# Cast consent Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Nothing of the viewer's account reaches a TV before they accept, and all of it can be taken off again.

**Architecture:** A small localStorage store holds the answer and the account it was given for. A provider inside the cast provider turns it into one word (`share`, `keep`, `ask`, `wait`), which gates the two hooks that feed the cast sender. The TV learns one new message, `forget`, which removes what one sender gave.

**Tech Stack:** React 19, TypeScript, Vitest, Google Cast sender and receiver SDKs. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-16-cast-consent-design.md`

## Global Constraints

- Nothing of the account (token, live follows, Catch up queue) is sent unless the answer is yes for the account in use.
- `requestSession` must run inside the click on the overlay's button: no `await` before it.
- Messages stay `v: 1` and are parsed strictly on both sides. A TV names `forget` in `caps.accepts`; a page never sends it to one that does not.
- Signing out stays as it is: the TV drops the sign-in and keeps its last list.
- The token is never logged, stored on the TV, or put in an error.
- `Co-Authored-By` lines go in the PR description only. Nothing is pushed, merged or uploaded without the owner's word.

## Review Focus

1. The Twitch profile has not loaded yet when Cast is pressed: no second question, and nothing sent for an account not known to match. (Task 2)
2. Two tabs of one browser are casting and one takes the account off: the other stops and takes its own off too. (Task 3)
3. The guide is open on Twitch Live when the TV forgets: it must not crash or show an empty list. (Task 1)
4. A check of the token is still on its way when `forget` arrives: it must not sign the TV in afterwards. (Task 1)
5. Storage is blocked: the answer holds until the page closes, and casting still works. (Task 2)

---

### Task 1: The TV forgets

**Files:** modify `src/lib/cast/messages.ts`, `src/cast-receiver/twitchSignIn.ts`, `src/cast-receiver/TvApp.tsx`, `src/cast-receiver/main.tsx`, `src/types/cast-sdk.d.ts`; tests beside each.

**Interfaces, produced:**
- `TV_ACCEPTS = ['twitch-sign-in', 'forget'] as const`; `ForgetMessage { v: 1; type: 'forget' }`, part of `ToTv`, read by `parseToTv`.
- `TwitchSignIn.forget(from: string): void`.

- [ ] Tests first:
  - `messages.test.ts`: `parseToTv({ v: 1, type: 'forget' })` is `{ v: 1, type: 'forget' }` and extra fields are dropped; `v: 2` is null; `parseCaps` keeps both names.
  - `twitchSignIn.test.ts`: `forget` from the giver leaves `signedIn: false`, `own: null`, no `ids`, no `warnings`; from another sender it changes nothing; after a 401 dropped the sign-in it still clears that sender's `own`; with the check in flight the TV stays signed out; after another sender's account took over, the first sender's `forget` changes nothing.
  - `TvApp.test.tsx`: after lists from `laptop`, `forget` from `phone` keeps them and from `laptop` empties both; the guide open on Twitch Live goes to a group that exists; the channel playing is not tuned again.
- [ ] Implement. `twitchSignIn` remembers which sender `own` came from. `TvApp` keeps the sender beside each of its two lists. `main.tsx` calls `context.setLoggerLevel(framework.LoggerLevel.ERROR)` before `start`.
- [ ] Run the four test files, then commit: `feat(cast): the TV forgets an account when its computer asks`.

### Task 2: The remembered answer

**Files:** create `src/lib/cast/castConsent.ts`, `src/components/cast/castAccountContext.ts`, `src/components/cast/CastAccountProvider.tsx`; modify `src/config/storageKeys.ts` (`LOCAL_CAST_CONSENT: 'prism_cast_consent'`), `src/App.tsx`; tests for the store and the provider.

**Interfaces, produced:**
- `interface CastConsent { share: boolean; account: string }`, where `account` is the Twitch user id, `SIGNED_OUT` (`'none'`) or `NOT_LOADED` (`'unknown'`).
- `getCastConsent(): CastConsent | null`, `setCastConsent(next: CastConsent | null): void`, `subscribeCastConsent(listener): () => void`, `resetCastConsentCache(): void`.
- `castAnswer(consent: CastConsent | null, account: string): 'share' | 'keep' | 'ask' | 'wait'`.
- `useCastAccount(): CastAccount` with `{ signedIn: boolean; hasQueue(): boolean; answer; remember(share: boolean): void; askAgain(): void }`. Its default, outside the layout, has nothing to send and the answer `'ask'`.

- [ ] Tests first. `castAnswer`: no answer is `ask`; same account gives `share` or `keep`; another account is `ask`; an answer for an id while the profile is not loaded is `wait`; an answer given before the profile loaded counts, then is written down for the id once known; signed out after answering signed in is `ask`. Store: survives a reload, refuses malformed JSON and wrong types, hears another tab's `storage` event, works with storage blocked.
- [ ] Implement, run, commit: `feat(cast): remember whether the TV may have the viewer's account`.

### Task 3: The gate

**Files:** modify `src/lib/cast/castSender.ts`, `src/components/cast/castContext.ts`, `src/components/cast/CastLists.tsx`, `src/components/cast/useCastLists.ts`; tests beside each, and a new `CastLists.test.tsx`.

**Interfaces, produced:** `CastSender.forget(): void` (also on `CastApi`); `useCastLists(userId: string | null, share: boolean): void`.

- [ ] Tests first:
  - `castSender`: `forget` sends one `{ v: 1, type: 'forget' }` to a TV that takes it; to one that does not, a `null` token if one was sent, else nothing; the next connection sends no list or token from before; `signIn` and `sendLists` work again after it.
  - `CastLists`: with `ask`, `keep` and `wait` neither the token nor a list goes; with `share` both do; an answer withdrawn in another tab calls `forget` here; signing out does not.
  - `useCastLists`: a YouTube video counts as watched when this tab sent it, or when sharing and it is in the saved queue; a joiner's does not.
- [ ] Implement, run, commit: `feat(cast): nothing of the account goes to the TV without a yes`.

### Task 4: What the viewer sees

**Files:** create `src/components/cast/CastConsentDialog.tsx`; modify `src/pages/HlsPage.tsx`, `src/components/cast/CastPanel.tsx`, `src/components/layout/AccountsRow.tsx`, `src/cast-receiver/help/HelpPage.tsx`; tests beside each.

**Interfaces:** `CastConsentDialog({ signedIn, hasQueue, device, onAnswer(share: boolean), onCancel })`; `device` is null before the picker (title "Cast to a TV", buttons "Cast with my account" / "Cast without it") and the TV's name while casting (button "Use my account").

- [ ] Tests first:
  - Dialog: signed in with a queue it says "your Twitch sign-in, live follows and Catch up queue"; signed out, only "your Catch up queue"; Esc and Cancel answer nothing.
  - `HlsPage`: Cast with something to send opens the dialog and starts nothing; either button remembers and starts in the same click; Cancel starts nothing; with nothing to send, or an answer, Cast starts at once.
  - `CastPanel`: the line and its button for `share`; the offer for `ask` and `keep`; neither for `wait`, with nothing to send, or on a TV that does not play Twitch.
  - `AccountsRow`: a "Casting" entry only with an answer; "Ask me again" calls `askAgain`.
- [ ] Implement, run, commit: `feat(cast): the Cast button asks before the TV gets the viewer's account`.

### Task 5: Checks and papers

- [ ] `tsc -b`, `eslint .`, the whole suite, `npm run build`, `npm run build:cast`.
- [ ] In the browser: the dialog on `/hls-dash` at desktop width and 375 px, the Accounts entry, the help page.
- [ ] Update `CLAUDE.md` (the casting entries) and the spec's status. Review the whole diff with fresh eyes.
