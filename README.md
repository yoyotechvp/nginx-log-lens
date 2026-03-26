# Nginx Log Lens

一个基于 `Next.js + Prisma + SQLite` 的 Nginx 日志统计系统 MVP。

它会从服务器本机日志文件或目录读取 Nginx 访问日志，按增量方式解析并入库，最后统计：

- 每个 API 的调用次数
- 每个 API 的状态码分布
- Top N API
- 按时间范围筛选
- 按 API 路径过滤
- 自动去除 query 参数进行 URL 归一化

## 技术栈

- Next.js App Router
- Prisma Client
- SQLite

## 已实现的 MVP 能力

- 支持配置本机日志文件路径或日志目录路径
- 支持手动触发扫描
- 支持基于文件偏移量的增量扫描
- 支持日志被截断后的重新扫描
- 解析字段：URL、状态码、时间
- 归一化 URL：`/api/user?id=1 -> /api/user`
- 首页内置查询和统计面板

## 本地启动

```bash
npm install
npm run db:init
npm run dev
```

打开 `http://localhost:3000`。

## 使用方式

1. 在首页配置日志源类型：
   - `文件`：例如 `/var/log/nginx/access.log`
   - `目录`：例如 `/var/log/nginx`
2. 保存配置。
3. 点击“手动扫描”。
4. 用时间范围、API 路径和 Top N 条件查看统计结果。

## 示例日志

仓库自带一个示例日志文件：

`sample-logs/nginx-access.log`

你可以先把它填到首页的“服务端本机路径”里快速体验。

Windows 示例绝对路径：

```txt
C:\Users\xman\sop\nginx-log-lens\codex\sample-logs\nginx-access.log
```

## 数据库说明

- SQLite 文件默认位于 `prisma/dev.db`
- Prisma Client 已接入项目
- 当前仓库提供 `npm run db:init` 来初始化 SQLite 表结构

## 常用命令

```bash
npm run dev
npm run build
npm run lint
npm run db:init
npm run db:generate
npm run db:studio
```

## 说明

- 这是一个偏向“可运行 MVP”的实现，重点是先把日志读取、增量扫描、统计查询和页面打通
- 当前统计结果基于已入库日志做查询聚合，适合中小规模日志场景
