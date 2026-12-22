#!/bin/bash
# 在 WSL 发行版 "docker"（Ubuntu Base 24.04）里以 root 执行：换清华 apt 源，安装 Docker 引擎、Compose、Buildx，
# 配置 Docker Hub 镜像加速并启动 dockerd。可重复执行。
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
MIRROR=mirrors.tuna.tsinghua.edu.cn

echo "== 修复上次可能被打断的 dpkg 状态"
dpkg --configure -a || true

echo "== apt 源 -> $MIRROR"
# ubuntu-base 没有 CA 证书，第一次 apt update 先用 http；apt 会校验仓库的 GPG 签名，http 不影响完整性
rm -f /etc/apt/sources.list
cat > /etc/apt/sources.list.d/ubuntu.sources <<EOF
Types: deb
URIs: http://$MIRROR/ubuntu/
Suites: noble noble-updates noble-backports noble-security
Components: main restricted universe multiverse
Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg
EOF
apt-get update -q
apt-get install -y -q --no-install-recommends ca-certificates apt-utils
sed -i "s#http://$MIRROR#https://$MIRROR#" /etc/apt/sources.list.d/ubuntu.sources
apt-get update -q

echo "== 安装 docker.io docker-compose-v2 docker-buildx"
apt-get install -y -q --no-install-recommends docker.io docker-compose-v2 docker-buildx iptables procps curl less nano
# WSL 的 5.10 内核对 nftables 支持不完整，Docker 的网络规则改用 iptables-legacy
update-alternatives --set iptables /usr/sbin/iptables-legacy
update-alternatives --set ip6tables /usr/sbin/ip6tables-legacy

echo "== Docker Hub 镜像加速"
mkdir -p /etc/docker
cat > /etc/docker/daemon.json <<'EOF'
{
  "registry-mirrors": ["https://docker.m.daocloud.io", "https://docker.1ms.run"],
  "log-driver": "json-file",
  "log-opts": { "max-size": "20m", "max-file": "3" }
}
EOF

echo "== 启动脚本 start-dockerd"
# Ubuntu 的 docker.io 只带 systemd 单元，没有 SysV 脚本；这个 WSL 也没有 systemd，所以直接起 dockerd。幂等：已在运行就直接返回
cat > /usr/local/bin/start-dockerd <<'EOF'
#!/bin/bash
docker info >/dev/null 2>&1 && exit 0
if ! pgrep -x dockerd >/dev/null; then
  # dockerd 需要 cgroup；WSL 里有时没有自动挂载
  if ! mountpoint -q /sys/fs/cgroup; then mount -t tmpfs cgroup_root /sys/fs/cgroup 2>/dev/null || true; fi
  nohup dockerd > /var/log/dockerd.log 2>&1 &
fi
for i in $(seq 1 40); do docker info >/dev/null 2>&1 && exit 0; sleep 1; done
echo "dockerd 没有在 40 秒内就绪，最后的日志：" >&2
tail -30 /var/log/dockerd.log >&2
exit 1
EOF
chmod +x /usr/local/bin/start-dockerd

echo "== WSL 配置"
cat > /etc/wsl.conf <<'EOF'
[boot]
# 新版 WSL 会在发行版启动时执行；旧版 WSL 忽略这一行，由 Windows 侧的 docker.cmd 负责启动
command = /usr/local/bin/start-dockerd

[interop]
appendWindowsPath = false
EOF

echo "== 启动 dockerd"
/usr/local/bin/start-dockerd
docker version
docker compose version
docker buildx version
echo "== 拉取测试镜像"
docker run --rm hello-world
echo SETUP_DOCKER_OK
