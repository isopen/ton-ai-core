#ifndef TGS_H
#define TGS_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef enum {
    TGS_OK = 0,
    TGS_ERR_INVALID_JSON,
    TGS_ERR_NO_LAYERS,
    TGS_ERR_ALLOC,
    TGS_ERR_GZIP,
    TGS_ERR_LIMIT,
    TGS_ERR_UTF8,
    TGS_ERR_INVALID_POINTER,
    TGS_ERR_INVALID_ARGUMENT,
} tgs_status;

const char *tgs_status_string(tgs_status status);

void *tgs_malloc(size_t size);
void tgs_free(void *ptr, size_t size);
void *tgs_realloc_sized(void *ptr, size_t old_size, size_t new_size);
void tgs_heap_stats(uint32_t out[8]);

void tgs_heap_hist(uint32_t out[48]);

void tgs_memset(void *dst, uint8_t value, size_t len);
void tgs_memcpy(void *dst, const void *src, size_t len);
void tgs_memmove(void *dst, const void *src, size_t len);

typedef struct {
    const char *ptr;
    size_t len;
} tgs_str;

typedef struct {
    uint8_t *data;
    size_t len;
    size_t cap;
} tgs_buf;

bool tgs_buf_reserve(tgs_buf *buf, size_t extra);
bool tgs_buf_push(tgs_buf *buf, const void *src, size_t len);
void tgs_buf_free(tgs_buf *buf);

typedef struct tgs_arena_block tgs_arena_block;

typedef struct {
    tgs_arena_block *head;
    size_t block_size;
} tgs_arena;

void tgs_arena_init(tgs_arena *arena, size_t block_size);
void *tgs_arena_alloc(tgs_arena *arena, size_t size, size_t align);
void *tgs_arena_zalloc(tgs_arena *arena, size_t size, size_t align);
char *tgs_arena_strndup(tgs_arena *arena, const char *src, size_t len);
void tgs_arena_reset(tgs_arena *arena);
size_t tgs_arena_block_count(const tgs_arena *arena);
size_t tgs_arena_bytes(const tgs_arena *arena);
void tgs_arena_destroy(tgs_arena *arena);

#ifdef __cplusplus
}
#endif

#endif
