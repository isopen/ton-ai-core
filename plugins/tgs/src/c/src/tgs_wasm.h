#ifndef TGS_WASM_H
#define TGS_WASM_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

uint64_t tgs_abi_alloc(uint32_t len);
void tgs_abi_free(uint32_t ptr, uint32_t len);
uint64_t tgs_abi_err(void);
uint64_t tgs_abi_parse_json(uint32_t ptr, uint32_t len, uint32_t key_ptr, uint32_t key_len, uint8_t cache);
uint64_t tgs_abi_parse_binary(uint32_t ptr, uint32_t len, uint32_t key_ptr, uint32_t key_len, uint8_t lex, uint8_t cache);
uint64_t tgs_abi_measure(uint32_t ptr, uint32_t len);
uint32_t tgs_abi_render_new(uint32_t ptr, uint32_t len, uint32_t w, uint32_t h, uint32_t key_ptr, uint32_t key_len);
uint64_t tgs_abi_render(uint32_t handle, double frame, uint32_t w, uint32_t h);
uint64_t tgs_abi_render_straight(uint32_t handle, double frame, uint32_t w, uint32_t h);
uint32_t tgs_abi_render_straight_ptr(uint32_t handle, double frame, uint32_t w, uint32_t h);
double tgs_abi_render_in_frame(uint32_t handle);
double tgs_abi_render_out_frame(uint32_t handle);
uint32_t tgs_abi_render_frame_count(uint32_t handle);
void tgs_abi_render_drop(uint32_t handle);
uint64_t tgs_abi_debug_layers(uint32_t handle, double frame);
void tgs_abi_cache_off(uint32_t v);
void tgs_abi_cache_all_off(uint32_t v);
uint64_t tgs_abi_cache_stats(void);
void tgs_abi_set_draw_log(uint32_t v);
uint64_t tgs_abi_draw_log(void);
uint64_t tgs_abi_paint_dbg(void);
void tgs_abi_paint_dbg_clear(void);
void tgs_abi_probe(uint32_t v);
uint64_t tgs_abi_probe_dump(void);
void tgs_abi_skip_one(uint32_t v);
void tgs_abi_only_one(uint32_t v);
void tgs_abi_skip_draw(uint32_t v);
void tgs_abi_skip_fresh(uint32_t v);
void tgs_abi_skip_mark(uint32_t v);
void tgs_abi_skip_paint(uint32_t v);
void tgs_abi_skip_raster(uint32_t v);
void tgs_abi_skip_sink(uint32_t v);
void tgs_abi_skip_walk(uint32_t v);
void tgs_abi_prof_reset(void);
uint64_t tgs_abi_prof_stats(void);

#ifdef __cplusplus
}
#endif

#endif
