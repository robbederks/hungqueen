import type { PostHog } from 'posthog-js'
import type { Profile } from '../types.ts'

// Usage analytics with PostHog: page views and clicks from its script, plus a few events of our own,
// all tied to the player's chess username. The key is a public project key, so it can live in the source.
const KEY = 'phc_w4Dax9sNzu3BqPJkgXYtgfkhmnUZP6b6PNrse9DmbG5j'
/** Only the real site reports: not local development, and not somebody else's copy. */
const LIVE = typeof location !== 'undefined' && /(^|\.)hungqueen\.(com|pages\.dev)$/.test(location.hostname)

let loading: Promise<PostHog> | null = null
let identified = ''

/** Load the PostHog script, once, as a separate chunk so the app does not wait for it. */
function client(): Promise<PostHog> | null {
  if (!LIVE) return null
  loading ??= import('posthog-js').then(({ default: posthog }) => {
    posthog.init(KEY, {
      api_host: 'https://eu.i.posthog.com',
      defaults: '2026-08-30',
      // The app's pages are hash routes (#/train, #/insights): keep the hash and count each as a page view.
      disable_capture_url_hashes: false,
      capture_pageview: { path: true, hash: true },
      // No cookies: one site, one browser, local storage is enough.
      persistence: 'localStorage',
      // Clicks on the board are moves, not navigation; they would only be noise.
      autocapture: { css_selector_ignorelist: ['.board', '.ph-no-autocapture', '[data-ph-no-autocapture]'] },
    })
    return posthog
  })
  return loading
}

/** Start counting page views. Called once at startup. */
export function startAnalytics() {
  client()?.catch(() => {})
}

type Event = 'open' | 'import' | 'import_done' | 'puzzle'

/** Report an event for a player. Never waits and never throws; if it is blocked, the event is simply lost. */
export function track(event: Event, profile: Profile, props: Record<string, string | number | boolean> = {}) {
  client()
    ?.then((posthog) => {
      const who = { site: profile.site, username: profile.username }
      const id = `${profile.site}:${profile.username.toLowerCase()}`
      // A different player in the same browser is a different person, not a rename.
      if (identified && identified !== id) posthog.reset()
      if (identified !== id) posthog.identify(id, who)
      identified = id
      posthog.capture(event, { ...who, ...props })
    })
    .catch(() => {})
}
