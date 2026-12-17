# @ton-ai/hevc

HEVC / H.265 decoder plugin. The decoding core is an in-tree pure-Rust
implementation compiled to WebAssembly; the TypeScript layer loads the module
and exposes a small frame API plus MP4 demuxing and streaming playback. No C
toolchain, no ffmpeg, no third-party decoder dependencies.

## Build

```bash
npm run wasm -w @ton-ai/hevc   # cargo build --release --target wasm32-unknown-unknown
npm run build -w @ton-ai/hevc  # tsc + copy the wasm into dist
```

The wasm binary is `src/rust/wasm/hevc_wasm.wasm` (~296 KB stripped, ~109 KB
gzip) and is built locally, like the other wasm plugins.

## Features

- HEVC Main, Main 10, Main 12 and Range Extension core decoding;
- 8/10/12-bit samples, 4:2:0, 4:2:2, 4:4:4 and monochrome;
- CABAC, transform trees, scaling lists, intra and inter prediction, WPP,
  tile scan, multi-slice streams, deblocking and SAO;
- RGBA8 output in display order (POC reordering), cropped to the conformance
  window, BT.709 limited range;
- MP4 sample demuxing, fragmented MP4 streaming and timeline playback in TS.

## Use

```ts
import { initHevcWasm, HevcVideoDecoder, HevcPlayback } from '@ton-ai/hevc';

await initHevcWasm(wasmBinary);
const dec = HevcVideoDecoder.create()!;
dec.pushAnnexB(hevcStream);      // or dec.pushLengthPrefixed(mp4Sample)
dec.flush();
for (let frame = dec.next(); frame; frame = dec.next()) {
    // frame.width, frame.height, frame.rgba
}
dec.free();

const playback = HevcPlayback.create(mp4Bytes);
const frame = playback?.frameAt(1000);
```

Input is NAL data: a whole Annex B stream, a single NAL without a start code,
or length-prefixed NAL units (the MP4 sample layout). `HevcPlayback` handles
MP4 demuxing and PTS.

## Limits

- No audio: the audio track still belongs to the regular media pipeline.
- Decoding is software-based. With cross-origin isolation (`crossOriginIsolated`
  and COOP/COEP headers) and the optional threaded wasm build
  (`wasm/hevc_threads.wasm`), single-slice WPP streams decode CTU rows across a
  small worker pool; other streams and non-isolated contexts stay single-threaded.

## Tests

```bash
cd plugins/hevc/src/rust && cargo test --release
npx jest plugins/hevc/tests
```
