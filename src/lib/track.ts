import type { Profile } from '../types.ts'

// Usage analytics: a handful of events sent to PostHog, keyed by the player's chess username.
// The key is a public project key (write-only), so it can live in the source.
const KEY = 'phc_w4Dax9sNzu3BqPJkgXYtgfkhmnUZP6b6PNrse9DmbG5j'
const ENDPOINT = 'https://eu.i.posthog.com/i/v0/e/'
/** Only the real site reports: not local development, and not somebody else's copy. */
const LIVE = typeof location !== 'undefined' && /(^|\.)hungqueen\.(com|pages\.dev)$/.test(location.hostname)

type Event = 'open' | 'import' | 'import_done' | 'puzzle'

/** Report an event for a player. Never waits and never throws; if it is blocked, the event is simply lost. */
export function track(event: Event, profile: Profile, props: Record<string, string | number | boolean> = {}) {
  if (!LIVE) return
  const who = { site: profile.site, username: profile.username }
  const body = JSON.stringify({
    api_key: KEY,
    event,
    distinct_id: `${profile.site}:${profile.username.toLowerCase()}`,
    properties: { ...who, ...props, $current_url: location.href, $set: who },
  })
  void fetch(ENDPOINT, { method: 'POST', body, keepalive: true, headers: { 'content-type': 'application/json' } }).catch(() => {})
}
