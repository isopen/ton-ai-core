# Docker Compose deployment

`agents/durevcode/scripts/deploy-docker.sh` deploys DurevCode and every supported engine with Docker Compose instead of a KVM virtual machine. It syncs the project without `.env` files, builds a Node.js 24 image with Rust/wasm-pack toolchains, provisions DurevCode and engine CLIs in a one-shot container, configures one shared `rag-memory` MCP server for all engines, and starts the bot as a Docker Compose service. Monorepo subprojects can receive their own env files as compose secrets outside the workspace.

Use this instead of KVM when the host does not have enough resources for nested virtualization or when a Docker daemon is already available.

## Host prerequisites

- Docker Engine with the Compose v2 plugin (`docker compose version`). A legacy `docker-compose` binary is also accepted.
- `rsync` on the host, and `git` when `--project` is a GitHub/git URL.
- `TELEGRAM_BOT_API_TOKEN` and `DUREVCODE_CHAT_ID` either exported or in a `--secrets` file. When neither is provided and `$REPO_ROOT/agents/durevcode/.env` exists, that file is used automatically; values only go to the deployment runtime env file, never to the workspace.
- Network access during the first image build to pull `node:24-bookworm`, install apt packages, Rust and wasm-pack, and during provisioning to install engine CLIs and npm dependencies.
- The invoking host user is mapped to the container user (`DUREVCODE_UID`/`DUREVCODE_GID` build args), so bind-mounted workspace, home and helper files stay writable by that user without root containers.

## One command

```bash
./agents/durevcode/scripts/deploy-docker.sh \
  --name durevcode-dev \
  --project /path/to/project \
  --copy-auth \
  --engines all
```

Project can be either a local directory or a GitHub/git URL; the host clones URLs with `git` before syncing (use `--project-ref` for a branch, tag or commit), and `.git`/`.env*` are still excluded from the workspace:

```bash
./agents/durevcode/scripts/deploy-docker.sh \
  --name my-project \
  --cpus 2 \
  --memory 4096 \
  --project https://github.com/owner/repo.git \
  --project-ref main \
  --copy-auth
```

If `--name` is omitted for a URL, the repository name is used. Secrets default to `agents/durevcode/.env` when present; pass `--secrets <file>` only to override them.

Useful flags:

- `--project <path|git-url>` / `--project-ref <ref>` copies a local project or clones a git URL first.
- `--project-env <subpath>=<file>` maps a monorepo subproject env file from the host to `secrets/project-envs/<slug>.env` (mode `0600`, outside the workspace). It is mounted only into the matching project container at `/run/secrets/env`.
- `--project-command <subpath>=<command>` creates a `project-<slug>` compose service for a `--project-env` subproject. The service runs from `/srv/projects/<name>/<subpath>`, loads only its own env file through `project-env-exec.sh`, and keeps its home state in `project-homes/<slug>`.
- `--durevcode-source /path/to/ton-ai-core` deploys another DurevCode checkout instead of the current repository.
- `--cpus 2 --memory 4096` are the defaults and set Compose `deploy.resources.limits` on the `durevcode` and project containers. The one-shot build/provision container is not limited.
- `--update` reuses an existing deployment, re-syncs DurevCode and the project, rebuilds the image, re-runs provisioning, and recreates changed services.
- `--destroy` stops and removes the compose deployment, its image and its state directory.
- `--dry-run` prints the plan without creating anything or requiring Docker.
- `--copy-auth` copies the host user's existing OpenCode Console and engine auth/config files (`~/.local/share/opencode-console`, `~/.codex/config.toml`/`auth.json`, `~/.claude.json`, `~/.dsh` credentials and patch, `~/.config/opencode`, `~/.local/share/opencode/auth.json`) to the deployment home mounted as `/home/durevcode`.

## State layout and container services

State lives in `${XDG_STATE_HOME:-$HOME/.local/share}/durevcode/docker/<name>/`:

- `workspace/` is mounted as `/srv/projects/<name>` and contains the synced project without `.env` files. It gets a fresh clean git repository if the source has none.
- `durevcode/` is mounted as `/opt/durevcode`; rsync excludes `.env`, `.env.*` except `.env.example`, `.git`, `node_modules`, `tmp`, `dist`, build targets and logs.
- `home/` is mounted as `/home/durevcode` and persists engine auth, caches, OpenCode/Codex/DSH config and DurevCode state across container restarts.
- `deploy/` contains read-only helper scripts (`provision-docker.sh`, `setup-rag.cjs`, `project-env-exec.sh`, `project-env-lib.sh`) mounted at `/opt/durevcode-deploy`.
- `docker/Dockerfile` builds the shared runtime image from `node:24-bookworm` with apt build tools, Rust and wasm-pack; the container user matches the invoking host UID/GID.
- `secrets/runtime.env` (mode `0600`) is mounted read-only into the `durevcode` container as `/run/secrets/durevcode/env` and loaded by `project-env-exec.sh`; it never enters the workspace or `compose.yml`.
- `secrets/project-envs/<slug>.env` files are mounted only into their matching project containers.
- `project-homes/<slug>/` persists home state for `project-<slug>` services.
- `compose.yml` is generated for the deployment. It defines:
  - `durevcode`: runs `npx ts-node index.ts` in `/opt/durevcode/agents/durevcode` with runtime secrets and persisted workspace/home; `restart: unless-stopped`.
  - `provision` (profile `deploy`): one-shot setup container; the deploy script runs it with `docker compose --profile deploy run --rm provision`. It checks Node.js >= 24.9.0, verifies no env files leaked into the workspace, installs engine CLIs/toolchains into the persistent home, runs `make rebuild-durevcode`, initializes workspace git, and runs `setup-rag.cjs` with container paths.
  - `project-<slug>`: one service per `--project-command` mapping with only its own env secret, workspace and project home.

Phase sequence on deploy/update:

```bash
docker compose -f <state>/compose.yml -p durevcode-<name> build durevcode
docker compose -f <state>/compose.yml -p durevcode-<name> --profile deploy run --rm provision
docker compose -f <state>/compose.yml -p durevcode-<name> up -d --remove-orphans
```

## Engine and RAG check

```bash
docker compose -f ~/.local/share/durevcode/docker/<name>/compose.yml -p durevcode-<name> logs -f durevcode
docker compose -f ~/.local/share/durevcode/docker/<name>/compose.yml -p durevcode-<name> exec durevcode bash
```

Inside DurevCode use `/doctor`, switch engines with `/engine <opencode|durevengine|claudecode|dseek|codex>`, and verify RAG by asking the model to call `memory_save` and `memory_search`. OpenCode reads `workspace/.opencode/opencode.json`; Codex reads `/home/durevcode/.codex/config.toml`; ClaudeCode and DeepSeek Harness receive their MCP config from the plugin environment set by provisioning.

## Updating and removing

```bash
./agents/durevcode/scripts/deploy-docker.sh --name durevcode-dev --project /path/to/project --update
./agents/durevcode/scripts/deploy-docker.sh --name durevcode-dev --destroy
```

The update sync keeps workspace `.git` and `.opencode/rag-memory.md`; the project still never receives `.env` files. Secrets remain outside the workspace; the main agent container can read its own runtime env file while project containers only see their own env file. No Docker socket is mounted into containers.
