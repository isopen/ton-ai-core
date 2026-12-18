FROM node:24-bookworm

ARG DUREVCODE_UID=1000
ARG DUREVCODE_GID=1000

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y --no-install-recommends \
    bash ca-certificates curl git rsync build-essential python3 cmake pkg-config libssl-dev jq acl procps xz-utils \
    && rm -rf /var/lib/apt/lists/*

ENV RUSTUP_HOME=/usr/local/rustup \
    CARGO_HOME=/usr/local/cargo \
    PATH=/usr/local/cargo/bin:${PATH}

RUN curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal \
    && rustup target add wasm32-unknown-unknown \
    && curl -fsSL https://wasm-bindgen.github.io/wasm-pack/installer/init.sh | sh -s -- -y

RUN existing_uid="$(id -u node)" \
    && existing_gid="$(id -g node)" \
    && if [ "$existing_gid" != "${DUREVCODE_GID}" ]; then groupmod -o -g "${DUREVCODE_GID}" node; fi \
    && if [ "$existing_uid" != "${DUREVCODE_UID}" ] || [ "$existing_gid" != "${DUREVCODE_GID}" ]; then usermod -o -u "${DUREVCODE_UID}" -g "${DUREVCODE_GID}" node; fi \
    && mkdir -p /home/durevcode \
    && chown "${DUREVCODE_UID}:${DUREVCODE_GID}" /home/durevcode

RUN npm install -g npm@12.2.3

ENV HOME=/home/durevcode
USER ${DUREVCODE_UID}:${DUREVCODE_GID}
