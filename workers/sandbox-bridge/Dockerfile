FROM docker.io/cloudflare/sandbox:0.12.14

RUN apt-get update && apt-get install -y --no-install-recommends \
    tar \
    git \
    curl \
    wget \
    ripgrep \
    jq \
    procps \
    sed \
    gawk \
    && rm -rf /var/lib/apt/lists/*

RUN ln -sf /proc/mounts /etc/mtab

COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv
ENV UV_PYTHON_INSTALL_DIR=/usr/local/share/uv/python
RUN uv python install 3.13 \
    && ln -s $(uv python find 3.13) /usr/local/bin/python3 \
    && ln -s /usr/local/bin/python3 /usr/local/bin/python

RUN mkdir -p /workspace

RUN useradd -m -s /bin/bash -d /home/sandbox sandbox \
    && chown sandbox:sandbox /workspace \
    && chmod 700 /root

USER sandbox
WORKDIR /workspace
