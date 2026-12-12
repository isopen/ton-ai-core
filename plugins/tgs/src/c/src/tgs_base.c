#include "tgs.h"

const char *tgs_status_string(tgs_status status)
{
    switch (status) {
    case TGS_OK: return "ok";
    case TGS_ERR_INVALID_JSON: return "Invalid TGS JSON";
    case TGS_ERR_NO_LAYERS: return "TGS has no layers";
    case TGS_ERR_ALLOC: return "allocation failed";
    case TGS_ERR_GZIP: return "invalid gzip payload";
    case TGS_ERR_LIMIT: return "limit exceeded";
    case TGS_ERR_UTF8: return "invalid utf-8";
    case TGS_ERR_INVALID_POINTER: return "pointer or length outside memory";
    case TGS_ERR_INVALID_ARGUMENT: return "invalid argument";
    }
    return "unknown error";
}

bool tgs_buf_reserve(tgs_buf *buf, size_t extra)
{
    size_t need = buf->len + extra;
    if (need <= buf->cap) return true;
    size_t cap = buf->cap ? buf->cap : 64;
    while (cap < need) cap *= 2;
    uint8_t *next = (uint8_t *)tgs_realloc_sized(buf->data, buf->cap, cap);
    if (!next) return false;
    buf->data = next;
    buf->cap = cap;
    return true;
}

bool tgs_buf_push(tgs_buf *buf, const void *src, size_t len)
{
    if (!tgs_buf_reserve(buf, len)) return false;
    if (len) tgs_memcpy(buf->data + buf->len, src, len);
    buf->len += len;
    return true;
}

void tgs_buf_free(tgs_buf *buf)
{
    if (buf->data) tgs_free(buf->data, buf->cap);
    buf->data = 0;
    buf->len = 0;
    buf->cap = 0;
}

struct tgs_arena_block {
    tgs_arena_block *next;
    size_t used;
    size_t cap;
};

static size_t arena_header(void)
{
    return (sizeof(tgs_arena_block) + 15) & ~(size_t)15;
}

static size_t arena_align(size_t value, size_t align)
{
    return (value + align - 1) & ~(align - 1);
}

void tgs_arena_init(tgs_arena *arena, size_t block_size)
{
    arena->head = 0;
    arena->block_size = block_size ? block_size : 4096;
}

void *tgs_arena_alloc(tgs_arena *arena, size_t size, size_t align)
{
    if (align == 0) align = 8;
    for (tgs_arena_block *block = arena->head; block; block = block->next) {
        size_t offset = arena_align(block->used, align);
        if (offset + size <= block->cap) {
            block->used = offset + size;
            return (unsigned char *)block + arena_header() + offset;
        }
    }
    size_t cap = arena->block_size;
    while (cap < size + align) cap *= 2;
    tgs_arena_block *next = (tgs_arena_block *)tgs_malloc(arena_header() + cap);
    if (!next) return 0;
    next->next = arena->head;
    next->used = arena_align(size, align);
    next->cap = cap;
    arena->head = next;
    return (unsigned char *)next + arena_header();
}

void *tgs_arena_zalloc(tgs_arena *arena, size_t size, size_t align)
{
    void *ptr = tgs_arena_alloc(arena, size, align);
    if (ptr) tgs_memset(ptr, 0, size);
    return ptr;
}

char *tgs_arena_strndup(tgs_arena *arena, const char *src, size_t len)
{
    char *out = (char *)tgs_arena_alloc(arena, len + 1, 1);
    if (!out) return 0;
    if (len) tgs_memcpy(out, src, len);
    out[len] = 0;
    return out;
}

size_t tgs_arena_block_count(const tgs_arena *arena)
{
    size_t n = 0;
    for (tgs_arena_block *block = arena ? arena->head : 0; block; block = block->next) n++;
    return n;
}

size_t tgs_arena_bytes(const tgs_arena *arena)
{
    size_t bytes = 0;
    for (tgs_arena_block *block = arena ? arena->head : 0; block; block = block->next) {
        bytes += arena_header() + block->cap;
    }
    return bytes;
}

void tgs_arena_reset(tgs_arena *arena)
{
    tgs_arena_block *block = arena->head;
    while (block) {
        block->used = 0;
        block = block->next;
    }
}

void tgs_arena_destroy(tgs_arena *arena)
{
    tgs_arena_block *block = arena->head;
    while (block) {
        tgs_arena_block *next = block->next;
        tgs_free(block, arena_header() + block->cap);
        block = next;
    }
    arena->head = 0;
}
