# Telegram Web Engineering — ux security performance

## 12. Web UX and accessibility

Check:
- keyboard navigation;
- focus management;
- focus return after closing a modal;
- accessible element names;
- IME composition;
- correct Enter/Shift+Enter submission;
- mobile viewport and on-screen keyboard;
- touch/pointer interactions;
- drag-and-drop and paste;
- reduced motion;
- contrast;
- RTL and Unicode;
- text selection and copying.

Do not break accessibility for virtualization.

For rich text:
- use Telegram entities;
- respect the offset format defined by the API;
- do not treat Unicode code points, UTF-16 offsets, and grapheme clusters
  as interchangeable;
- do not insert untrusted HTML directly.

## 13. Security

Check:
- XSS in messages, preview, names, and filenames;
- dangerous URL schemes;
- HTML/SVG and external resources;
- CSP;
- access to session data;
- account isolation;
- storage migrations;
- unbounded decompression;
- overly deep trees and recursion;
- large canvas sizes;
- excessive expansion of repeaters or other structures.

Do not make private Telegram files public for the sake of CDN.

Do not claim that client-side storage encryption solves XSS
if the key is available to the same application.

Define the allowed Service Worker cache scope:
do not store authorization responses and private RPCs without control.

## 14. Performance

Baseline first, then the change, then re-measurement.

Measure the applicable metrics:
- time to first dialog list;
- chat open time;
- time to first media/frame;
- p50/p95 render/decode;
- input latency;
- long tasks;
- dropped frames;
- cache hit/miss;
- network requests and bytes;
- number of active players;
- heap and resources after mount/unmount cycles.

Scenarios:
- cold and warm cache;
- low-end device;
- slow network;
- long history;
- many repeated custom emoji;
- fast scrolling;
- reconnect;
- account switch;
- logout during loading.

Do not invent speedup percentages.
Do not use a desktop-only benchmark as proof of speed on mobile.
