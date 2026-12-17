These HEVC bitstreams are used only as decoder test input.

- `yuv420_x265_tiny_inter_8b.hevc` - 4:2:0 8-bit, 64x48, inter frames.
- `yuv420_x265_open_gop_8b.hevc` - 4:2:0 8-bit, 64x48, 12 frames, open GOP with a CRA picture and a RASL picture.
- `yuv420_x265_wpp_720p_8b.hevc` - 4:2:0 8-bit, 1280x720, 3 frames, single tile with wavefront parallel processing enabled.
- `yuv444_x265_intra_8b.hevc` - 4:4:4 8-bit, 64x64, intra frame.

They were generated locally from synthetic raw YUV input with x265 through
GStreamer; the encoder output is not covered by the encoder license.
