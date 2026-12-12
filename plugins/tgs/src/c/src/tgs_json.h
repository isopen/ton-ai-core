#ifndef TGS_JSON_H
#define TGS_JSON_H

#include "tgs.h"

typedef double TgsJsonNumber;

typedef struct {
    const char *ptr;
    size_t len;
} TgsJsonStr;

typedef enum {
    TGS_JSON_NUMS_1 = 1,
    TGS_JSON_NUMS_2 = 2,
    TGS_JSON_NUMS_3 = 3
} TgsJsonNumsKind;

typedef struct {
    TgsJsonNumsKind kind;
    double v[3];
} TgsJsonNums;

typedef enum {
    TGS_JSON_NULL = 0,
    TGS_JSON_BOOL,
    TGS_JSON_NUMBER,
    TGS_JSON_STRING,
    TGS_JSON_ARRAY,
    TGS_JSON_NUMS,
    TGS_JSON_OBJECT
} TgsJsonKind;

typedef struct TgsJsonValue TgsJsonValue;

typedef struct {
    TgsJsonStr key;
    TgsJsonValue *value;
} TgsJsonEntry;

typedef struct {
    TgsJsonEntry *entries;
    size_t len;
    size_t cap;
} TgsJsonMap;

typedef struct {
    TgsJsonValue **items;
    size_t len;
    size_t cap;
} TgsJsonArray;

struct TgsJsonValue {
    TgsJsonKind kind;
    union {
        bool boolean;
        double number;
        TgsJsonStr string;
        TgsJsonArray array;
        TgsJsonNums nums;
        TgsJsonMap object;
    } data;
};

typedef struct {
    const char *s;
    size_t len;
    size_t i;
    size_t nodes;
    tgs_arena *arena;
} TgsJsonLexer;

TgsJsonStr tgs_json_str(const char *s, size_t len);
TgsJsonStr tgs_json_str_copy(tgs_arena *arena, const char *s, size_t len);
bool tgs_json_str_eq(TgsJsonStr a, TgsJsonStr b);
bool tgs_json_str_eq_bytes(TgsJsonStr a, const char *s, size_t len);

TgsJsonNums tgs_json_nums1(double a);
TgsJsonNums tgs_json_nums2(double a, double b);
TgsJsonNums tgs_json_nums3(double a, double b, double c);
size_t tgs_json_nums_len(const TgsJsonNums *nums);
bool tgs_json_nums_is_empty(const TgsJsonNums *nums);
bool tgs_json_nums_get(const TgsJsonNums *nums, size_t i, double *out);
bool tgs_json_nums_first(const TgsJsonNums *nums, double *out);

TgsJsonValue *tgs_json_value_new(tgs_arena *arena, TgsJsonKind kind);
TgsJsonValue *tgs_json_value_null(tgs_arena *arena);
TgsJsonValue *tgs_json_value_bool(tgs_arena *arena, bool b);
TgsJsonValue *tgs_json_value_number(tgs_arena *arena, double n);
TgsJsonValue *tgs_json_value_string(tgs_arena *arena, TgsJsonStr s);
TgsJsonValue *tgs_json_value_array(tgs_arena *arena);
TgsJsonValue *tgs_json_value_nums(tgs_arena *arena, TgsJsonNums nums);
TgsJsonValue *tgs_json_value_object(tgs_arena *arena);

bool tgs_json_array_push(tgs_arena *arena, TgsJsonArray *array, TgsJsonValue *item);
bool tgs_json_map_push(tgs_arena *arena, TgsJsonMap *map, TgsJsonStr key, TgsJsonValue *value);
bool tgs_json_map_insert(tgs_arena *arena, TgsJsonMap *map, TgsJsonStr key, TgsJsonValue *value);
TgsJsonValue *tgs_json_map_get(const TgsJsonMap *map, TgsJsonStr key);
TgsJsonValue *tgs_json_map_get_mut(TgsJsonMap *map, TgsJsonStr key);
TgsJsonValue *tgs_json_map_take(tgs_arena *arena, TgsJsonMap *map, TgsJsonStr key);

bool tgs_json_is_null(const TgsJsonValue *v);
bool tgs_json_is_object(const TgsJsonValue *v);
bool tgs_json_is_array(const TgsJsonValue *v);
bool tgs_json_is_nums(const TgsJsonValue *v);
const TgsJsonNums *tgs_json_as_nums(const TgsJsonValue *v);
bool tgs_json_arr_len(const TgsJsonValue *v, size_t *out);
bool tgs_json_arr_at(const TgsJsonValue *v, size_t i, double *out);
bool tgs_json_arr_first_num(const TgsJsonValue *v, double *out);
bool tgs_json_is_num_array(const TgsJsonValue *v);
bool tgs_json_is_number(const TgsJsonValue *v);
bool tgs_json_is_string(const TgsJsonValue *v);
bool tgs_json_as_f64(const TgsJsonValue *v, double *out);
const TgsJsonArray *tgs_json_as_array(const TgsJsonValue *v);
TgsJsonArray *tgs_json_as_array_mut(TgsJsonValue *v);
bool tgs_json_as_str(const TgsJsonValue *v, TgsJsonStr *out);
const TgsJsonValue *tgs_json_get(const TgsJsonValue *v, TgsJsonStr key);
TgsJsonValue *tgs_json_get_mut(TgsJsonValue *v, TgsJsonStr key);
TgsJsonValue *tgs_json_take(tgs_arena *arena, TgsJsonValue *v, TgsJsonStr key);
const TgsJsonMap *tgs_json_as_object(const TgsJsonValue *v);
TgsJsonMap *tgs_json_as_object_mut(TgsJsonValue *v);

TgsJsonValue *tgs_json_jn(tgs_arena *arena, double n);
TgsJsonValue *tgs_json_js(tgs_arena *arena, TgsJsonStr s);
TgsJsonValue *tgs_json_jarr(tgs_arena *arena);
TgsJsonValue *tgs_json_jobj(tgs_arena *arena, const TgsJsonEntry *entries, size_t len);

bool tgs_json_value_eq(const TgsJsonValue *a, const TgsJsonValue *b);
bool tgs_json_eq(const TgsJsonValue *a, const TgsJsonValue *b);

bool tgs_json_write_number(tgs_buf *out, double n);
bool tgs_json_write_string(tgs_buf *out, TgsJsonStr s);
bool tgs_json_write_value(tgs_buf *out, const TgsJsonValue *v);
bool tgs_json_to_string(tgs_buf *out, const TgsJsonValue *v);

void tgs_json_lexer_init(TgsJsonLexer *lexer, const char *json, size_t len, tgs_arena *arena);
bool tgs_json_parse(const char *json, size_t len, tgs_arena *arena, TgsJsonValue **out);
int tgs_json_lexer_peek_byte(TgsJsonLexer *lexer);
bool tgs_json_lexer_eat(TgsJsonLexer *lexer, uint8_t c);
bool tgs_json_lexer_expect(TgsJsonLexer *lexer, uint8_t c);
bool tgs_json_lexer_key(TgsJsonLexer *lexer, TgsJsonStr *out);
bool tgs_json_lexer_value(TgsJsonLexer *lexer, size_t depth, TgsJsonValue **out);
bool tgs_json_lexer_enter(TgsJsonLexer *lexer, size_t depth);
size_t tgs_json_lexer_pos(const TgsJsonLexer *lexer);
void tgs_json_lexer_seek(TgsJsonLexer *lexer, size_t pos);
bool tgs_json_lexer_finish(TgsJsonLexer *lexer);
bool tgs_json_lexer_skip_value(TgsJsonLexer *lexer, size_t depth);

#endif
