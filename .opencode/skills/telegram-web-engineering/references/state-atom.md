# Telegram Web Engineering — state atom

## 6. State and subscriptions

Prefer normalized entities and narrow selectors.

Avoid:
- full app re-render when a single message updates;
- copying the entire history for a local change;
- creating new arrays and objects in selectors unnecessarily;
- a global event bus without ownership and cleanup;
- mixing server state and UI state.

Check:
- subscribe stability;
- snapshot comparison;
- race between render and subscribe;
- store/account switching;
- unsubscription on unmount;
- memo invalidation;
- closure freshness.

Do not add memoization on top of an incorrect data model.

## 7. Atom and custom reconciler

When changing Atom, verify the architectural invariants:

- componentInstance belongs to the component VNode;
- the result owner and the component instance are different relations;
- instance.vnode stores the render result;
- fragments have stable DOM boundaries;
- empty results have a correct anchor;
- the portal placeholder is separated from outer content;
- keyed reconciliation does not mix keys with indexes;
- unmount runs exactly once;
- refs receive proper release;
- effects run only for a successfully committed tree;
- a failed render leaves no subscriptions or resources;
- state updates after unmount do not trigger work;
- a context consumer is linked to the nearest Provider;
- a Provider does not notify all branches during render;
- an error boundary does not hide errors of its own fallback branch;
- Suspense does not resurrect stale resources.

When changing hooks:
- follow the call order;
- keep stable setter/dispatch;
- use correct dependency comparison;
- eliminate stale reducers and handlers;
- verify the cleanup → effect sequence.

Introduce reconciler changes with DOM and lifecycle tests.
Do not rely on a TypeScript check alone.
