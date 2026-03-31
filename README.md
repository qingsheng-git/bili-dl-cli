# bili-dl 📺

B站视频下载器 — 支持 CLI 和 Web UI，实时进度，最高画质下载。

## 功能

- 下载 B站视频最高可用画质（4K / HDR / AV1）
- 支持单个 URL、批量 URL、BV 号
- Web UI 实时显示下载进度（WebSocket 推送）
- 目录浏览器选择保存路径（兼容 macOS / Windows）
- 自动获取视频标题和 UP 主名称，文件命名为「UP主 - 标题.mp4」
- 自动从 Chrome 获取登录 Cookie（支持充电专属 / 大会员视频）
- 下载队列，依次执行，支持取消任务
- 同时提供 CLI 和 HTTP API，方便 AI Agent 调用

## 依赖

| 依赖 | 用途 | 安装 |
|------|------|------|
| Node.js >= 20 | 运行服务 | https://nodejs.org |
| yt-dlp | 视频下载引擎 | `brew install yt-dlp` 或 `pip install yt-dlp` |
| ffmpeg | 音视频合并 | `brew install ffmpeg`（yt-dlp 自动调用） |
| Chrome | 提供登录态 Cookie | 需登录 bilibili.com |
| opencli Browser Bridge | 通过 daemon 获取 Cookie（可选） | 见 [opencli](https://github.com/jackwener/opencli) |

## 安装

```bash
cd bili-dl
npm install
```

## 使用

### Web UI

```bash
# 启动服务（默认端口 9800）
node cli.js --server --output /path/to/downloads

# 指定端口
node cli.js --server --port 8080 --output /path/to/downloads
```

打开 http://localhost:9800，粘贴视频链接即可下载。

### CLI

```bash
# 下载单个视频
node cli.js --url BV1xxx --output /path/to/dir

# 下载多个视频
node cli.js BV1xxx BV2yyy BV3zzz --output /path/to/dir

# 从文件批量下载（每行一个 URL）
node cli.js --urls list.txt --output /path/to/dir
```

### HTTP API

启动服务后可通过 API 调用：

```bash
# 添加下载任务
curl -X POST http://localhost:9800/api/download \
  -H "Content-Type: application/json" \
  -d '{"urls": ["BV1xxx", "BV2yyy"], "output": "/optional/path"}'

# 查看队列状态
curl http://localhost:9800/api/queue

# 取消任务
curl -X DELETE http://localhost:9800/api/task/{taskId}

# 清除已完成/失败任务
curl -X POST http://localhost:9800/api/clear

# 浏览目录
curl http://localhost:9800/api/browse?path=/Users

# 获取快捷路径
curl http://localhost:9800/api/paths
```

### WebSocket

连接 `ws://localhost:9800`，实时接收：

```json
{"type": "state", "queue": [...], "current": "taskId"}
{"type": "progress", "id": "taskId", "progress": 45.2, "size": "2.80GiB", "speed": "12.34MiB/s"}
```

## Cookie 策略

下载会员 / 充电专属视频要登录态：

1. **opencli daemon**（优先）：如果 opencli Browser Bridge 扩展已连接，自动通过 daemon API 获取 Cookie
2. **Chrome 浏览器**（备选）：通过 `--cookies-from-browser chrome` 直接读取 Chrome Cookie

确保 Chrome 已登录 bilibili.com 即可。

## 文件结构

```
bili-dl/
├── cli.js             # CLI 入口
├── server.js          # 后端（Express + WebSocket + yt-dlp 调度）
├── package.json
├── public/
│   └── index.html     # Web UI（目录选择器 + 实时进度）
└── README.md
```

## 作为 OpenClaw Skill 使用

已注册为 OpenClaw skill（`skills/bili-dl/SKILL.md`），AI Agent 可自动识别 B站下载需求并调用。

```bash
# AI Agent 调用示例
cd ~/.openclaw/workspace/bili-dl && node cli.js --url BV1xxx -o /path/to/dir
cd ~/.openclaw/workspace/bili-dl && node cli.js --server -o /path/to/dir
```

## 支持的 URL 格式

- `BV1xxx`
- `https://www.bilibili.com/video/BV1xxx`
- `https://www.bilibili.com/video/BV1xxx/`
- `https://www.bilibili.com/video/BV1xxx/?spm_id_from=...`

## License

MIT
