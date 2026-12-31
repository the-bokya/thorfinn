#!/bin/bash
# Run on the server as root, from /opt/sandbox-panel. Safe to run again.
set -euo pipefail
cd /opt/sandbox-panel
D=/var/lib/sandboxes; FC=v1.19.0; KP=firecracker-ci/20261230-4c4355622379-0/x86_64/vmlinux-6.18.69
KSUM=$(cat deploy/vmlinux.sha256 2>/dev/null || true)
export DEBIAN_FRONTEND=noninteractive
dpkg -s python3-venv conntrack xfsprogs nftables >/dev/null 2>&1 || { apt-get update -qq; apt-get install -y -qq python3-venv conntrack xfsprogs nftables >/dev/null; }
mkdir -p $D/pool bin /etc/sandbox-panel; chmod 711 $D; chmod 700 /etc/sandbox-panel
# People other than the admin of the server get in as this user: it can open a tunnel to the panel and do nothing else.
id thorfinn >/dev/null 2>&1 || useradd --system --user-group --home-dir /var/lib/thorfinn --shell /usr/sbin/nologin thorfinn
install -d -m 755 -o root -g root /var/lib/thorfinn /var/lib/thorfinn/.ssh
[ -e $D/panel.db ] || [ -s /etc/sandbox-panel/password ] || (umask 077; python3 -c 'import secrets;print(secrets.token_urlsafe(18))' > /etc/sandbox-panel/password)
if [ ! -f $D/pool.img ]; then truncate -s 600G $D/pool.img; mkfs.xfs -q -m reflink=1 $D/pool.img; fi
chmod 600 $D/pool.img       # the disks and memory of all sandboxes
grep -q "$D/pool.img" /etc/fstab || echo "$D/pool.img $D/pool xfs loop,noatime,nofail 0 0" >> /etc/fstab
systemctl daemon-reload; mountpoint -q $D/pool || mount $D/pool
mkdir -p $D/pool/{images,vms,snaps,jail}; chmod 711 $D/pool $D/pool/*
if [ "$(bin/firecracker --version 2>/dev/null | head -1)" != "Firecracker $FC" ]; then
  T=$(mktemp -d); F=firecracker-$FC-x86_64.tgz; (cd $T; curl -fsSLO https://github.com/firecracker-microvm/firecracker/releases/download/$FC/$F; curl -fsSLO https://github.com/firecracker-microvm/firecracker/releases/download/$FC/$F.sha256.txt; sha256sum -c $F.sha256.txt; tar xzf $F)
  for b in firecracker jailer; do install -m 755 $T/release-$FC-x86_64/$b-$FC-x86_64 bin/$b; done; rm -rf $T
fi
if [ ! -f $D/pool/images/vmlinux ]; then curl -fsSL -o $D/pool/images/vmlinux.new https://s3.amazonaws.com/spec.ccfc.min/$KP
  [ -z "$KSUM" ] || echo "$KSUM  $D/pool/images/vmlinux.new" | sha256sum -c; chmod 444 $D/pool/images/vmlinux.new; mv $D/pool/images/vmlinux.new $D/pool/images/vmlinux; fi
[ -d venv ] || python3 -m venv venv
venv/bin/pip install -q -r backend/requirements.txt
H=$(cat guest/* | sha256sum | cut -c1-16)
if [ "$(cat $D/pool/images/base.hash 2>/dev/null)" != "$H" ]; then
  docker build -q -t sandbox-base guest >/dev/null; C=$(docker create sandbox-base); R=$D/pool/images/root; rm -rf $R; mkdir $R; docker export $C | tar x -C $R; docker rm $C >/dev/null
  echo 'nameserver 10.0.0.1' > $R/etc/resolv.conf; rm -f $R/.dockerenv; : > $R/etc/machine-id
  rm -f $D/pool/images/base.new; truncate -s 10G $D/pool/images/base.new; mkfs.ext4 -q -L root -d $R $D/pool/images/base.new; rm -rf $R
  chmod 600 $D/pool/images/base.new; mv $D/pool/images/base.new $D/pool/images/base.ext4; echo $H > $D/pool/images/base.hash
fi
# Laya, the local classifier. Pinned, and checked file by file.
L=$D/laya; REV=ed6524f5ce8961e6b8dbd25004fa9b8ac8e80ec5
if [ "$(cat $L/version 2>/dev/null)" != "$REV $(sha256sum < laya/requirements.txt)" ]; then
  mkdir -p $L; [ -d $L/venv ] || python3 -m venv $L/venv
  $L/venv/bin/pip install -q --extra-index-url https://download.pytorch.org/whl/cpu -r laya/requirements.txt
  rm -rf $L/model.new; HF_HOME=$L/hf $L/venv/bin/python -c "from huggingface_hub import snapshot_download as d; d('convaiinnovations/laya', revision='$REV', local_dir='$L/model.new', allow_patterns=['model.safetensors', 'rl_agent_config.json', 'encoder/*', 'tokenizer/*'])"
  (cd $L/model.new && sha256sum -c --quiet /opt/sandbox-panel/laya/model.sha256); rm -rf $L/hf $L/model.new/.cache $L/model; mv $L/model.new $L/model
  chmod -R a+rX $L; echo "$REV $(sha256sum < laya/requirements.txt)" > $L/version
fi
cp deploy/*.service /etc/systemd/system/; systemctl daemon-reload
systemctl enable -q sandbox-gateway sandbox-panel sandbox-laya; systemctl restart sandbox-panel
# The gateway carries the agents' connections, so it only restarts when its own code changed.
GH=$(cat backend/panel/{gateway,net,policy,config}.py deploy/sandbox-gateway.service | sha256sum); if [ "$(cat $D/gateway.hash 2>/dev/null)" != "$GH" ] || ! systemctl is-active -q sandbox-gateway; then systemctl restart sandbox-gateway; echo "$GH" > $D/gateway.hash; fi
LH=$(cat laya/* deploy/sandbox-laya.service | sha256sum); if [ "$(cat $L/running 2>/dev/null)" != "$LH" ] || ! systemctl is-active -q sandbox-laya; then systemctl restart sandbox-laya; echo "$LH" > $L/running; fi
sleep 3; systemctl is-active sandbox-gateway sandbox-panel sandbox-laya
