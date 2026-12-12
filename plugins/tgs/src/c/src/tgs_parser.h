#ifndef TGS_PARSER_H
#define TGS_PARSER_H

#include "tgs_json.h"
#include "tgs_types.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
    const char *key;
    size_t key_len;
    bool cache;
} TgsParserOptions;

typedef struct TgsParserModel TgsParserModel;

TgsParserModel *tgs_parser_parse(const char *json, size_t len, const TgsParserOptions *options);
TgsParserModel *tgs_parser_parse_shared(const char *json, size_t len, const TgsParserOptions *options);
TgsParserModel *tgs_parser_model_retain(TgsParserModel *model);
const TgsTypesAnimation *tgs_parser_model_animation(const TgsParserModel *model);
void tgs_parser_model_free(TgsParserModel *model);
bool tgs_parser_parse_lex(const char *json, size_t len, const TgsParserOptions *options);
bool tgs_parser_parts(const char *json, size_t len, double out[4]);
TgsParserModel *tgs_parser_load(const uint8_t *data, size_t len);
void tgs_parser_configure_model_cache_size(double size);
size_t tgs_parser_layer_info(const TgsTypesAnimation *anim, TgsTypesLayerInfo *out, size_t cap);
double tgs_parser_frame_at_pos(const TgsTypesAnimation *anim, double pos);

TgsJsonStr tgs_parser_shape_type_name(tgs_arena *arena, const TgsJsonValue *ty);
TgsTypesLayerType tgs_parser_layer_type_of(tgs_arena *arena, const TgsJsonValue *ty);
TgsTypesMask tgs_parser_parse_mask(tgs_arena *arena, TgsJsonValue *m);
bool tgs_parser_parse_text(tgs_arena *arena, const TgsJsonValue *t, TgsTypesText *out);
bool tgs_parser_parse_shape(tgs_arena *arena, TgsJsonValue *s, TgsTypesShape *out);
bool tgs_parser_parse_layer(tgs_arena *arena, TgsJsonValue *l, TgsTypesLayer *out);
bool tgs_parser_parse_asset(tgs_arena *arena, TgsJsonValue *a, TgsTypesAsset *out);
bool tgs_parser_parse_markers(tgs_arena *arena, const TgsJsonValue *markers, TgsTypesMarker **out,
                              size_t *out_len);
bool tgs_parser_build_animation(tgs_arena *arena, TgsJsonValue *data, TgsTypesAnimation *out);

#ifdef __cplusplus
}
#endif

#endif
