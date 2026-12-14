These HEVC bitstreams come from the test fixtures of the `rusty_h265` crate
(Apache-2.0, https://github.com/Remade-With-Rust/rusty_h265) and are used only
as decoder test input.

- `mono400_x265_tiny_inter_8b.hevc` - 4:0:0 8-bit, inter frames.
- `yuv444_x265_intra_8b.hevc` - 4:4:4 8-bit, intra frame.

They were encoded with x265; encoder output is not covered by the encoder's
license.
