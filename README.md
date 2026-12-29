# Nocturne · 多语种写词与作曲工作台

纯前端 Local-First + 可选 Cloudflare D1 云同步的暗色工作室风格（Dark Studio / DAW）写词与作曲辅助 PWA。

- **线上体验**：https://nocturne-studio.martinvicii.workers.dev

## 核心功能

- **三栏式沉浸创作界面（桌面端 + iOS PWA 响应式抽屉）**
  - 左侧：多工程管理（新建、重命名、删除、单曲 / 全库 JSON 导出与智能合并导入）+ 段落大纲导航（点击定位、拖拽排序）。
  - 中间：分段落歌词编辑器（支持 `Intro`、`Verse`、`Pre-Chorus`、`Chorus`、`Bridge`、`Outro` 与自定义段落，以及快速连写模式）、实时字数/拍数统计、行尾押韵高亮、意译批注行与行首/词上和弦标签。
  - 右侧：灵感碎片箱 / 废稿抽屉，按歌曲独立持久化，支持标签筛选与一键插入歌词。
- **日韩自动注音 + 点击手改锁定**
  - 日语：基于 `kuromoji` + `wanakana`（浏览器原生 `DecompressionStream('gzip')` 词典加载器，无 `zlibjs` 严格模式打包报错），支持平假名 / 罗马音切换与精确 Mora 拍数统计（促音、长音、拨音、拗音）。
  - 韩语：纯 TypeScript / ESM 音变罗马音转换（连音、鼻音化、流音化、腭化、送气化 / ㅎ 脱落）。
  - 点击任意词块可手动修正读音并打上 `locked` 标记，全曲重注音与切换假名/罗马音均不覆盖手改内容。
- **Tone.js 和弦进行工作室**
  - 3 种精调音色（温暖电钢 / 柔和拨弦 / 氛围 Pad）、4 种节奏织体（长音垫底 / 8-beat 扫弦 / 分解琶音 / 切分律动）、6 套经典和弦进行预设（4536、丸之内、456、1645、251、小室进行）。
  - 支持拖拽排序、转位斜杠和弦、2/4 拍时值、实时 BPM 滑块、`-6 ~ +6` 半音移调与节拍器/轻鼓循环。
- **段落级哼唱备忘录**：基于 `MediaRecorder` 录制 5–60 秒灵感哼唱，音频 Blob 本地存于 IndexedDB，开启云同步后支持分块同步到 Cloudflare D1。
- **多样化导出**：Word (`.docx`) 双行对齐排版（`keepNext: true` 防跨页拆散）、标准 `[Section]` 纯文本复制、单曲与全库 JSON 备份。
- **离线 PWA + Cloudflare D1 双向云同步 + Muse API (v1.2)**：
  - Service Worker 离线缓存应用壳与日语词典；本地数据存于 IndexedDB (`Dexie`)，开启云同步后按工程级版本号（`version`）与私人 Cloudflare D1（`nocturne-studio-db`）双向同步，冲突时弹出三选一处理窗口，绝不静默覆盖。
  - **Muse API 接入 (`/api/claude/*`)**：在云同步设置面板签发独立于同步密钥的 32 字节 base64url 令牌（请求头 `x-nocturne-token`，服务端仅存 SHA-256 哈希与 `library_id` 曲库隔离，明文只显示一次，支持重新生成自动吊销旧令牌、单独吊销与基本限流）。
  - 支持 `GET/POST /api/claude/projects`、`GET/PUT /api/claude/projects/:id`（带 `expectedVersion` 乐观锁，冲突返回 `409`，保留每工程最近 20 个历史快照与变更日志）及 `GET/POST /api/claude/fragments`；Muse 写入的纯文本歌词行在客户端同步后自动补全日韩注音并保留已锁定读音。

## 本地开发

```bash
npm install
npm run dev
```

执行 `npm install` 时会自动运行 `scripts/copy-kuromoji-dict.mjs`，将 `kuromoji` 词典同步至 `public/dict/`。

## 生产构建

```bash
npm run build
```
