# KVM one-command deployment

`agents/durevcode/scripts/deploy-kvm.sh` creates a KVM virtual machine, provisions DurevCode and every supported engine, copies the project into the VM without `.env` files, configures one shared `rag-memory` MCP server for all engines, and starts the bot as a systemd service. Monorepo subprojects can receive their own env files outside the workspace through root-only systemd credentials and isolated project services.

## Host prerequisites

- Linux with KVM enabled: `/dev/kvm` present and accessible, CPU virtualization (`vmx`/`svm`) available, and `qemu-img`, `virt-install`, `virsh`, `curl`, `ssh`, `rsync`, `scp`, `ssh-keygen`. On Ubuntu/Debian:
  `sudo apt-get update && sudo apt-get install -y qemu-system-x86 qemu-utils libvirt-daemon-system libvirt-clients virtinst cloud-image-utils xorriso`
  (add the user to `libvirt`/`kvm` groups and re-login). On Fedora/RHEL: `sudo dnf install -y qemu-kvm qemu-img libvirt virt-install cloud-utils xorriso`.
- A real KVM host (bare metal or a VM with nested virtualization enabled). The deploy cannot create a KVM guest on a host without `/dev/kvm`; run the script on the KVM host or enable nested virtualization there. `Hypervisor detected: KVM` and `kvm-clock` in `dmesg` only mean this Linux is itself a KVM guest; the host must expose `vmx`/`svm`: on a KVM/libvirt host set `options kvm_intel nested=1` (or `kvm_amd nested=1`) and use host-passthrough CPU with `vmx`/`svm`, on a VirtualBox host enable `Settings -> System -> Processor -> Enable Nested VT-x/AMD-V` (`VBoxManage modifyvm "<vm-name>" --nested-hw-virt on`), then boot the guest and run `sudo modprobe kvm_intel && ls -l /dev/kvm`. Nested KVM under VirtualBox can abort the host with `VERR_PGM_MAPPING_IPE` when the guest uses all host vCPUs; keep the VM at `--cpus 2` on a 4-vCPU host.
- A cloud-init seed tool: `cloud-localds`, `genisoimage`, `mkisofs` or `xorriso`.
- An Ubuntu cloud image (cached automatically from `DUREVCODE_KVM_IMAGE_URL` or passed with `--image`).
- `TELEGRAM_BOT_API_TOKEN` and `DUREVCODE_CHAT_ID` either exported or in a `--secrets` file. When neither is provided and `$REPO_ROOT/agents/durevcode/.env` exists, the script uses that DurevCode `.env` as the secrets source automatically (export lines and quotes are normalized; values only go to `/etc/durevcode/runtime.env`, never to the workspace). Optional runtime overrides can also live in that file (`DUREVCODE_ALLOWED_USERS`, `DUREVCODE_LANG`, `DUREVCODE_CHAT_LANG`, provider keys, etc.).

## One command

```bash
./agents/durevcode/scripts/deploy-kvm.sh \
  --name durevcode-dev \
  --project /path/to/project \
  --copy-auth \
  --engines all
```

Project can be either a local directory or a GitHub/git URL; the host clones URLs with `git` before syncing (use `--project-ref` for a branch, tag or commit), and `.git`/`.env*` are still excluded from the VM workspace:

```bash
./agents/durevcode/scripts/deploy-kvm.sh \
  --name my-project \
  --cpus 2 \
  --project https://github.com/owner/repo.git \
  --project-ref main \
  --copy-auth
```

If `--name` is omitted for a URL, the repository name is used. Private repositories use the host's git credentials/SSH agent during the clone. Secrets default to `/home/user/proj/ton-ai-core/agents/durevcode/.env` when present; pass `--secrets <file>` only to override them.

Useful flags:

