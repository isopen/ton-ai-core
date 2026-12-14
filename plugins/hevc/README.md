# @ton-ai/hevc

HEVC / H.265 decoder plugin. The decoding core is a pure-Rust crate compiled to
WebAssembly; the TypeScript layer loads the module and exposes a small frame
API. No C toolchain, no ffmpeg, no third-party media runtime.

## Build

```bash
npm run wasm -w @ton-ai/hevc   # cargo build --release --target wasm32-unknown-unknown
npm run build -w @ton-ai/hevc  # tsc + copy the wasm into dist
```

The wasm binary is `src/rust/wasm/hevc_wasm.wasm` (~400 KB) and is checked in,
like the other wasm plugins.

## Use

```ts
import { initHevcWasm, HevcVideoDecoder } from '@ton-ai/hevc';

await initHevcWasm(wasmBinary);
const dec = HevcVideoDecoder.create()!;
dec.pushAnnexB(hevcStream);      // or dec.pushLengthPrefixed(mp4Sample)
dec.flush();
for (let frame = dec.next(); frame; frame = dec.next()) {
    // frame.width, frame.height, frame.rgba
}
dec.free();
```

Input is NAL data: a whole Annex B stream, a single NAL without a start code,
or length-prefixed NAL units (the MP4 sample layout). Output is RGBA8 in
display order, cropped to the display window, BT.709 limited range.

## Limits

- No MP4 demuxing yet: feed the video track's length-prefixed samples.
- No PTS / timing yet: frames come out in display order only.
- No audio: the audio track still belongs to the regular media pipeline.
- Decoding is software: real-time at story sizes is expected but not yet
  measured on real 4:2:0 content.

## Tests

```bash
cd plugins/hevc/src/rust && cargo test --release
npx jest plugins/hevc/tests
```
