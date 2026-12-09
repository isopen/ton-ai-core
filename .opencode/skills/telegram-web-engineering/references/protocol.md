# Telegram Web Engineering — protocol

## 4. Telegram API and authorization

First establish the protocol in use:
- MTProto;
- TDLib;
- custom backend;
- another adapter.

The Bot API is not a replacement for the user API for a full-featured client.

Check:
- sign-in for the scenarios supported by the project;
- 2FA and authorization state transitions;
- session recovery and expiration;
- account switching;
- migration between DCs, if it is the responsibility of the chosen layer;
- cancellation of operations on logout;
- correct handling of network errors;
- rate limits and FLOOD_WAIT.

Do not implement custom cryptography when a proven library is available.
Do not weaken protection for debugging convenience.
Do not bypass service limits and do not create uncontrolled retries.

Telegram identifiers:
- do not unconditionally convert to JavaScript Number;
- preserve precision according to the types of the library in use;
- keep in mind that a message ID is not a universally global key;
- a message key must account for the account and peer.

Do not log:
- session/auth keys;
- login codes;
- 2FA password;
- private message content by default;
- signed URLs and secret access parameters.

## 5. Message synchronization

Correctness of updates is more important than visual smoothness.

Check:
- initial state and reconnect;
- update ordering;
- deduplication;
- gap detection;
- difference recovery according to the chosen API;
- edit/delete;
- read state and unread counters;
- reactions;
- pinned messages;
- replies, threads, and topics, if supported;
- membership and permission changes.

Do not mix user, channel, and other update mechanisms
if the protocol requires different synchronization states.

Optimistic send must have:
- stable local identity;
- pending/sent/failed display;
- mapping to the server-side message;
- duplication protection;
- controlled retry;
- position preservation in the list.

For pagination, account for:
- duplicate pages;
- concurrent requests;
- stale responses after switching dialogs;
- partially overlapping ranges;
- prepend and append;
- messages that arrived between history requests.

Do not sort history solely by the client's local clock.