- `--project <path|git-url>` / `--project-ref <ref>` copies a local project or clones a git URL first.
- `--project-env <subpath>=<file>` maps a monorepo subproject env file from the host to `/etc/durevcode/projects/<slug>.env` (root-only `0600`), never into the workspace. Repeat for multiple subprojects.
- `--project-command <subpath>=<command>` creates `durevcode-project-<slug>.service` for a `--project-env` subproject. The unit runs under a dedicated `dvp-*` user, loads the env file as a systemd credential, and starts from `/srv/projects/<name>/<subpath>`.
- `--durevcode-source /path/to/ton-ai-core` deploys another DurevCode checkout instead of the current repository.
- `--cpus 2 --memory 8192 --disk 60` are the defaults (`--cpus 2 --memory 4096 --disk 100` fits a 10 GiB host); Rust/WASM and npm builds benefit from extra CPUs/RAM, but on a nested VirtualBox host avoid assigning all host CPUs.
- `--connect qemu:///system` (default) uses the libvirt `default` NAT network and finds the guest DHCP address automatically; `qemu:///session` needs `passt` installed (`sudo apt-get install -y passt`) and uses `--ssh-port` (default `2222`) for the localhost SSH forward.
- `--image /path/to/noble.img` uses a local cloud image; `--image-url` changes the download URL.
- `--update` reuses an existing VM, applies the requested `--cpus` value (stopping and restarting it when vCPU counts differ), re-syncs DurevCode and the project, and re-runs provisioning. The script keeps libvirt autostart disabled for the VM; after a host reboot start it with `--update` or `virsh --connect qemu:///system start <name>`.
- `--destroy` removes the named domain and its disks.
- `--dry-run` prints the plan without creating anything.
- `--copy-auth` copies the host user's existing engine auth/config files to the service user (`/home/durevcode`): `~/.local/share/opencode-console` (CLI and Console credential), `~/.claude/settings.json`, `~/.claude.json`, `~/.claude/.credentials.json`, `~/.codex/config.toml`/`auth.json`/`hooks.json`/`rules`, `~/.dsh` credentials and patch, `~/.config/opencode/service.json`, legacy `~/.local/share/opencode/auth.json`, and exports host OpenCode credentials with `opencode auth export` (found via `OPENCODE_BIN`, `~/.opencode/bin/opencode`, `~/.local/bin/opencode` or `PATH`). Provisioning imports that export into the service user's `opencode.db`, and absolute host home paths in the copied engine configs are rewritten to `/home/durevcode`. Re-run with `--copy-auth` after logging in to OpenCode or an engine on the host. Without it, log in inside the VM with `opencode-console setup codex`, `opencode-console setup claude-code`, `opencode-console setup deepseek-harness`, and `opencode-cli`/OpenCode auth as needed.

## What happens inside the VM

