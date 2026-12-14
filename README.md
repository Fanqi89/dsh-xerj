<p align="center"><img src="./icon.svg" width="96" height="96" alt="dsh-xerj 图标"></p>

# dsh-xerj

**把 XERJ 接入 DeepSeek Harness。** 这是一个非官方的 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（dsh）插件：把本地 [XERJ](https://github.com/xerj-org/xerj) 搜索引擎以原生 MCP 工具的形式接进 Harness，并且能让一台全新机器在对话里完成从「什么都没装」到「建好索引、可以搜索」的全过程。

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![DSH](https://img.shields.io/badge/dsh-%3E%3D0.2.1--rc.2-6f42c1.svg)](#环境要求)

> 本插件是第三方插件，不属于 XERJ 项目，也与 XERJ 官方没有隶属或背书关系。`xerj` 二进制
> 本身是 Apache-2.0 许可，由官方 GitHub Release 下载；本插件不内置、也不 fork XERJ 的任何代码。

---

## 功能

两层一起安装：

1. **MCP 工具** —— 使用 Harness 自带的 `@deepseek-ai/dsh-mcp-client` 启动 `xerj mcp`，把节点的
   工具注册为 `mcp__xerj__<tool>`（xerj `1.0.0-rc.105` 下共 25 个）：BM25 / 语义 / 向量 / 混合
   检索、已索引源码的定义跳转与引用、批量搜索、智能体记忆、第二大脑链接索引、索引地图、预算、
   状态、实时数据库源、参考代码检索，以及 Corpus Hub 工具。
2. **安装与运维工具** —— 四个 Host 工具，让一台没有 XERJ 的机器也能在 Harness 里准备好：

| 工具 | 作用 |
|---|---|
| `xerj_status` | 只读的就绪报告：二进制路径 / 版本 / 安装目标、配置 URL 上节点的健康状态、用户与系统索引数量，以及明确的下一步。 |
| `xerj_install` | 下载当前平台的官方 XERJ Release 到插件数据目录，解包前校验 Release 的 SHA-256。默认使用钉住的版本，也支持 `latest`。**模型调用时会先请求一次用户确认**（Harness 审批 seam，单次授权；被拒绝 / 取消 / 无审批通道时不会下载任何东西）；在设置页点击「安装最新版」是用户直接操作，不需要弹窗。 |
| `xerj_node` | 本地节点的 `status` / `start` / `stop` / `logs`：`start` 执行 `xerj --insecure --detach --data-dir <dir> --port <port>`；`stop` 只结束命令行确实是 xerj 的进程（通过 `<data-dir>/node.lock.pid`）；`logs` 读取 `<data-dir>/node.log`。 |
| `xerj_cli` | 用任意 argv 运行解析到的二进制 —— `autoindex <folder>`、`search`、`def`、`autoindex map`、`init`、`gain`、`--version` —— 并返回退出码、stdout、stderr。 |

工具使用的所有配置（二进制发现、URL、认证、代理、反馈开关）都来自同一份行配置，并通过
`<DSH_HOME>/plugins-data/dsh-xerj/config.json` 与 MCP 启动器共享。

## 设置页

插件还提供 **设置 → dsh-xerj** 页面，用来完成那些不该占用一次工具调用的操作：

- **状态**：节点是否可达 / 健康、PID、二进制版本与路径、URL、数据目录、索引数与文档数。
- **节点**：启动、停止、重启。
- **二进制检查 / 安装**：二进制行最右有「检查」与「安装最新版」。检查会报告系统里是否已找到
  xerj（路径、来源、版本）以及托管安装位置；只有检查确认缺失时安装按钮才可用，点击后从
  `xerj-org/xerj` 的 GitHub 最新 Release 下载对应平台包、校验 SHA-256，装到插件数据目录的
  `bin/`，页面显示下载大小与日志尾部。设置页的点击是用户直接操作，不会弹审批；**模型调用
  `xerj_install` 时则必须先获得一次用户确认**，拒绝 / 取消 / 审批通道不可用时下载不会开始。
- **嵌入后端**：`auto` / `lexical` / `neural` / `proxy`。切换会重启节点；页面会明确提示现有
  向量索引必须重建，因为 `--embed-mode` 不会重新嵌入已有索引。
- **索引工作区**：自动填入当前工作区，接受一个目录加一个索引前缀，执行
  `xerj autoindex <folder> --url <url> --prefix <prefix>`，并显示输出尾部与取消按钮。XERJ
  数据目录位于插件数据区；如果所选目录包含该数据目录（即「autoindex 扫到自己不断增长的
  日志」那种故障），或者目录本身在数据目录里，页面会直接拒绝。
- **XERJ 工具开 / 关**：立即卸载四个 Host 工具并停用 `xerj-mcp` 行，让 25 个 MCP 工具不再占用
  会话上下文，同时不卸载插件、也不影响这个设置页。重新打开会把两者都加载回来；选择按 profile
  持久化。
- **检查更新**：把当前加载的包版本与 GitHub 最新 Release 对比。有新版本时页面弹出对话框，左侧
  **取消**、右侧 **安装**；安装会调用 Harness 自己的
  `pluginManager.installBundle('github:Fanqi89/dsh-xerj#v<tag>')`，然后通过一个分离的辅助进程
  重启 Harness，让新版本加载。
- 右上角 **中文 / English** 切换（首次打开跟随浏览器语言）。

设置页通过 `/dsh-xerj/api/*` 下的一组同源小 API 与 Host 通信。这些路由只接受回环地址、
做了来源校验，并且**要求一个能被 DSH 确认的会话**：当前 DSH 走路由级 `auth`
（`webserver/authorize`），旧版 DSH 走 `connection.requestRejection`；两条线之外还在 handler
里做一次正向确认（`connection.admit` → `connection.authentication` → `requestRejection`）。
**只要 DSH 无法确认调用者的会话，请求就直接 401，不给任何操作机会**——包括设置页的安装接口，
它不会为无法确认身份的调用者开始下载。`xerj_node` 和 `xerj_cli` 仍然是 agent 侧操作同一批
能力的入口。

## 环境要求

- DeepSeek Harness `>= 0.2.1-rc.2`（`engines.dsh`）。Node 随 Harness 提供，无需另外安装。
- Windows、macOS 或 Linux（x86-64 或 arm64）。安装器会自动选择匹配的官方 Release 产物；
  插件本身是纯 JavaScript。
- XERJ 二进制。推荐用 `xerj_install`，或者自行从 <https://xerj.org/get> 安装，然后放进 `PATH`
  或通过 `binPath` 指定。以下常见位置会被自动发现：插件自己的 `bin/`、`PATH`、
  `%LOCALAPPDATA%\Programs\xerj`、`~/.local/bin`、`/usr/local/bin`、`/opt/homebrew/bin`。
- **MCP 工具要「出现」并不需要节点在运行** —— `initialize` / `tools/list` 不需要节点；但真正
  调用工具需要节点，用 `xerj_node start` 启动即可。

## 安装

从 GitHub 安装（仓库发布到你的账号下之后，记得把 owner 换成自己的）：

```sh
dsh plugin --profile desktop add github:Fanqi89/dsh-xerj
```

从本地源码安装（无需构建 —— 包就是纯 ESM）：

```sh
dsh plugin --profile desktop add link:C:/Users/you/Desktop/dsh-xerj
```

在 Harness 内，用 `plugin_manager` 的 `install_bundle` 传绝对包目录也能达到同样效果。装好后
**重新加载插件**（插件页开关）或重启 Harness，让 `xerj-mcp` 行启动。

> 如果你之前装过 XERJ 自带的 `xerj-dsh` bundle（XERJ 仓库里的 `dsh/` 目录），请先卸载它。
> 两者都使用 `serverName: xerj`，重复的 server name 会让后加载的实例启动失败。

## 首次使用

1. `xerj_status` —— 明确告诉你还缺什么。
2. `xerj_install` —— 会先请求一次用户确认；同意后把钉住版本的官方二进制下载到
   `<DSH_HOME>/plugins-data/dsh-xerj/bin/`，校验 SHA-256，并打印 `xerj --version`。
3. 如果工具列表里还没有 `mcp__xerj__*`，重新加载插件（MCP 行之前在等二进制）。
4. `xerj_node`，`action: "start"` —— 用插件自己的数据目录
   （`<DSH_HOME>/plugins-data/dsh-xerj/data`）启动节点，等待它开始服务，并显示日志尾部。
5. `xerj_cli`，参数 `["autoindex", "<项目目录>"]` —— 为这个目录建索引。
6. 用 MCP 工具搜索，例如 `mcp__xerj__xerj_search`，参数
   `{"prefix": "<prefix>", "query": "how do we rotate the WAL segment"}`。`xerj_status` 会列出
   索引名，方便确认前缀。

在 shell 里，同一个节点等价于 `xerj --detach --insecure --data-dir <dir> --port 9200`。

## 配置

行配置写在 `cordis.patch.yml` 的 `xerj-host` 行里。要改配置，请在 profile patch 中添加一份
**完整覆盖** —— 覆盖会整体替换原来的 config，所以需要把想保留的字段全部重写一遍：

```yaml
# %DSH_HOME%/profiles/<profile>/cordis.patch.yml
- id: xerj-host
  config:
    url: 'http://127.0.0.1:9300'
    port: 9300
    root: 'D:\dsh-xerj'
    dataDir: 'D:\xerj-data'
    downloadBase: 'https://github.com/xerj-org/xerj/releases/download'
    downloadMirrors:
      - 'https://gh-proxy.com/'
    proxy: 'http://127.0.0.1:7890'
```

| 键 | 默认值 | 含义 |
|---|---|---|
| `url` | `http://127.0.0.1:9200` | 节点基础 URL（也是 MCP 服务器与 CLI 的 `XERJ_URL`）。请用 **http** 而不是 https：XERJ 即使开了认证也不提供 TLS。 |
| `port` | URL 中的端口（`9200`） | `xerj_node start` 绑定的端口，需与 `url` 保持一致。`--port N` 还会占用 `N+1`（native REST）和 `N+2`（gRPC）；端口被占会直接失败。 |
| `auth` | 未设置 | 开启认证的节点使用的 `ApiKey <key>`（key 在 `<data-dir>/admin.key`）。同时导出为 `XERJ_AUTH` 与 `XERJ_API_KEY`。回环节点通常能自己发现 key，所以只有发现机制不适用时才需要设置。 |
| `binPath` | 未设置 | 显式指定 `xerj` 二进制路径，优先于自动发现。也支持 `XERJ_BIN`。 |
| `root` | `<DSH_HOME>/plugins-data/dsh-xerj` | 插件数据目录（托管的二进制、配置、日志）。`DSH_XERJ_ROOT` 可覆盖默认值。 |
| `dataDir` | `<root>/data` | `xerj_node start` 使用的 XERJ 数据目录；`<dataDir>/node.log` 是节点日志。请放在任何会被 autoindex 的目录之外。 |
| `xerjVersion` | `1.0.0-rc.105` | 未指定版本时 `xerj_install` 下载的版本。 |
| `extraMcpArgs` | `[]` | 传给 `xerj mcp` 的额外 argv，例如 `["--no-autostart"]`。 |
| `disableFeedback` | `true` | 设置 `XERJ_DISABLE_FEEDBACK=true`：field report 类工具不会发送任何内容。 |
| `noAutostart` | `true` | 设置 `XERJ_NO_AUTOSTART=1`：`xerj mcp` 不会在你背后偷偷拉起节点，改由插件显式启动。设为 `false` 则允许 `xerj mcp` 自己启动节点。 |
| `proxy` | 未设置 | 下载二进制时使用的代理。否则依次使用 `HTTPS_PROXY` / `HTTP_PROXY`、操作系统代理设置（Windows 注册表 / macOS SystemConfiguration）。 |
| `downloadBase` | GitHub Release URL | 下载基础地址的镜像覆盖（例如 GitHub 加速代理）。 |
| `downloadMirrors` | 内置公共镜像 | 额外优先尝试的 GitHub 镜像前缀（如 `https://gh-proxy.com/`）。插件对 `github.com` 和 `api.github.com` 都会套镜像；没有可用代理时镜像先于直连，全部失败才报错。 |
| `verifyChecksum` | `true` | 解包前校验 Release 的 `.sha256`。建议保持开启。 |
| `libc` | `gnu` | Linux 产物变体：`gnu`（默认）或 `musl`。 |
| `insecure` | `true` | `xerj_node start` 传 `--insecure`（仅回环，不需要 API key）。这是官方文档里的单用户开发模式，详见「安全说明」。 |
| `nodeStartTimeoutMs` | `90000` | `xerj_node start` 等待节点开始服务的最长时间。 |

## 节点、数据与 MCP 生命周期

- 节点是一个长期运行的本地服务。`xerj_node start` 使用 `--detach`，因此它能独立于 Harness
  进程存活；`xerj_node stop` 负责结束它（XERJ 没有 `stop` 命令 —— 插件读取
  `<dataDir>/node.lock.pid`，核对命令行后再结束对应进程）。
- `xerj mcp` 在没有节点时也能完成 `initialize` / `tools/list`；真正调用工具而节点不在时，
  会返回一个 `isError` 结果并说明需要启动什么。
- 当 `noAutostart: false` 时，XERJ 可能在第一次工具调用时自己拉起一个 detached 节点，参数
  取自数据目录里的记录。插件默认是 `true`，以保证只有一个数据目录、没有隐藏的后台服务。
- 停止是安全的：POSIX 下 XERJ 会在收到 SIGTERM 时 fsync WAL，Windows 下也能容忍进程被
  终止；实测在同一个数据目录上重启后，原有索引都能正常重新打开。

## 安全说明

- **模型不能擅自下载安装二进制。** `xerj_install` 在模型触发时会调用 Harness 的审批 seam
  （`ctx.approval.request`）请求一次单次授权，只有 `allowed-once` 才继续；服务缺失、没有
  agent、用户拒绝 / 取消或审批返回异常时一律失败关闭，不发起网络请求、不写任何文件。每次
  询问与结果都追加到 `<root>/consent.log`（JSONL，0600）。设置页的安装按钮是用户点击，
  不经过这条审批；如果当前会话的审批策略是 `never`，请从设置页安装。
- **`--insecure` 是一条信任边界。** 它关闭认证，因此任何能连上该端口的人都能读取和删除所有
  索引以及 `/_memory` 命名空间。XERJ 只监听 `127.0.0.1`，插件也不会绑定任何非回环地址。
- **DSH 会从子进程环境中清理形似凭据的环境变量**，所以在 shell 里 export 的 `XERJ_AUTH`
  不一定能传到 MCP 服务器。请写进行配置的 `auth` 字段 —— 启动器会显式传递它。
- **Field report。** XERJ 的 MCP instructions 会邀请模型向机器外发送「field report」。插件默认
  设置 `XERJ_DISABLE_FEEDBACK=true`，使报告类工具什么都不发；但邀请文案本身仍会出现在服务器的
  instructions 里。只有你确实想参与时才把 `disableFeedback` 设为 `false`。
- 下载内容在解包前会按 Release 公布的 SHA-256 校验；插件只写入自己的数据目录内部。

## 故障排查

| 现象 | 处理 |
|---|---|
| 工具列表里没有 `mcp__xerj__*` | MCP 行没能启动。先看 `xerj_status`；如果刚装完二进制，重新加载插件（或重启 Harness）。启动器日志在 `<root>/launcher.log`。 |
| `xerj_status` 说二进制未安装 | 执行 `xerj_install`，或从 <https://xerj.org/get> 安装后设置 `binPath`。 |
| MCP 工具调用报节点相关错误 | `url` 上没有节点。用 `xerj_node` 的 `start` 启动后重试。 |
| `xerj_node start` 报端口被占用 | 9200（或 N/N+1/N+2）被其他进程占用。换一个空闲端口，并**同时**修改 `url` / `port`。 |
| 下载很慢或失败 | 插件会自动尝试内置 GitHub 镜像（`gh-proxy.com` 等），失败后才直连；仍失败可设置 `proxy` 或 `downloadMirrors` 后重试。`xerj_install` 与设置页的安装按钮走同一套下载逻辑。 |
| 节点有响应但返回 401 | 你连的是开启认证的节点。用 `--insecure` 启动（本插件默认如此），或设置 `auth: "ApiKey <key>"`。 |
| `autoindex` 连不上非默认端口 | `xerj autoindex` 会忽略 `XERJ_URL`，只认 `--url`；给 `xerj_cli` 传 `["autoindex", "<folder>", "--url", "http://127.0.0.1:<port>"]`。 |
| Harness 运行中升级二进制 | Windows 无法覆盖正在运行的 `xerj.exe` 镜像，所以 `xerj_install` 会把旧镜像改名挪开再安装新版本。重新加载插件（或重启 Harness）让 MCP 行运行新二进制；遗留的 `.old-*` 镜像会在下次插件加载时清理。 |
| 索引数显示 0 但能搜到内容 | 系统级 `.xerj-*` 索引是隐藏的；`xerj_status` 只统计用户索引，并单独报告系统索引。 |

## 更新 / 卸载

```sh
dsh plugin --profile desktop add github:Fanqi89/dsh-xerj      # 更新到 main
dsh plugin --profile desktop remove dsh-xerj                  # 卸载插件
```

卸载插件**不会**删除已安装的二进制和 XERJ 数据目录（`<DSH_HOME>/plugins-data/dsh-xerj`）。
要回收空间请手动删除该目录。

## 开发

```sh
node tests/run.mjs          # 单元检查，不需要 DSH / XERJ / 网络
```

代码结构：

```
index.js                    Host 半：四个工具与设置页路由
client.js                   Client 半：设置 → dsh-xerj（状态、节点、索引、工具、更新）
lib/xerj.mjs                配置归一化、二进制发现、环境变量、路径
lib/install.mjs             平台产物映射、校验下载、解包
lib/node.mjs                节点 status/start/stop/logs
lib/probe.mjs               兼容 Elasticsearch 的 HTTP 探测
lib/run.mjs                 有界的子进程运行器
lib/ui.mjs                  设置页 API（状态、节点、索引作业、工具开关）
lib/update.mjs              Release 检查、一键安装、Harness 重启
scripts/mcp-launcher.cjs    MCP stdio 启动器（会被复制到插件数据目录）
scripts/restart-dsh.mjs     分离的 Harness 重启器（会被复制到数据目录）
cordis.patch.yml            插入的两行
tests/run.mjs               单元检查
scripts/release.ps1         打标签 + GitHub Release（见 RELEASING.md）
```

发布流程见 [RELEASING.md](./RELEASING.md)，变更记录见 [CHANGELOG.md](./CHANGELOG.md)。

## 贡献者

- **Fanqi89** —— 插件作者与维护者
  （[@Fanqi89](https://github.com/Fanqi89)）

## 收录与上架

仓库带齐了 DSH 插件索引会读取的元数据：`dsh.plugin.json`（id、version、贡献的工具 / MCP
server）、`package.json` 里的 `dsh` / `dsh-plugin` / `deepseek-harness` 关键词、GitHub topics、
本地化的标题与描述、SVG 图标、纯 MIT 的 `LICENSE`，以及带标签的 Release。

本插件已提交到 [开放插件市场](https://dshopen.org/) 的索引
（[申请](https://github.com/polang233/dsh-plugin-index/issues/1000)）。dpharness.com 与
dshmarketplace.dev 会自动抓取公开 GitHub 仓库和 `dsh-plugin` topic，因此上面这些仓库元数据
就是它能在这些站点被找到的原因。

## 上游与许可

- XERJ：<https://github.com/xerj-org/xerj> —— Apache-2.0。本插件只下载官方 Release 二进制，
  不内置、不 fork XERJ。
- DeepSeek Harness：<https://github.com/deepseek-ai/deepseek-harness>。
- 本插件：MIT，详见 [LICENSE](./LICENSE) 与 [NOTICE.md](./NOTICE.md)。它是非官方插件；XERJ
  自己的 DSH 集成是 XERJ 仓库 `dsh/` 目录下的 configuration-only bundle。
