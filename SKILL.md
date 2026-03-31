---
name: bili-dl
description: Download Bilibili videos in highest quality. Supports single URL, batch URLs, and a web UI with real-time progress. Use when a user asks to download B站/Bilibili videos, batch download bilibili content, or needs a bilibili video downloader.
metadata:
  openclaw:
    emoji: "📺"
    requires:
      bins: ["yt-dlp", "node"]
---

# bili-dl — B站视频下载器

Download Bilibili videos at highest available quality with real-time progress tracking.

## Location

Project directory: the directory where this SKILL.md resides.

## Prerequisites

- `yt-dlp` installed (`brew install yt-dlp`)
- For member-only/login-required videos: Chrome logged into bilibili.com + opencli Browser Bridge extension running

## CLI Usage

```bash
# Download single video
bili dl BV1xxx --output /path/to/dir

# Download multiple videos
bili dl BV1xxx BV2yyy BV3zzz --output /path/to/dir

# Download from file (one URL per line)
bili dl --urls list.txt --output /path/to/dir

# Start web server with UI
bili server --port 9800 --output /path/to/dir
```

## When called by AI agents

For downloading bilibili videos programmatically:

```bash
# Single video
bili dl BV1xxx -o /desired/output/path

# Multiple videos
bili dl BV1xxx BV2yyy BV3zzz -o /desired/output/path

# From a file
bili dl --urls /tmp/urls.txt -o /desired/output/path

# Start server for user to monitor progress via browser
bili server -o /desired/output/path
# Then tell user to open http://localhost:9800
```

## API (when server is running)

- `POST /api/download` — Add tasks. Body: `{"urls": ["BV1xxx", "BV2yyy"], "output": "/optional/path"}`
- `GET /api/queue` — Get current queue state
- `DELETE /api/task/:id` — Cancel a task
- `POST /api/clear` — Clear completed/failed tasks
- WebSocket on same port — Real-time progress updates

## Notes

- Downloads highest available quality (bestvideo+bestaudio, merged to mp4)
- Cookies are automatically obtained from Chrome via opencli daemon if available
- Videos are named by their original title from Bilibili
- For batch downloads, videos are queued and downloaded sequentially
- The web UI at http://localhost:9800 shows real-time download progress
