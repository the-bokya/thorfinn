FROM ubuntu:26.04
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      systemd systemd-sysv dbus iproute2 iputils-ping bind9-dnsutils curl wget ca-certificates openssh-client \
      python3 python3-venv python3-pip git ripgrep jq less vim-tiny nano tmux sudo procps htop build-essential \
      nodejs npm unzip zip xz-utils bash-completion locales \
 && rm -rf /var/lib/apt/lists/*
# The server's CPU has no AVX2, so use opencode's baseline build.
ARG OPENCODE=2.7.0
RUN npm install -g --ignore-scripts @opencode/cli-linux-x64-baseline@$OPENCODE \
 && ln -s "$(find /usr/local/lib/node_modules/@opencode /usr/lib/node_modules/@opencode -name 'opencode*' -type f -perm /111 2>/dev/null | head -1)" /usr/local/bin/opencode \
 && opencode --version
RUN (id ubuntu >/dev/null 2>&1 && userdel -r ubuntu || true) && useradd -m -u 1000 -s /bin/bash agent \
 && install -d -o agent -g agent /home/agent/work \
 && echo 'agent ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/agent && chmod 440 /etc/sudoers.d/agent \
 && echo '[ -r /run/sandbox/env ] && . /run/sandbox/env' > /etc/profile.d/sandbox.sh \
 && echo 'net.ipv4.ping_group_range = 0 2147483647' > /etc/sysctl.d/60-ping.conf \
 && mkdir -p /etc/sandbox/hooks.d /etc/opencode
COPY sandbox-agent.py /usr/local/lib/sandbox-agent.py
COPY kb /usr/local/bin/kb
COPY sandbox-agent.service opencode.service /etc/systemd/system/
RUN chmod 755 /usr/local/bin/kb && systemctl enable sandbox-agent \
 && systemctl mask systemd-networkd-wait-online systemd-resolved systemd-timesyncd systemd-networkd systemd-logind getty@tty1 serial-getty@ttyS0 apt-daily.timer apt-daily-upgrade.timer \
 && printf 'LABEL=root / ext4 defaults,noatime 0 1\n' > /etc/fstab
