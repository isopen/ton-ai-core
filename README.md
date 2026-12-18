# TON AI Core

Imagine a framework that not only simplifies blockchain development but also unleashes the full potential of AI agents on the TON ecosystem! We've created a lightweight, modular, and intuitive framework that becomes your trusted companion in building the next generation of decentralized intelligent applications. This powerful toolkit lets developers customize its functionality to their specific needs, scaling seamlessly from simple scripts to complex autonomous agents.

Whether you're building a DeFi trading bot, an NFT management assistant, or a blockchain analytics tool, TON AI Core is ready to be your reliable foundation for any task. It handles the complexities of TON blockchain integration with flawless precision, leaving you with one crucial task - bringing your most ambitious ideas to life!

Join us on this exciting journey and explore new horizons in TON development! Your ideas deserve the best realization - give them wings with TON AI Core and watch them soar across The Open Network!

Create what you believe!

## Versioning

Every workspace in `ton-ai-core` (`packages/*`, `plugins/*`, `agents/*`, `mcp/*`) uses global SemVer versioning configured in [`versioning.config.json`](versioning.config.json).

- **MAJOR** (`1.4.2 -> 2.0.0`): breaking public API changes — removed/renamed exports, changed exported signatures/types, or breaking `package.json` API entry changes.
- **MINOR** (`1.4.2 -> 1.5.0`): backwards-compatible additions — new exported functions/classes/types/constants/modules or new package export entries.
- **PATCH** (`1.4.2 -> 1.4.3`): internal fixes without public API changes.

Successful `npm run build` runs the auto-version step through `postbuild`; agents without a build step run it through `prestart` or `predeploy`. The `tgs-gallary` mini app runs the same global bump in `predeploy` and then regenerates its browser stamp `app/version.js`; generated `app/version.js` and `app/wasm-identity.js` are excluded from change analysis via `versioning.config.json`. Changes are compared against the workspace baseline snapshot: public TypeScript/JavaScript exports (functions and overloads, optional/rest parameters, classes and members, interfaces and type literals, unions, enums, variables, arrow functions, object shapes and literal types, re-exports, default exports, CommonJS assignments), Rust `pub` items, C header declarations, and `package.json` API fields are inspected; test and helper script folders are ignored. Safe additions classify as MINOR, removed/changed signatures, required members, types or entry points classify as MAJOR, and body-only changes classify as PATCH. If several changes are present, the highest level wins. For workspaces with no source files at all, `thresholds.minorLines` / `thresholds.majorLines` remain a fallback (overridable with `TON_AI_VERSION_MINOR_LINES` / `TON_AI_VERSION_MAJOR_LINES`).

Explicit overrides take priority: `--major`, `--minor`, `--patch`, `--bump=<level>` on the CLI or `TON_AI_VERSION_BUMP=major|minor|patch` during a build. The helper lives in `scripts/auto-version.mjs`; `node scripts/auto-version.mjs --sync-baselines` records the current source tree as the baseline without bumping, `node scripts/auto-version.mjs <workspace-path> --dry-run` shows the planned bump, and running without a path detects the workspace from the current package directory. A bump updates `package.json`, `configs/*.json` tarball references and matching config versions, and lock files. Baselines are stored in the local git directory (`ton-ai-version-baseline.json`) and automatic bumps are skipped outside a git checkout.

## Get started

```bash
0. install https://nodejs.org/en/download
1. git clone https://github.com/isopen/ton-ai-core.git
2. cd ton-ai-core
3. make build-core
4. cd packages/core && npm pack && npm install -g ton-ai-core-*.tgz && cd ../..
5. cd ../ && mkdir my-ton-agent && cd my-ton-agent
6. npm init -y && npm install --save-dev typescript ts-node @types/node && npm link @ton-ai/core
7. cat > tsconfig.json << EOF
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "lib": ["ES2022"],
    "types": ["node"],
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true,
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "resolveJsonModule": true
  },
  "exclude": ["node_modules", "dist"]
}
EOF
8. cat > index.ts << EOF
import { MCPClient } from '@ton-ai/core';

console.log('@ton-ai/core loaded!');

const client = new MCPClient({
  network: 'testnet'
});

console.log(client);
EOF
9. npx ts-node index.ts
```

## Examples

```bash
make build-wallet
cd agents/wallet
vim README.md
npx ts-node index.ts
```

```bash
make build-wallet-manager
cd agents/wallet-manager
vim README.md
npx ts-node index.ts
```

```bash
make build-pay-to-go
cd agents/pay-to-go
vim README.md
npx ts-node index.ts
```
