CC ?= cc
CFLAGS ?= -std=c11 -O2 -Wall -Wextra -Wno-unused-parameter -DTGS_HOST
LDLIBS ?= -lm
SRC = $(wildcard src/*.c)
TESTS = $(wildcard tests/test_*.c)
BINS = $(patsubst tests/%.c,build/%,$(TESTS))

build/%: $(SRC) tests/%.c $(wildcard src/*.h)
	@mkdir -p build
	$(CC) $(CFLAGS) $(SRC) tests/$*.c -o $@ $(LDLIBS)

test: $(BINS)
	@for bin in $(BINS); do echo "== $$bin"; ./$$bin || exit 1; done

clean:
	rm -rf build

.PHONY: test clean
