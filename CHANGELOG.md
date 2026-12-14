# Changelog

All notable changes to `dsh-xerj`. The format follows Keep a Changelog; versions use
`MAJOR.MINOR.PATCH` and released versions get an annotated tag and a GitHub release.

## [v0.6.0] - 2026-12-14

The settings-page install interface now refuses any request whose DSH session cannot be verified.

### Fixed

- **Management routes fall closed on DSH session confirmation.** Every `/dsh-xerj/api/*` route now
  confirms the caller through the DSH connection service (`connection.admit` → the credential
  registry → the legacy `requestRejection` hook) before the handler runs. When none of those can
  establish a live session — an absent hook, a rejected credential, an aborted peer, or a throwing
  verifier — the answer is `401` and nothing happens. That covers the install interface: it cannot
  start a download for a caller DSH cannot identify.
- Routes also declare the current DSH's route-level `auth` policy (`webserver/authorize`), with a
  fallback registration for carriers that ignore the key. The in-handler confirmation is what keeps
  the old lines honest, where `requestRejection` may be missing altogether (previously the guard
  treated "no hook" as admitted).
- `GET /dsh-xerj/api/status` reports the available session mechanisms (`auth.session`) for
  diagnostics.

## [v0.5.0] - 2026-12-08

Model-initiated binary installs now require one-shot Host approval.

### Added

- **Consent gate for `xerj_install`.** When the model triggers the tool, the plugin first calls the
  Harness approval seam (`ctx.approval.request`) with a reason naming the release version and the
  exact install directory. Only `allowed-once` proceeds; a rejection, cancellation, a missing
  approval service/agent, a throwing answerer, an aborted call or an unknown outcome all fail
  closed **before** any network or filesystem work. Every ask/outcome pair is appended to
  `<root>/consent.log` (JSONL, 0600).
- `lib/approval.mjs` with `requestInstallApproval` / `approvalDeniedOutput` and unit tests covering
  the allowed path, every non-grant, a rogue answerer, a throwing seam, a missing service and an
  agent-less call.
- The Settings page's **安装最新版 / Install latest** button remains a direct user action: a click
  does not prompt, and sessions whose approval policy is `never` are told to use that button.

## [v0.4.1] - 2026-12-05

One-click install now survives slow or blocked GitHub access.

### Fixed

- **Install failed with `(28) Operation too slow` on another machine.** Root cause: the downloader
  had a strict `--speed-limit 1024 --speed-time 90` guard and no mirror fallback; the plain
  `fetch` fallback also cannot use an HTTP proxy. It now:
  - tries configurable GitHub mirrors (`gh-proxy.com`, `gh-proxy.org`, `ghproxy.net`,
    `ghfast.top`, plus any `config.downloadMirrors`) for both release assets and the release API,
    putting mirrors first when no proxy is detected (so a blocked github.com is not given two
    long stalls);
  - keeps a stall guard for direct github.com but lowers it for mirrors;
  - falls back to the pinned `xerjVersion` when the release API is blocked, so "install latest"
    still installs the version this plugin was tested with.
- Verified with an unusable proxy and no mirror reachability from the local proxy: the full
  36,187,999-byte archive came through `gh-proxy.com` in ~45 s, SHA-256 `f478ac4d…` matched, and
  the complete install finished in **77.5 s** (`xerj --version` = `1.0.0-rc.105`).

## [v0.4.0] - 2026-12-05

Binary check and one-click install on the settings page.

### Added

- **Binary check / install.** The local-node card's binary row now has a **Check** button and an
  **Install latest** button at its right edge. Check reports whether a `xerj` binary is already
  found (path, source, version) and where the managed copy would live. Install stays disabled
  until a check proves the binary is missing; it then downloads the newest official
  `xerj-org/xerj` GitHub release for this platform, verifies the published SHA-256, installs it
  into `<DSH_HOME>/plugins-data/dsh-xerj/bin/`, and shows the live download size and log tail.
- New guarded Host route `GET/POST /dsh-xerj/api/binary`: `GET` returns the check result plus the
  current background install job, `POST {"action":"install"}` starts it. The download runs in the
  background, so a slow proxy does not hold the HTTP request open.

## [v0.3.1] - 2026-12-05

Chinese README.

### Changed

- `README.md` is now written in Chinese: same structure, commands, configuration table,
  troubleshooting matrix and license notes as the English version. Code and plugin behaviour are
  unchanged.

## [v0.3.0] - 2026-12-05

One-click updates, a context-saving tools switch, and a bilingual page.

### Added

- **Check for updates** on the settings page: compares the loaded package version with the newest
  GitHub release. When one is newer, a dialog shows the current/latest versions and release notes
  with **Cancel** (left) and **Install** (right). Install runs
  `pluginManager.installBundle('github:Fanqi89/dsh-xerj#v<tag>')`, then restarts the Harness
  through a detached `scripts/restart-dsh.mjs` helper so the new version loads; the page reports
  every step and failures are shown in the dialog.
- **XERJ tools on/off** switch: unloads the four Host tools and disables the `xerj-mcp` row through
  `pluginManager.setPluginEnabled`, so the 25 MCP tools stop occupying the session context without
  removing the plugin or the settings page. Turning it back on reloads both; the state is stored
  in the plugin data directory and survives restarts.
