#include "../src/tgs.h"
#include <stdio.h>

static int failures = 0;

static void check(bool condition, const char *label)
{
    if (!condition) {
        failures++;
        printf("FAIL %s\n", label);
    }
}

static void test_buf(void)
{
    tgs_buf buf = {0};
    const char *a = "hello";
    const char *b = " world";
    check(tgs_buf_push(&buf, a, 5), "buf push a");
    check(tgs_buf_push(&buf, b, 6), "buf push b");
    check(buf.len == 11, "buf len");
    check(buf.data[0] == 'h' && buf.data[10] == 'd', "buf content");
    tgs_buf_free(&buf);
    check(buf.data == 0 && buf.len == 0, "buf freed");
}

static void test_arena(void)
{
    tgs_arena arena;
    tgs_arena_init(&arena, 64);
    char *copy = tgs_arena_strndup(&arena, "abcdef", 6);
    check(copy != 0, "arena strndup");
    check(copy[0] == 'a' && copy[5] == 'f' && copy[6] == 0, "arena strndup content");
    void *big = tgs_arena_alloc(&arena, 1024, 16);
    check(big != 0, "arena big");
    check(((size_t)big & 15) == 0, "arena alignment");
    tgs_arena_reset(&arena);
    void *again = tgs_arena_alloc(&arena, 8, 8);
    check(again != 0, "arena after reset");
    tgs_arena_destroy(&arena);
    check(arena.head == 0, "arena destroyed");
}

int main(void)
{
    test_buf();
    test_arena();
    printf(failures ? "base tests: %d failures\n" : "base tests: ok\n", failures);
    return failures ? 1 : 0;
}
