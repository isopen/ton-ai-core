#ifndef TGS_CELLS_H
#define TGS_CELLS_H

#include "tgs.h"

#define TGS_CELLS_PIX_B 8
#define TGS_CELLS_ONE (1 << TGS_CELLS_PIX_B)
#define TGS_CELLS_ONE_SCALE ((float)TGS_CELLS_ONE)

typedef struct TgsCellsRaster TgsCellsRaster;

typedef void (*TgsCellsRowFn)(void *user, size_t y, size_t x0, const uint8_t *row, size_t len);
typedef void (*TgsCellsSpanFn)(void *user, size_t y, size_t x0, size_t len, uint8_t cv);

typedef struct {
    TgsCellsRowFn row;
    TgsCellsSpanFn span;
} TgsCellsRowSink;

TgsCellsRaster *tgs_cells_raster_new(void);
void tgs_cells_raster_free(TgsCellsRaster *r);
void tgs_cells_raster_ensure(TgsCellsRaster *r, size_t w, size_t h);
int32_t tgs_cells_snap_coord(float v, float hi);
void tgs_cells_raster_draw_line_snapped(TgsCellsRaster *r, int32_t x0, int32_t y0, int32_t x1, int32_t y1);
void tgs_cells_raster_sweep_rows(TgsCellsRaster *r, bool even_odd, TgsCellsRowFn f, void *user);
void tgs_cells_raster_sweep_rows_sink(TgsCellsRaster *r, bool even_odd, const TgsCellsRowSink *sink, void *user);
void tgs_cells_raster_sweep_rows_bits(TgsCellsRaster *r, bool even_odd, TgsCellsRowFn f, void *user);
void tgs_cells_raster_sweep_rows_bits_sink(TgsCellsRaster *r, bool even_odd, const TgsCellsRowSink *sink, void *user);
void tgs_cells_raster_sweep_spans(TgsCellsRaster *r, bool even_odd, TgsCellsSpanFn f, void *user);

#endif
