.PHONY: build build-core build-plugins build-agents clean build-% rebuild-% rebuild-quick-% rebuild-all-% rebuild-gram-browser-wasm test-crypton-asan test-tgs-miri bench-tgs install

install:
	npm install --no-audit --no-fund --prefer-offline

build: build-core build-plugins

build-core:
	npm run build -w @ton-ai/core

build-plugins:
	@for pkg in plugins/*/package.json; do \
		name=$$(node -p "require('./$$pkg').name"); \
		node -e "const p=require('./$$pkg'); if(p.scripts?.build) process.exit(0); else process.exit(1)" && \
		echo "Building $$name..." && npm run build -w "$$name" || true; \
	done

build-agents:
	@echo "Agents use ts-node, no build step needed. Run: npx ts-node agents/<name>/index.ts"

build-%:
	@npm run build -w "@ton-ai/$*" 2>/dev/null || \
	 (for pkg in plugins/*/package.json agents/*/package.json; do \
		[ -f "$$pkg" ] && node -e "const p=require('./$$pkg');if(p.name==='@ton-ai/$*'&&p.scripts?.build)process.exit(0);else process.exit(1)" && \
		echo "Building @ton-ai/$*..." && npm run build -w "@ton-ai/$*" && break; \
	 done)

rebuild-%:
	CONFIG=$*.json node scripts/run-config.cjs rebuild

rebuild-quick-%:
	CONFIG=$*.json node scripts/run-config.cjs rebuild:quick

rebuild-all-%:
	CONFIG=$*.json node scripts/run-config.cjs rebuild:all

rebuild-gram-browser-wasm:
	BUILD_WASM=1 node scripts/run-config.cjs rebuild:quick

test-crypton-asan:
	plugins/crypton/src/c/test-asan.sh

test-tgs-miri:
	plugins/tgs/src/rust/test-miri.sh

bench-tgs:
	cd plugins/tgs/src/rust && cargo run --release --example parse_bench -- tests/fixtures/emoji_wink.json && cargo run --release --example native_render_bench -- tests/fixtures/emoji_wink.tgs

clean:
	npm run clean -ws --if-present

list-workspaces:
	npm ls --depth=0
