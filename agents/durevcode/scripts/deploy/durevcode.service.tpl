[Unit]
Description=DurevCode Telegram agent
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=__SERVICE_USER__
Group=__SERVICE_USER__
WorkingDirectory=__DURECODE_DIR__/agents/durevcode
Environment=HOME=__SERVICE_HOME__
Environment=PATH=__SERVICE_HOME__/.opencode/bin:__SERVICE_HOME__/.local/bin:__SERVICE_HOME__/.cargo/bin:/usr/local/bin:/usr/bin:/bin
Environment=DUREVCODE_DIR=__WORKSPACE_DIR__
LoadCredential=env:/etc/durevcode/runtime.env
ExecStart=/usr/local/libexec/durevcode/project-env-exec /usr/bin/npx ts-node index.ts
Restart=always
RestartSec=5
TimeoutStopSec=30
KillMode=mixed
NoNewPrivileges=true
InaccessiblePaths=/etc/durevcode
