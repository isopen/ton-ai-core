# Telegram Web Engineering — virtualization

## 8. Chat virtualization

Main requirements:
- scrolling does not jump after media loads;
- history prepend preserves the visual anchor;
- new messages do not pull the user down while reading history;
- a user at the bottom edge keeps following new messages;
- scrollToMessage works for not-yet-mounted items;
- switching dialogs cancels stale actions.

Measurements:
- store by stable message key, not by index;
- track row height changes after loading an image,
  font, reaction, preview, or expanded text;
- account for container width;
- clear outdated measurements;
- separate DOM reads and writes;
- perform scroll correction after commit.

Do not treat any array length increase as prepend.

Do not mutate the VNode returned by renderItem.
Do not overwrite a user ref without composition.

For large lists, evaluate:
- prefix sums;
- binary search;
- incremental updates;
- Fenwick tree or another index only when measurably necessary.

Overscan must be bounded and account for scroll velocity,
item cost, and available memory.
