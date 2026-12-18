[Unit]
Description=DurevCode project __SLUG__
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=__PROJECT_USER__
Group=__PROJECT_USER__
WorkingDirectory=__PROJECT_DIR__
StateDirectory=durevcode-projects/__SLUG__
StateDirectoryMode=0700
Environment=HOME=/var/lib/durevcode-projects/__SLUG__
Environment=PATH=/usr/local/bin:/usr/bin:/bin
LoadCredential=env:/etc/durevcode/projects/__SLUG__.env
ExecStart=/usr/local/libexec/durevcode/project-env-exec /usr/local/libexec/durevcode/projects/__SLUG__.run
Restart=on-failure
RestartSec=5
TimeoutStopSec=30
KillMode=mixed
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/durevcode-projects/__SLUG__
InaccessiblePaths=/etc/durevcode
