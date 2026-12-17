# Sessions

Each watched session gets its own Telegram status message (titled by session), its own event cursor, counters and idle timer — parallel sessions never mix. Selection per poll tick:

- `DUREVCODE_SESSION_IDS` (or legacy `DUREVCODE_SESSION_ID`) → exactly those sessions; a typo fails fast at startup;
- otherwise → up to `DUREVCODE_MAX_SESSIONS` latest sessions in `DUREVCODE_DIR`; new sessions attach automatically.

A session that the engine merely lists is not enough for a topic: auto-pick attaches a session only when it already has a topic binding, sits in a plain lane, is named explicitly, or was created after the last engine switch. Older unbound sessions stay untouched, so a switch cannot open a fresh topic for background work nobody asked to watch.

`DUREVCODE_MAX_SESSIONS` is a hard limit on the watched set, not just the pick window: every tick trims the watched set back to the limit (finalized sessions unload first, then stale-empty ones, then the least recently active; sessions that wait on the user — queued prompt, permission, question — or are mid-tick are never torn down). The session the user is actually interacting with is protected too: a recently landed prompt (5 minutes) or a just-finalized turn (2 minutes) keeps its watch slot even through long thinking silences and even outside the auto-pick window, so a conversation cannot fall silent mid-run just because other sessions bubbled up. A message in a known-but-unwatched topic rebinds the persisted session instead of spawning a new one, displacing nothing until the trim finds room; only truly unknown topics create sessions. A used-again topic rebinds its persisted session, and the trim evicts the least active watched session to restore the limit.
