#include "tgs.h"

#ifdef TGS_HOST

#include <stdlib.h>
#include <string.h>

void *tgs_malloc(size_t size)
{
    return malloc(size ? size : 1);
}

void tgs_free(void *ptr, size_t size)
{
    (void)size;
    free(ptr);
}

void *tgs_realloc_sized(void *ptr, size_t old_size, size_t new_size)
{
    void *next = realloc(ptr, new_size ? new_size : 1);
    (void)old_size;
    return next;
}

void tgs_heap_stats(uint32_t out[8])
{
    if (out) {
        out[0] = 0;
        out[1] = 0;
        out[2] = 0;
        out[3] = 0;
        out[4] = 0;
        out[5] = 0;
        out[6] = 0;
        out[7] = 0;
    }
}

void tgs_heap_hist(uint32_t out[48])
{
    if (out) {
        for (size_t i = 0; i < 48; i++) out[i] = 0;
    }
}

void tgs_memset(void *dst, uint8_t value, size_t len)
{
    memset(dst, value, len);
}

void tgs_memcpy(void *dst, const void *src, size_t len)
{
    memcpy(dst, src, len);
}

void tgs_memmove(void *dst, const void *src, size_t len)
{
    memmove(dst, src, len);
}

#else

#define BLK_HDR 16u
#define BLK_USED 1u
#define BLK_MIN_PAYLOAD 16u
#define FREE_BINS 32

typedef struct {
    uint32_t size;
    uint32_t prev_size;
} tgs_block;

typedef struct {
    uint32_t next;
    uint32_t prev;
} tgs_bin_link;

static unsigned char *heap_base = 0;
static unsigned char *heap_top = 0;
static unsigned char *heap_end = 0;
static uint32_t heap_last_size = 0;
static uint32_t free_bins[FREE_BINS];
static uint32_t heap_alloc_calls = 0;
static uint32_t heap_scan_steps = 0;
static size_t heap_live_bytes = 0;
static size_t heap_peak_bytes = 0;

static size_t align_up(size_t value, size_t align)
{
    return (value + (align - 1)) & ~(align - 1);
}

static tgs_block *block_at(unsigned char *p)
{
    return (tgs_block *)p;
}

static size_t block_size(const tgs_block *b)
{
    return (size_t)(b->size & ~BLK_USED);
}

static bool block_used(const tgs_block *b)
{
    return (b->size & BLK_USED) != 0;
}

static tgs_bin_link *block_link(tgs_block *b)
{
    return (tgs_bin_link *)((unsigned char *)b + BLK_HDR);
}

static unsigned bin_index(size_t size)
{
    unsigned idx = 0;
    size >>= 4;
    while (size > 1) {
        size >>= 1;
        idx++;
    }
    return idx < FREE_BINS ? idx : FREE_BINS - 1;
}

static void bin_insert(tgs_block *b)
{
    unsigned idx = bin_index(block_size(b));
    tgs_bin_link *link = block_link(b);
    link->prev = 0;
    link->next = free_bins[idx];
    if (link->next) block_link(block_at((unsigned char *)(size_t)link->next))->prev = (uint32_t)(size_t)b;
    free_bins[idx] = (uint32_t)(size_t)b;
}

static void bin_remove(tgs_block *b)
{
    unsigned idx = bin_index(block_size(b));
    tgs_bin_link *link = block_link(b);
    if (link->prev) {
        block_link(block_at((unsigned char *)(size_t)link->prev))->next = link->next;
    } else {
        free_bins[idx] = link->next;
    }
    if (link->next) {
        block_link(block_at((unsigned char *)(size_t)link->next))->prev = link->prev;
    }
}

static tgs_block *find_free(size_t size)
{
    unsigned start = bin_index(size);
    for (unsigned i = start; i < FREE_BINS; i++) {
        uint32_t cur = free_bins[i];
        while (cur) {
            heap_scan_steps++;
            tgs_block *b = block_at((unsigned char *)(size_t)cur);
            if (block_size(b) >= size) return b;
            cur = block_link(b)->next;
        }
    }
    return 0;
}

static bool heap_ensure(size_t bytes)
{
    if (heap_base == 0) {
        heap_base = (unsigned char *)((size_t)__builtin_wasm_memory_size(0) * 65536);
        heap_top = heap_base;
        heap_end = heap_base;
    }
    size_t needed = (size_t)(heap_top - heap_base) + bytes;
    size_t have = (size_t)(heap_end - heap_base);
    if (needed <= have) return true;
    size_t pages = (needed - have + 65535) / 65536;
    if ((size_t)__builtin_wasm_memory_grow(0, (int)pages) == (size_t)-1) return false;
    heap_end += pages * 65536;
    return true;
}

static void block_split(tgs_block *b, size_t size)
{
    size_t total = block_size(b);
    if (total < size + BLK_HDR + BLK_MIN_PAYLOAD) return;
    tgs_block *tail = block_at((unsigned char *)b + BLK_HDR + size);
    tail->size = (uint32_t)(total - size - BLK_HDR);
    tail->prev_size = (uint32_t)size;
    b->size = (uint32_t)size;
    unsigned char *after = (unsigned char *)tail + BLK_HDR + block_size(tail);
    if (after < heap_top) block_at(after)->prev_size = tail->size;
    else heap_last_size = tail->size;
    bin_insert(tail);
}

