# 本机安装 Docker（WSL2 + Docker Engine）

这台机器（Windows 10 专业版 22H2，build 19045）的网络情况决定了安装方式：

| 来源 | 实测 |
|---|---|
| Docker Desktop 官方 CDN（desktop.docker.com） | 连接被重置，下载不了 |
| GitHub Release（新版 WSL 安装包 368MB） | 0.03 MB/s |
| 微软 Azure 存储（WSL2 内核包 17MB） | 2.3 MB/s |
| 清华 / 腾讯 / 华为 Ubuntu 镜像 | 5~8 MB/s |
| Docker Hub（registry-1.docker.io） | 连接被重置 |
| Docker Hub 镜像加速 docker.m.daocloud.io、docker.1ms.run | 可用 |

所以没有用 Docker Desktop，而是在 WSL2 里装 Docker Engine。Docker Engine 是开源软件，企业使用不需要付费订阅；Docker Desktop 在员工超过 250 人或年收入超过 1000 万美元的公司里需要付费。

## 步骤

| 步骤 | 脚本 | 权限 | 说明 |
|---|---|---|---|
| 0 | `fetch-wsl-kernel.ps1`、`fetch-ubuntu.mjs` | 普通 | 下载 WSL2 内核包（校验微软签名）和 Ubuntu Base 24.04.5（两个镜像的 SHA256SUMS 交叉校验） |
| 1 | `1-enable-wsl.ps1` | 管理员 | 启用「适用于 Linux 的 Windows 子系统」和「虚拟机平台」 |
| — | 重启电脑 | | |
| 2 | `2-after-reboot-admin.ps1` | 管理员 | 安装 WSL2 内核，默认版本设为 2 |
| 3 | `3-install-docker.ps1` | 普通 | 导入发行版 `docker`（`C:\wsl\docker`），装 docker.io、docker-compose-v2、docker-buildx，配置镜像加速，添加 Windows 命令 |

每个脚本把结果写到同名 `.log`，可以重复执行。

## 装好之后

- 在 Windows 的命令行里直接用 `docker` / `docker compose`（`C:\wsl\bin\docker.cmd`，已加入用户 PATH，新开终端生效）。它会把当前目录换成 WSL 路径，再在发行版里执行 docker。
- 也可以进入发行版：`wsl -d docker`。
- `C:\wsl\bin\docker-keepalive.vbs` 在后台保持发行版运行，否则旧版 WSL 会在没有终端时关掉发行版，dockerd 和容器也会一起停。它已放进「启动」文件夹，登录后自动运行。
- 容器端口会自动转发到 Windows 的 localhost。
- 镜像加速是第三方服务，在 `/etc/docker/daemon.json` 里配置，可以换成公司自己的镜像仓库。

## 验证结果（2026-12-21）

| 项目 | 结果 |
|---|---|
| `docker run hello-world`、Compose、Buildx | 通过；空格、花括号、中文参数转发正常 |
| 执行策略为 `Restricted` 的 PowerShell 里直接用 `docker` | 通过 |
| 项目 compose：PostgreSQL 17 + Redis 7 + Web（模型在 Windows GPU 上） | 三个容器 `healthy`；Web 健康检查的数据库、Redis、模型三项都是 `ok` |
| 容器访问宿主机模型 `http://172.29.48.1:11434` | 通过 |
| 冒烟测试（不调模型） | 全部通过 |
| 真实模型评测（`web/scripts/real-eval.ts`） | 29/29 |
| 「写 2 条前贴文案」连续 3 次（`web/scripts/copy-repro.ts`） | 前两次各新建 2 条；第 3 次画布已满 5 条，没有硬写，向用户说明 |

Web 镜像约 2.57GB，首次构建约 15 分钟（拉基础镜像和 npm 依赖），之后改代码重建约 4 分钟。

## 二期镜像（轻加工、AI 视频、前贴库）验证结果（2026-12-22）

