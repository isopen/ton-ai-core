#ifndef TGS_INFLATE_H
#define TGS_INFLATE_H

#include "tgs.h"

#ifdef __cplusplus
extern "C" {
#endif

enum {
    TGS_INFLATE_MAX_PAYLOAD = 16 * 1024 * 1024
};

typedef enum {
    TGS_INFLATE_OK = 0,
    TGS_INFLATE_ERR_DECOMPRESSION,
    TGS_INFLATE_ERR_LIMIT,
    TGS_INFLATE_ERR_ALLOC,
    TGS_INFLATE_ERR_INVALID_ARGUMENT
} tgs_inflate_status;

uint32_t tgs_inflate_crc32(const uint8_t *data, size_t len);

bool tgs_inflate_deflate(const uint8_t *data, size_t len, tgs_buf *out, size_t *end_bit_pos);

tgs_inflate_status tgs_inflate_tgs(const uint8_t *data, size_t len, tgs_buf *out);

#ifdef __cplusplus
}
#endif

#endif