- Service user: `durevcode`; deploy admin: `durevcode-admin` (passwordless sudo for provisioning/updates). DurevCode code lives in `/opt/durevcode`; the project lives in `/srv/projects/<name>`.
- Cloud-init creates the service user with SSH key access and no sudo, plus the deploy admin user with SSH key access and passwordless sudo; no secrets are embedded in cloud-init metadata. Existing VMs created by older scripts are migrated on `--update`: provisioning creates `durevcode-admin` and removes sudo rules for `durevcode`.
- With `qemu:///system`, the script grants `libvirt-qemu` execute-only ACLs on the state directory parents and read/write ACLs on the disk/seed files (`setfacl`), so libvirt can open images stored under `~/.local/share/durevcode/kvm` even when the home directory is not world-traversable.
- Project and DurevCode sources are synced with `rsync` excluding `.env`, `.env.*` (except `.env.example`), `.git`, `node_modules` and temporary files. Provisioning then scans the workspace and aborts if any `.env`/`.env.*` file other than `.env.example` is found.
- The project gets a fresh clean git repository if it did not have one, so engine tooling and RAG paths work without copying host history.
- Runtime secrets are uploaded to the admin home, installed into `/etc/durevcode/runtime.env` (mode `0600`, root-owned), and passed to the service via systemd `LoadCredential=` and `/usr/local/libexec/durevcode/project-env-exec`; they never enter the workspace or cloud-init files.
- Per-subproject env files are uploaded to the admin home, installed into `/etc/durevcode/projects/<slug>.env` (root `0600`, directory `0700`), and exposed only to generated `durevcode-project-<slug>.service` units through `LoadCredential=`. Each project service runs under a dedicated `dvp-*` user with `NoNewPrivileges`, `ProtectHome`, `ProtectSystem=strict` and `InaccessiblePaths=/etc/durevcode`; the `durevcode` agent user cannot read the files, project credentials or other services' environments.
- Provisioning installs Node.js 24 (>=24.9.0, required by DeepSeek Harness), Rust/cargo and wasm-pack, OpenCode, `@opencode/console`, Codex, ClaudeCode and DeepSeek Harness CLI packages, then runs `make rebuild-durevcode`.
- `rag-memory` files are copied from DurevCode into `<project>/.opencode/mcp/rag-memory` if missing and one shared memory file `<project>/.opencode/rag-memory.md` is created.
- `setup-rag.cjs` writes `<project>/.opencode/opencode.json` (OpenCode MCP entry), merges `[mcp_servers.rag_memory]` into `$HOME/.codex/config.toml` (Codex), and adds `DUREVCODE_DIR`, `DUREVCODE_RAG_SERVER`, `DUREVCODE_RAG_NODE`, `DUREVCODE_RAG_MEMORY_FILE` to `/etc/durevcode/runtime.env`. DurevCode then exposes the same RAG tools to DurevEngine via the core MCP hub, to ClaudeCode via `--mcp-config`, and to DeepSeek Harness via a generated `@deepseek-ai/dsh-mcp-client` patch row.
- `durevcode.service` runs `npx ts-node index.ts` as `durevcode` with `Restart=always`, `Environment=DUREVCODE_DIR=/srv/projects/<name>`, and `LoadCredential=env:/etc/durevcode/runtime.env`; provisioning verifies the unit is active or prints its journal.

## Engine and RAG check

After the script completes:

```bash
ssh -i ~/.local/share/durevcode/kvm/<name>/id_ed25519 -p 2222 durevcode-admin@127.0.0.1
sudo systemctl status durevcode.service
sudo journalctl -u durevcode.service -f
```

Monorepo project env example:

```bash
./agents/durevcode/scripts/deploy-kvm.sh \
  --name ton-ai-core \
  --project https://github.com/isopen/ton-ai-core.git \
  --project-ref master \
  --secrets ~/.config/durevcode/runtime.env \
  --project-env agents/gram-browser=~/.config/durevcode/envs/gram-browser.env \
  --project-command 'agents/gram-browser=npm start' \
  --copy-auth
```

Project services can be inspected with `sudo systemctl status durevcode-project-<slug>.service` as `durevcode-admin`. Env-only mappings without `--project-command` still put the file at `/etc/durevcode/projects/<slug>.env` for host-managed units, but nothing reads it automatically.

Inside DurevCode use `/doctor`, switch engines with `/engine <opencode|durevengine|claudecode|dseek|codex>`, and verify RAG by asking the model to call `memory_save` and `memory_search`. OpenCode reads the project `.opencode/opencode.json`; Codex reads `$CODEX_HOME/config.toml`; ClaudeCode and DeepSeek Harness receive their MCP config from the plugin environment set by provisioning.

## Updating and removing

```bash
./agents/durevcode/scripts/deploy-kvm.sh --name durevcode-dev --project /path/to/project --secrets ~/.config/durevcode/secrets.env --update
./agents/durevcode/scripts/deploy-kvm.sh --name durevcode-dev --destroy
```

The update sync keeps the VM's `.opencode/rag-memory.md` and `.git` untouched; the project still never receives `.env` files.
