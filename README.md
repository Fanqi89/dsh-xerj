<p align="center"><img src="./icon.svg" width="96" height="96" alt="dsh-xerj icon"></p>

# dsh-xerj

**XERJ for DeepSeek Harness.** An unofficial [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (dsh) plugin that brings the local [XERJ](https://github.com/xerj-org/xerj) search engine into the harness as native MCP tools — and that can get a fresh machine from "nothing installed" to "indexed and searching" without leaving the conversation.

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![DSH](https://img.shields.io/badge/dsh-%3E%3D0.2.1--rc.2-6f42c1.svg)](#requirements)

> This is a third-party plugin. It is not part of XERJ and is not affiliated with or endorsed by
> the XERJ project. The `xerj` binary itself is Apache-2.0 and is downloaded from its official
> GitHub releases; nothing from XERJ is bundled with this package.

---

## What it does

Two layers, installed together:

1. **MCP tools** — the shipped `@deepseek-ai/dsh-mcp-client` starts `xerj mcp` and registers the
   node's tools as `mcp__xerj__<tool>` (25 tools on xerj `1.0.0-rc.105`): BM25 / semantic / vector
   / hybrid search, go-to-definition and references over indexed source, batch search, agent
   memory, the second-brain link index, index maps, budgets, status, live database sources,
   reference-coding, and the Corpus Hub tools.
2. **Setup and operations tools** — four Host tools so a machine with no XERJ can be made ready
   from inside the harness:

| Tool | What it does |
|---|---|
| `xerj_status` | Read-only readiness report: binary path/version/install target, node health at the configured URL, user and system index counts, and the exact next step. |
| `xerj_install` | Downloads the official XERJ release for this platform into the plugin data directory and verifies the release SHA-256 before unpacking. Pinned version by default, `latest` supported. |
| `xerj_node` | `status` / `start` / `stop` / `logs` for the local node: starts `xerj --insecure --detach --data-dir <dir> --port <port>`, stops only a process whose command line really is xerj (via `<data-dir>/node.lock.pid`), tails `<data-dir>/node.log`. |
| `xerj_cli` | Runs the resolved binary with any argv — `autoindex <folder>`, `search`, `def`, `autoindex map`, `init`, `gain`, `--version` — and returns exit code, stdout, stderr. |

Everything the tools use (binary discovery, URL, auth, proxy, feedback flag) is resolved from one
row config and shared with the MCP launcher through `<DSH_HOME>/plugins-data/dsh-xerj/config.json`.

## Settings page

The page also ships a **Settings → dsh-xerj** section for the operations that should not need a
tool call:

- **Status**: node reachable/healthy, PID, binary version and path, URL, data directory, index and
  document counts.
- **Node**: start, stop, restart.
- **Embedding backend**: `auto` / `lexical` / `neural` / `proxy`. Switching it restarts the node;
  the page says plainly that the existing vector index must be rebuilt, because `--embed-mode`
  does not re-embed an existing index.
- **Index a workspace**: prefills the current workspace, takes a folder plus an index prefix, runs
  `xerj autoindex <folder> --url <url> --prefix <prefix>`, and shows the output tail with a cancel
  button. The XERJ data directory lives in the plugin data area; the page refuses a folder that
  contains it (that is the "autoindex scans its own growing log" failure) or that lives inside it.
- **XERJ tools on/off**: unloads the four Host tools and the `xerj-mcp` row live, so the 25 MCP
  tools stop costing context without removing the plugin or this page. Turning it back on reloads
  both; the choice is persisted per profile.
- **Check for updates**: compares the loaded package version with the newest GitHub release. When
  one is newer the page opens a dialog with **Cancel** and **Install**; Install runs the Harness'
  own `pluginManager.installBundle('github:Fanqi89/dsh-xerj#v<tag>')` and then restarts the Harness
  through a detached helper so the new version loads.
- **中文 / English** in the top-right corner (also the default follows the browser language).

The page talks to the Host through a small same-origin API under `/dsh-xerj/api/*`. Those routes
are loopback/origin-fenced, and when the Harness exposes `connection.requestRejection` they also
require the current browser session — an unauthenticated request is answered with 401. `xerj_node`
and `xerj_cli` remain the agent-side paths to the same operations.

## Requirements

- DeepSeek Harness `>= 0.2.1-rc.2` (`engines.dsh`). Node comes with the harness; nothing to install.
- Windows, macOS or Linux (x86-64 or arm64). The installer picks the matching official release
  asset; the plugin itself is plain JavaScript.
- The XERJ binary. Use `xerj_install` (recommended) or install it yourself from
  <https://xerj.org/get> and either put it on `PATH` or point `binPath` at it. Common locations
  are discovered automatically: the plugin's own `bin/`, `PATH`, `%LOCALAPPDATA%\Programs\xerj`,
  `~/.local/bin`, `/usr/local/bin`, `/opt/homebrew/bin`.
- No XERJ node needs to be running for the MCP tools to *appear* — `initialize` and `tools/list`
  work without a node. Tool calls need one; `xerj_node start` provides it.

## Install

From GitHub (after this repository is published under your account, replace the owner):

```sh
dsh plugin --profile desktop add github:Fanqi89/dsh-xerj
```

From a local checkout (no build step — the package is plain ESM):

```sh
dsh plugin --profile desktop add link:C:/Users/you/Desktop/dsh-xerj
```

Inside the harness, `plugin_manager` `install_bundle` with the absolute package directory does the
same. Then **reload the plugin** (plugin page toggle) or restart the harness so the `xerj-mcp` row
starts.

> If you previously installed XERJ's own `xerj-dsh` bundle (the `dsh/` directory in the XERJ repo),
> remove it first. Both use `serverName: xerj`, and a duplicate server name fails the later
> instance at load.

## First run

1. `xerj_status` — tells you exactly what is missing.
2. `xerj_install` — downloads the pinned official binary into
   `<DSH_HOME>/plugins-data/dsh-xerj/bin/`, verifies SHA-256, prints `xerj --version`.
3. Reload the plugin if the `mcp__xerj__*` tools are not in the tool list yet (the MCP row was
   waiting for a binary).
4. `xerj_node` with `action: "start"` — starts the node with the plugin's own data directory
   (`<DSH_HOME>/plugins-data/dsh-xerj/data`), waits until it serves, and shows the log tail.
5. `xerj_cli` with `["autoindex", "<path to a project>"]` — indexes the folder.
6. Search with the MCP tools, e.g. `mcp__xerj__xerj_search` with
   `{"prefix": "<prefix>", "query": "how do we rotate the WAL segment"}`. `xerj_status` lists the
   index names so you know the prefix.

From the shell, the same node is `xerj --detach --insecure --data-dir <dir> --port 9200`.

## Configuration

The row config lives in `cordis.patch.yml` (`xerj-host` row). To change it, add a **full config
override** to your profile patch — an override replaces the whole config, so restate every field
you want to keep:

```yaml
# %DSH_HOME%/profiles/<profile>/cordis.patch.yml
- id: xerj-host
  config:
    url: 'http://127.0.0.1:9300'
    port: 9300
    root: 'D:\dsh-xerj'
    dataDir: 'D:\xerj-data'
    downloadBase: 'https://github.com/xerj-org/xerj/releases/download'
    proxy: 'http://127.0.0.1:7890'
```

| Key | Default | Meaning |
|---|---|---|
| `url` | `http://127.0.0.1:9200` | Node base URL (`XERJ_URL` for the MCP server and CLI). Use **http**, not https: XERJ serves no TLS even when auth is on. |
| `port` | URL port (`9200`) | Port `xerj_node start` binds. Keep it consistent with `url`. `--port N` also claims `N+1` (native REST) and `N+2` (gRPC); a busy port is fatal. |
| `auth` | unset | `ApiKey <key>` for an auth-on node (key = `<data-dir>/admin.key`). Also exported as `XERJ_AUTH` and `XERJ_API_KEY`. A loopback node can often discover its own key, so this is only needed when discovery does not apply. |
| `binPath` | unset | Explicit path to a `xerj` binary; wins over discovery. `XERJ_BIN` is also honoured. |
| `root` | `<DSH_HOME>/plugins-data/dsh-xerj` | Plugin data directory (managed binary, config, logs). `DSH_XERJ_ROOT` overrides the default. |
| `dataDir` | `<root>/data` | XERJ data directory used by `xerj_node start`; `<dataDir>/node.log` is the node log. Keep it outside any folder you autoindex. |
| `xerjVersion` | `1.0.0-rc.105` | Version `xerj_install` downloads when no version is passed. |
| `extraMcpArgs` | `[]` | Extra argv for `xerj mcp`, e.g. `["--no-autostart"]`. |
| `disableFeedback` | `true` | Sets `XERJ_DISABLE_FEEDBACK=true`: the field-report tools send nothing. |
| `noAutostart` | `true` | Sets `XERJ_NO_AUTOSTART=1`: `xerj mcp` never spawns a node behind your back; the plugin starts it explicitly. Set `false` to let `xerj mcp` start one. |
| `proxy` | unset | Proxy for the binary download. Else `HTTPS_PROXY`/`HTTP_PROXY`, else the OS proxy setting (Windows registry / macOS SystemConfiguration). |
| `downloadBase` | GitHub releases URL | Mirror override for the download base (e.g. a GitHub proxy). |
| `verifyChecksum` | `true` | Verify the release `.sha256` before unpacking. Leave on. |
| `libc` | `gnu` | Linux asset flavour: `gnu` (default) or `musl`. |
| `insecure` | `true` | `xerj_node start` passes `--insecure` (loopback, no API key). This is the documented one-user dev setup; see Security. |
| `nodeStartTimeoutMs` | `90000` | How long `xerj_node start` waits for the node to serve. |

## Nodes, data and MCP lifetime

- The node is a long-lived local service. `xerj_node start` uses `--detach`, so it survives the
  harness process; `xerj_node stop` terminates it (XERJ has no `stop` command — the plugin reads
  `<dataDir>/node.lock.pid`, checks the command line, and kills that process).
- `xerj mcp` works with no node for `initialize` / `tools/list`; a tool call without a node returns
  an `isError` result explaining what to start.
- With `noAutostart: false`, XERJ itself may start a detached node on the first tool call, using
  the arguments recorded in the data directory. The plugin defaults to `true` so there is exactly
  one data directory and no hidden server.
- Stop is safe: XERJ fsyncs its WAL on POSIX SIGTERM and tolerates a Windows terminate; restarting
  on the same data directory reopened the same indices in testing.

## Security notes

- **`--insecure` is a trust boundary.** It disables auth, so anything that can reach the port can
  read and delete every index and `/_memory` namespace. XERJ binds `127.0.0.1` only, and the plugin
  never binds a non-loopback address.
- **DSH scrubs credential-like environment variables** from child processes, so exporting
  `XERJ_AUTH` in your shell may not reach the MCP server. Put it in the row config (`auth`) — the
  launcher passes it explicitly.
- **Field reports.** XERJ's MCP instructions invite the model to send a "field report" off-machine.
  The plugin sets `XERJ_DISABLE_FEEDBACK=true` by default, which makes the report tools send
  nothing; the invitation text itself still appears in the server's instructions. Set
  `disableFeedback: false` only if you want to participate.
- The download is verified against the release's published SHA-256 before anything is unpacked.
  The plugin only writes inside its own data directory.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `mcp__xerj__*` tools are missing | The MCP row could not start. Check `xerj_status`; if the binary was just installed, reload the plugin (or restart the harness). The launcher log is `<root>/launcher.log`. |
| `xerj_status` says the binary is not installed | `xerj_install`, or install from <https://xerj.org/get> and set `binPath`. |
| MCP tool calls return an error about the node | No node at `url`. `xerj_node` `start`, then retry. |
| `xerj_node start` fails: port busy | Another process owns 9200 (or N/N+1/N+2). Pick a free port **and** set `url`/`port` together. |
| Download is very slow or fails | Set `proxy` (or `HTTPS_PROXY`) and retry. `xerj_install` tries the detected system proxy first, then direct. |
| Node answers but 401 | You are on an auth-on node. Start it with `--insecure` (default here), or set `auth: "ApiKey <key>"`. |
| `autoindex` cannot reach a non-default port | `xerj autoindex` ignores `XERJ_URL` and takes `--url`; pass `["autoindex", "<folder>", "--url", "http://127.0.0.1:<port>"]` to `xerj_cli`. |
| Updating the binary while the harness runs | Windows cannot overwrite the image of a running `xerj.exe`, so `xerj_install` renames the old image aside and installs the new one. Reload the plugin (or restart the harness) so the MCP row runs the new binary; the leftover `.old-*` image is pruned on the next plugin load. |
| Index count shows 0 but searches work | System `.xerj-*` indices are hidden; `xerj_status` counts user indices only and reports system indices separately. |

## Update / uninstall

```sh
dsh plugin --profile desktop add github:Fanqi89/dsh-xerj      # update to main
dsh plugin --profile desktop remove dsh-xerj                  # uninstall the plugin
```

Uninstalling the plugin does **not** delete the installed binary or the XERJ data directory
(`<DSH_HOME>/plugins-data/dsh-xerj`). Delete that directory to reclaim the space.

## Development

```sh
node tests/run.mjs          # unit checks, no DSH/XERJ/network needed
```

Layout:

```
index.js                    Host half: the four tools and the settings-page routes
client.js                   Client half: Settings → dsh-xerj (status, node, index, tools, update)
lib/xerj.mjs                config normalization, binary discovery, env, paths
lib/install.mjs             platform asset mapping, verified download, unpack
lib/node.mjs                node status/start/stop/logs
lib/probe.mjs               Elasticsearch-compatible HTTP probe
lib/run.mjs                 bounded child-process runner
lib/ui.mjs                  settings-page API (status, node, index jobs, tools switch)
lib/update.mjs              release check, one-click install, Harness restart
scripts/mcp-launcher.cjs    MCP stdio launcher (copied into the plugin data dir)
scripts/restart-dsh.mjs     detached Harness restarter (copied into the data dir)
cordis.patch.yml            the two inserted rows
tests/run.mjs               unit checks
scripts/release.ps1         tag + GitHub release (see RELEASING.md)
```

See [RELEASING.md](./RELEASING.md) for the release flow and [CHANGELOG.md](./CHANGELOG.md) for
what changed.

## Contributors

- **Fanqi89** — plugin author and maintainer
  ([@Fanqi89](https://github.com/Fanqi89))

## Discovery and listings

The repository carries the metadata DSH plugin indexes read: `dsh.plugin.json` (id, version,
contributed tools/MCP server), the `dsh` / `dsh-plugin` / `deepseek-harness` keywords in
`package.json`, GitHub topics, a localised title/description, an SVG icon, a plain MIT `LICENSE`
and a tagged release.

It has been submitted to the [Open Plugin Market](https://dshopen.org/) index
([request](https://github.com/polang233/dsh-plugin-index/issues/1000)). dpharness.com and
dshmarketplace.dev index public GitHub repositories and the `dsh-plugin` topic automatically, so
the repository metadata above is what keeps it discoverable there.

## Upstream and license

- XERJ: <https://github.com/xerj-org/xerj> — Apache-2.0. The plugin downloads the official release
  binaries; it does not bundle or fork XERJ.
- DeepSeek Harness: <https://github.com/deepseek-ai/deepseek-harness>.
- This plugin: MIT, see [LICENSE](./LICENSE) and [NOTICE.md](./NOTICE.md). It is unofficial; XERJ's
  own DSH integration is the configuration-only bundle in the `dsh/` directory of the XERJ repo.
