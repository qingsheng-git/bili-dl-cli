#!/usr/bin/env node
import { parseArgs } from 'util';
import { startServer, cliDownload } from './server.js';
import { readFileSync } from 'fs';
import { basename } from 'path';

// Detect command name: bili / bilibili / bili-dl
const cmd = basename(process.argv[1] || '').replace(/\.js$/, '');

// Support subcommands: bili dl, bili download, bili server, bilibili download, etc.
const args = process.argv.slice(2);
let subcommand = null;
const subcommands = ['dl', 'download', 'server', 'help'];
if (args[0] && subcommands.includes(args[0])) {
  subcommand = args.shift();
  if (subcommand === 'dl') subcommand = 'download';
}

const { values, positionals } = parseArgs({
  args,
  options: {
    url:    { type: 'string', short: 'u' },
    urls:   { type: 'string', short: 'f', description: 'File with URLs, one per line' },
    output: { type: 'string', short: 'o', default: './downloads' },
    server: { type: 'boolean', short: 's', default: false },
    port:   { type: 'string', short: 'p', default: '9800' },
    help:   { type: 'boolean', short: 'h', default: false },
  },
  allowPositionals: true,
  strict: false,
});

if (values.help || subcommand === 'help') {
  console.log(`bili-dl — B站视频下载器

Usage:
  ${cmd} server [--port 9800] [--output ./downloads]     启动 Web 服务
  ${cmd} dl BV1xxx [--output ./downloads]                 下载视频
  ${cmd} download BV1xxx BV2yyy [--output ./downloads]    批量下载
  ${cmd} --url BV1xxx [--output ./downloads]              下载单个视频
  ${cmd} --urls urls.txt [--output ./downloads]           从文件批量下载
  ${cmd} BV1xxx BV2yyy [--output ./downloads]             直接传入 BV 号

Options:
  -s, --server     启动 Web 服务（含前端页面）
  -u, --url        单个视频 URL 或 BV 号
  -f, --urls       包含 URL 列表的文件（每行一个）
  -o, --output     输出目录（默认 ./downloads）
  -p, --port       Web 服务端口（默认 9800）
  -h, --help       显示帮助
`);
  process.exit(0);
}

const output = values.output || './downloads';

if (values.server || subcommand === 'server') {
  startServer({ port: parseInt(values.port || '9800'), output });
} else {
  // Collect URLs
  const urls = [];
  if (values.url) urls.push(values.url);
  if (values.urls) {
    const content = readFileSync(values.urls, 'utf-8');
    urls.push(...content.split('\n').map(l => l.trim()).filter(Boolean));
  }
  urls.push(...positionals);

  if (urls.length === 0) {
    console.error('No URLs provided. Use --url, --urls, or pass BV IDs as arguments.');
    console.error(`Run \`${cmd} help\` for usage.`);
    process.exit(1);
  }

  console.log(`Downloading ${urls.length} video(s) to ${output}`);
  await cliDownload(urls, output);
}