- **中文 / English** switch in the top-right corner; the choice is stored in `localStorage` and the
  first visit follows the browser language.
- `contributors` metadata and a README Contributors section list `Fanqi89`, and the README starts
  with the plugin icon.

## [v0.2.0] - 2026-12-05

Settings page for the things that used to need tool calls.

### Added

- Client half (`client.js`, `dsh.client`) registering **Settings → dsh-xerj**: a status card (node
  state/health/PID, binary version/path, URL, data directory, index and document counts), start /
  stop / restart buttons, an embedding-backend switch (`auto` / `lexical` / `neural` / `proxy`)
  that restarts the node and states that the existing vector index must be rebuilt, and a
  workspace indexer (current workspace shortcut, folder + prefix inputs, live output tail, cancel).
- Host API under `/dsh-xerj/api/*` (`lib/ui.mjs`): status, node actions, index jobs and job
  polling. Every route is loopback/origin-fenced and admits only the current Harness browser
  session through `connection.requestRejection` when that hook exists.
- `xerj_node` `start` accepts `embedMode` so the agent can do the same restart the page does.
- Index jobs run `xerj autoindex <folder> --url <url> --prefix <prefix>` and are refused when the
  XERJ data directory sits inside (or contains) the selected folder — the
  "autoindex scans the node's own live log" failure mode.

## [v0.1.1] - 2026-12-05

Metadata and release-tooling correction.

### Changed

- Package author and LICENSE copyright holder are now `Fanqi89` (not `fanqi`), so plugin indexes
  and release pages show the same account that owns the repository.
- `LICENSE` is plain MIT text; third-party notices moved to `NOTICE.md` (GitHub and plugin indexes
  now detect the license as MIT).

### Fixed

- `scripts/release.ps1`: tolerate harmless native stderr from git/curl; update an existing release
  by numeric id (the GitHub API has no PATCH-by-tag); use forward slashes in the curl config data
  path; parse the CHANGELOG heading without leaking its date into the release body.
- `scripts/make-release-json.mjs`: accept `--body-file` (kebab-case) as documented.
- Added `release.ps1 -Resume` to create or update only the GitHub release when the tag already
  exists on origin.

## [v0.1.0] - 2026-12-05

First public version.

### Added

- `xerj-mcp` row: the shipped `@deepseek-ai/dsh-mcp-client` starts `xerj mcp` over stdio, so the
  node's tools register as `mcp__xerj__<tool>` (25 tools on XERJ `1.0.0-rc.105`). The row runs on
  the harness's own Node (`command: !!js process.execPath` + `ELECTRON_RUN_AS_NODE=1`) and starts
  through `scripts/mcp-launcher.cjs`, which resolves the binary, builds the child environment and
  forwards termination signals with a hard exit guard.
- `xerj_status`: binary path/source/version, node health, user and system index counts, and the
  exact next step when something is missing.
- `xerj_install`: downloads the official XERJ release for the current platform (x86-64/arm64;
  Windows zip, macOS and Linux tarballs; glibc or musl) into the plugin data directory, verifies
  the published SHA-256, unpacks with the system `tar`, and reports `xerj --version`. Pinned
  version by default, `latest` supported, `downloadBase` mirror override. Proxy order is explicit
  config, then `HTTPS_PROXY`/`HTTP_PROXY`, then the OS proxy setting. The downloaded archive is
  deleted after a successful install; if the MCP row currently holds the binary open on Windows,
  the old image is renamed aside and pruned on the next plugin load.
- `xerj_node`: `status` / `start` / `stop` / `logs` for the local node (`--detach --insecure
  --data-dir <dir> --port <port>`); stop reads `<dataDir>/node.lock.pid` and refuses to kill a
  process whose command line is not xerj.
- `xerj_cli`: run any xerj command with argv (no shell), captured exit code/stdout/stderr.
- Config for URL, auth, binary path, data directory, port, install version/root, MCP args,
  proxy (explicit, then environment, then the OS proxy setting), checksum verification, libc
  flavour, feedback opt-out and node autostart policy.
- Display metadata: plugin display name `dsh-xerj`, localized title/description (`en`, `zh`) and an
  original SVG icon. `dsh.plugin.json` declares the contributed tools/MCP server, and
  `package.json` carries the marketplace fields (`keywords` with `dsh` / `dsh-plugin` /
  `deepseek-harness`, `repository`, `license`, `icon`, `engines.dsh`).
- `tests/run.mjs`: 12 unit checks covering config normalization, binary discovery order, target
  asset mapping, launcher resolution, the patch shape, and syntax of every shipped JS file.
- `scripts/release.ps1`: version/engine/syntax/tag checks, annotated tag, push, GitHub release
  creation or update, and read-back verification (`-CheckOnly` runs the checks only).

### Behaviour notes

- `XERJ_NO_AUTOSTART=1` is set by default, so `xerj mcp` never spawns a node behind the user's
  back; the plugin starts it explicitly with `xerj_node`. Set `noAutostart: false` to allow it.
- `XERJ_DISABLE_FEEDBACK=true` is set by default: the XERJ field-report tools send nothing.
- Deliberately uses `http://` — XERJ serves no TLS even when auth is on.
- `--port N` also claims `N+1` (native REST) and `N+2` (gRPC); the plugin keeps `url`/`port`
  consistent and documents the collision behaviour.