void *tgs_malloc(size_t size)
{
    heap_alloc_calls++;
    if (size == 0) size = 1;
    if (size > SIZE_MAX - 15) return 0;
    size = align_up(size, 16);
    tgs_block *b = find_free(size);
    if (b) {
        bin_remove(b);
        size_t total = block_size(b);
        if (total >= size + BLK_HDR + BLK_MIN_PAYLOAD) {
            block_split(b, size);
        } else {
            size = total;
        }
        b->size = (uint32_t)size | BLK_USED;
        heap_live_bytes += size;
        if (heap_live_bytes > heap_peak_bytes) heap_peak_bytes = heap_live_bytes;
        return (unsigned char *)b + BLK_HDR;
    }
    if (!heap_ensure(BLK_HDR + size)) return 0;
    b = block_at(heap_top);
    b->size = (uint32_t)size | BLK_USED;
    b->prev_size = heap_last_size;
    heap_top += BLK_HDR + size;
    heap_last_size = (uint32_t)size;
    heap_live_bytes += size;
    if (heap_live_bytes > heap_peak_bytes) heap_peak_bytes = heap_live_bytes;
    return (unsigned char *)b + BLK_HDR;
}

void tgs_free(void *ptr, size_t size)
{
    (void)size;
    if (!ptr) return;
    tgs_block *b = block_at((unsigned char *)ptr - BLK_HDR);
    b->size &= ~BLK_USED;
    heap_live_bytes -= block_size(b);
    unsigned char *next_p = (unsigned char *)b + BLK_HDR + block_size(b);
    if (next_p < heap_top) {
        tgs_block *n = block_at(next_p);
        if (!block_used(n)) {
            bin_remove(n);
            b->size = (uint32_t)(block_size(b) + BLK_HDR + block_size(n));
        }
    }
    if (b->prev_size) {
        tgs_block *p = block_at((unsigned char *)b - b->prev_size - BLK_HDR);
        if (!block_used(p)) {
            bin_remove(p);
            p->size = (uint32_t)(block_size(p) + BLK_HDR + block_size(b));
            b = p;
        }
    }
    unsigned char *after = (unsigned char *)b + BLK_HDR + block_size(b);
    if (after < heap_top) block_at(after)->prev_size = b->size;
    else heap_last_size = b->size;
    bin_insert(b);
}

void *tgs_realloc_sized(void *ptr, size_t old_size, size_t new_size)
{
    void *next = tgs_malloc(new_size);
    if (!next) return 0;
    size_t copy = old_size < new_size ? old_size : new_size;
    if (ptr && copy) tgs_memcpy(next, ptr, copy);
    tgs_free(ptr, old_size);
    return next;
}

void tgs_heap_stats(uint32_t out[8])
{
    if (!out) return;
    uint32_t blocks = 0;
    uint32_t free_blocks = 0;
    size_t free_bytes = 0;
    size_t largest = 0;
    unsigned char *p = heap_base;
    while (p && p < heap_top) {
        tgs_block *b = block_at(p);
        size_t sz = block_size(b);
        blocks++;
        if (!block_used(b)) {
            free_blocks++;
            free_bytes += sz;
            if (sz > largest) largest = sz;
        }
        p += BLK_HDR + sz;
    }
    out[0] = heap_scan_steps;
    out[1] = heap_alloc_calls;
    out[2] = blocks;
    out[3] = free_blocks;
    out[4] = (uint32_t)(free_bytes >> 10);
    out[5] = (uint32_t)(largest >> 10);
    out[6] = (uint32_t)(heap_live_bytes >> 10);
    out[7] = (uint32_t)(heap_peak_bytes >> 10);
}

void tgs_heap_hist(uint32_t out[48])
{
    if (!out) return;
    for (size_t i = 0; i < 48; i++) out[i] = 0;
    unsigned char *p = heap_base;
    while (p && p < heap_top) {
        tgs_block *b = block_at(p);
        size_t sz = block_size(b);
        if (block_used(b)) {
            unsigned cls = 0;
            size_t t = sz;
            while (t > 1) {
                t >>= 1;
                cls++;
            }
            if (cls > 23) cls = 23;
            out[cls * 2]++;
            out[cls * 2 + 1] += (uint32_t)(sz >> 10);
        }
        p += BLK_HDR + sz;
    }
}

void tgs_memset(void *dst, uint8_t value, size_t len)
{
    __builtin_memset(dst, value, len);
}

void tgs_memcpy(void *dst, const void *src, size_t len)
{
    __builtin_memcpy(dst, src, len);
}

void tgs_memmove(void *dst, const void *src, size_t len)
{
    __builtin_memmove(dst, src, len);
}

void *memset(void *dst, int c, size_t n)
{
    tgs_memset(dst, (uint8_t)c, n);
    return dst;
}

void *memcpy(void *dst, const void *src, size_t n)
{
    tgs_memcpy(dst, src, n);
    return dst;
}

void *memmove(void *dst, const void *src, size_t n)
{
    tgs_memmove(dst, src, n);
    return dst;
}

#endif
