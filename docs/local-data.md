# 本地数据格式

从 v1.4.1 起，桌面端把历史记录和设置存进数据目录里的 SQLite 数据库 `library/library.db`，WebView 自己的存储（IndexedDB、localStorage）只当缓存。WebView 的数据归浏览器内核管，重装 WebView2、清理浏览数据、磁盘紧张时都可能被整个清掉；数据库文件只有用户自己删除才会消失。

这份文档写给维护者，以及以后要读写同一份数据的其他客户端：只要照这里的格式读写，换界面技术、做新平台时数据都能接着用。

Android 版目前仍把历史存在 WebView 的 IndexedDB、设置存在 localStorage 里，下文说的数据库只在桌面端。

## 目录结构

数据目录:

| 平台 | 位置 |
|---|---|
| Windows | `Documents\Image Studio\`(路径记在注册表 `HKCU\Software\YuanHua\Image Studio\DataRoot`) |
| macOS | `~/Library/Application Support/image-studio/` |
| Linux | `~/.config/image-studio/` |

调试时可以用环境变量 `IMAGE_STUDIO_DATA_ROOT` 把整个数据目录指到别处，见[源码构建](./build.md)。

```text
<数据目录>/
├── library/
│   └── library.db      历史记录和设置（WAL 模式，运行时旁边还有 -wal、-shm 文件）
├── compat/
│   └── state.json      兼容状态文件，Gio 版从这里读设置和历史
├── imports/            拖入、粘贴、旋转裁剪等产生的中间图
└── webview/            WebView2 的数据（仅 Windows，只当缓存）
```

图片不进数据库，存在输出目录里，历史记录只记路径。Windows 的输出目录默认就是数据目录，macOS 和 Linux 默认是 `~/Pictures/Image Studio/`:

```text
<输出目录>/
├── images/     生成的图片
├── thumbs/     AVIF 缩略图
├── previews/   预览图（可重建的缓存）
└── log/        原始响应日志
```

## 数据库结构

当前版本 1，记在 `PRAGMA user_version`。

### `history`

一行一条历史记录。

| 列 | 类型 | 说明 |
|---|---|---|
| `id` | TEXT 主键 | 记录 id |
| `created_at` | INTEGER | 生成时间，Unix 毫秒 |
| `mode` | TEXT | `generate` 或 `edit` |
| `search_text` | TEXT | 提示词和改写后提示词，小写，用于搜索 |
| `doc` | TEXT | 整条记录的 JSON |
| `updated_at` | INTEGER | 最后写入时间，Unix 毫秒 |

索引 `history_by_created` 按 `(created_at DESC, id DESC)` 排列。

`doc` 是前端的 `HistoryItem` 原样序列化，字段见 [`frontend/src/types/domain.ts`](../image-studio/frontend/src/types/domain.ts)。读写时不认识的字段要原样保留，`created_at`、`mode`、`search_text` 三列都从 `doc` 算出来。几个字段的约定:

- `savedPath`:图片文件的路径。`memory://` 开头的是运行时的虚拟路径，不代表磁盘上有文件。
- `thumbPath`:缩略图路径。
- `imageB64`:图片的 base64。只在图片还没有文件时出现：后端收到这样的记录，会把图片写进输出目录的 `images/`、缩略图写进 `thumbs/`，然后改记文件路径、删掉 base64；写文件失败时才保留 base64。
- 不保存的字段：`imageBlob`、`previewBlob` 只在当前运行时有效；有图片文件的记录也不保存 `imageId`、`previewUrl`、`fullUrl`，这些媒体地址下次启动会重新生成。

### `settings`

localStorage 里设置项的副本，一个键一行。

| 列 | 类型 | 说明 |
|---|---|---|
| `key` | TEXT 主键 | localStorage 的键名 |
| `value` | TEXT | 原样的字符串值，很多是 JSON |
| `updated_at` | INTEGER | 最后写入时间，Unix 毫秒 |

只同步 `gptcodex.` 和 `android-shell.` 开头的键，不含:

- API Key:键名里带 `apikey`（不分大小写）的都不同步。桌面端的 API Key 在系统安全存储里，从不进数据库。
- 只属于这个 WebView 的标记：`gptcodex.compatStateUpdatedAt`、`gptcodex.librarySettingsSynced`。

### `meta`

| 键 | 说明 |
|---|---|
| `min_reader_version` | 能读这个文件的最低结构版本，当前是 `1` |
| `web_imported_at` | WebView 里的旧历史导入完成的时间，Unix 毫秒；没有这一行表示还没导入 |

## 读写约定

- 分页按 `created_at DESC, id DESC` 排序。下一页从上一页最后一条的 `(created_at, id)` 之后开始，同一毫秒的记录也不会重复或遗漏。
- 连接参数：WAL 日志、`synchronous=NORMAL`、`busy_timeout` 5 秒。桌面端只开一个连接，所有读写排队执行。
- 改结构时 `user_version` 加一，迁移放在同一个事务里完成。
- 只新增表、给表加允许为空的列、在 `doc` 里加字段，旧版本照样能读写，`min_reader_version` 不用动。
- 旧版本读写会出错或会弄坏数据的改动，要同时把 `min_reader_version` 提到新版本号。旧版本遇到这样的文件会拒绝打开（`ErrTooNew`），这次启动退回 WebView 的存储，不会去改它看不懂的文件。

## 从 WebView 存储迁移

第一次用上数据库时，前端把旧版留下的历史导入进去:

1. 合并 WebView IndexedDB 里的历史和 `compat/state.json` 里的历史，同一条以 IndexedDB 为准。
2. 没有图片文件的记录带上 IndexedDB 或兼容文件里单独存放的整图，一张一张读，分批写进数据库；后端把这些图写成文件。
3. 用数据库逐条核对都已写入，然后记下 `web_imported_at`，清空 IndexedDB 里的历史。

IndexedDB 读不出来时，这次先导入兼容文件里的历史，不记 `web_imported_at`，下次启动再导入一次。写入或核对失败时，这次继续用 IndexedDB，什么都不清。

导入以后，如果某次启动连不上数据库，那次的新记录会暂存在 IndexedDB；下次启动时，`web_imported_at` 之后新建、数据库里还没有的记录会补进数据库，然后清空 IndexedDB。更早的记录是导入时没清掉的副本，不会再写回去，免得把已经删除的记录恢复出来。

设置在界面加载之前同步:

- localStorage 里没有 `gptcodex.librarySettingsSynced`（新装，或 WebView 数据被清空过）：数据库里有的值写回 localStorage，只有 localStorage 有的值补进数据库。
- 有这个标记：以 localStorage 为准，把差异写回数据库。

之后 localStorage 里的设置一有改动，大约 300 毫秒后写进数据库，页面关闭或切到后台时立即写。

## 兼容状态文件

导入完成以后，`compat/state.json` 里的历史由后端从数据库填写，前端导出时不再附带历史，也不再写 `historyFull`。其他客户端写进兼容文件的新记录，前端读到后只把数据库里还没有的补进去，已有的不覆盖：兼容文件只带每条记录的一部分字段，覆盖回去会丢东西。

## 磁盘空间

启动时和出图后（最多每 10 分钟一次），应用会检查数据目录和输出目录所在磁盘的剩余空间，不到 1 GB 时在界面上提醒，同样的提醒一小时内最多出现一次；历史记录保存失败时会马上再查、再提醒。启动时还会请求浏览器内核把这个页面的存储标记为持久保存，空间紧张时不要清掉它，给不给由内核决定。