| 项目 | 结果 |
|---|---|
| 镜像 | `apt` 装 `ffmpeg`（Debian bookworm，FFmpeg 5.1，libavutil 57.28）和 `fonts-wqy-microhei`；媒体放命名卷 `media`（`/app/.data/media`）；`NUXT_MEDIA_*` 变量已写进 compose |
| 构建耗时 | 代码改动后重建约 8 分钟，其中最后一层 `chown -R node:node /app` 约 3.6 分钟（可以改成 `COPY --chown=node:node` 省掉，目前没改） |
| 升级主库 | 容器启动时 `prisma migrate deploy` 自动补齐新表；新种子（正片、BGM、字体、前贴库、媒体）要手动执行一次，会**清空业务表**：先备份 `docker exec agent-postgres-1 pg_dump -U agent -d agent > backup.sql`，再 `docker compose --env-file .env.windows-gpu -f docker-compose.yml -f docker-compose.windows-gpu.yml exec -T web npx tsx prisma/seed.ts`（容器里首次合成 109 个媒体约 63 秒）。**seed 之后同时清 Redis 主库**：`docker exec agent-redis-1 redis-cli -n 0 flushdb`（会话、限流、助手的运行事件都在里面；不清的话数据分析助手会引用已被清掉的旧会话，写消息时外键冲突） |
| 中文字幕 / drawtext | 种子视频和导出成片里的中文都正常（`MEDIA_FONT_FILE=/usr/share/fonts/truetype/wqy/wqy-microhei.ttc`） |
| 转场 | FFmpeg 5.1 的 xfade 种类可能比本机 9.1 少，`server/utils/ffmpeg.ts` 的 `listXfadeTransitions()` 探测后不支持的降级为淡入淡出并在任务警告里写明。容器里导出带转场（`hexagon`、「交替出场」）渲染成功、警告为空，说明这两种在 5.1 里都支持；**降级分支本身没有在容器里触发过**（没有找到 5.1 不支持的样例） |
| `lightedit-api-test.ts`（容器，Redis 库 0） | 144/144，含两条真实渲染 |
| `aivideo-api-test.ts`（容器，`SKIP_LLM=1`） | 127/127 |
| `lightedit-ui-test.mjs`（浏览器，容器） | 52/52 |
| `smoke-test.ts`（容器，`SKIP_LLM=1`） | 全部通过 |
| `real-eval.ts`（容器，真实 Qwen，29 项） | 28/29（失败 1 项是模型回答里编了一个数字，被 grounding 检查标出；第一次因为重新 seed 后没清 Redis 得到 26/29） |

## 卸载

```powershell
wsl --unregister docker                 # 删除发行版和里面的所有镜像、容器
Remove-Item -Recurse C:\wsl
Remove-Item "$([Environment]::GetFolderPath('Startup'))\docker-keepalive.vbs"
# 再从用户 PATH 里删掉 C:\wsl\bin
```

## 已知限制

- 这个 Windows 10 上的 WSL 没有 systemd，所以 dockerd 由 `/usr/local/bin/start-dockerd` 直接启动（`docker.io` 包只带 systemd 单元，没有 SysV 脚本）。`docker.cmd` 每次调用都会确保它在运行。
- 从 Windows PowerShell 5.1 传带内嵌双引号的参数（JSON、`sh -c "..."`）不可靠，这是 PowerShell 5.1 向外部程序传参的限制。空格、花括号、中文参数没有问题。需要复杂参数时，进入 `wsl -d docker` 里直接执行。
- 容器里用 GPU 需要 NVIDIA Container Toolkit，它的软件源在 GitHub Pages 上，这里访问不到，所以没装。模型改在 Windows 上跑，见主 README 的"方式一（变体）"。
- 容器访问 Windows 宿主机用 `vEthernet (WSL)` 的地址（如 `172.29.48.1`），重启后可能变化。`up-windows-gpu.ps1` 每次都会重新探测。防火墙规则只放行来自这块虚拟网卡的 11434 端口（`allow-wsl-llm-firewall.ps1`）。
- Windows 10 上的 WSL2 是 NAT 网络，容器里不能用 `localhost` 访问 Windows。
