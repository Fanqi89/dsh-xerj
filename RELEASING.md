# Releasing dsh-xerj

Releases are **immutable**. A published version gets an annotated tag `vX.Y.Z` and a GitHub
release whose body is the matching `## [vX.Y.Z]` section of `CHANGELOG.md`. Tags are never moved
or deleted; a bad release gets the next PATCH version.

## One-time setup

1. Create the GitHub repository and push `main` with the `origin` remote pointing at it.
2. Make sure `curl` and `node` are available (both ship with Windows/macOS; Linux installs them).
3. Sign in for git so the credential helper can return a GitHub token, or set `GITHUB_TOKEN`, or
   pass `-Token` to the script.

## Release steps

1. Decide the version (SemVer). Bump **both** `package.json` and `dsh.plugin.json`:
   - `version`
   - `engines.dsh` (must stay identical in both files)
2. If the pinned XERJ release changed, update `xerjVersion` in `package.json` and re-test.
3. Add a `## [vX.Y.Z] - YYYY-MM-DD` section to `CHANGELOG.md`.
4. Run the checks without changing anything:

   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\release.ps1 -CheckOnly
   ```

   It validates: the two manifests agree; every JSON file parses; every shipped JS file passes
   `node --check`; `cordis.patch.yml` still inserts both rows and references the launcher; the icon
   and license exist; the unit tests pass; the working tree is clean; the branch is `main`; the
   version is strictly greater than the highest existing tag; the new tag does not exist anywhere;
   and the changelog section is present and non-trivial.

5. Commit and publish:

   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\release.ps1
   ```

   The script commits anything staged (default message `Release vX.Y.Z`), creates the annotated
   tag, pushes `main` and the tag, creates or updates the GitHub release, then reads the release
   back (`tag_name`, non-empty body, remote tag present) and prints the URL.

6. Verify the install from the released tag:

   ```sh
   dsh plugin --profile desktop add github:Fanqi89/dsh-xerj#vX.Y.Z
   ```

   Then check the plugin page (title, description, icon) and call `xerj_status` in a session.

## Options

| Flag | Effect |
|---|---|
| `-CheckOnly` | Validation only; no commit, tag, push or API call. |
| `-SkipTests` | Skip `node tests/run.mjs`. |
| `-SkipPush` | Commit and tag locally, no push and no GitHub release. |
| `-Resume` | The tag is already on origin but the GitHub release is missing (an API/network failure): verify the tag, then create or update only the release. Never moves a tag. |
| `-NotesFile <path>` | Use a file as the release body instead of the CHANGELOG section. |
| `-Message "<text>"` | Commit message. |
| `-Token <token>` | GitHub token (else `GITHUB_TOKEN`, else `git credential fill`). |
| `-Proxy <url>` | Proxy for curl (else `HTTPS_PROXY` / `http_proxy`). |

## Notes and gotchas

- Windows PowerShell 5.1 reads UTF-8 files as ANSI with `Get-Content`; the script uses
  `[IO.File]::ReadAllText(..., UTF8)` for this reason. Keep it that way.
- curl on Windows needs `--ssl-no-revoke` behind a TLS-terminating proxy; the script adds it.
  The token is written to a temporary curl config file, never passed on the command line.
- Release notes are sent as a JSON file built by `scripts/make-release-json.mjs`, so Chinese text,
  quotes and emoji cannot be mangled by PowerShell string building. The helper accepts both
  `--body-file` and `--bodyFile`.
- If the push succeeds but the GitHub release call fails, do not move the tag. Re-run with
  `-Resume`; it verifies the tag on origin, skips commit/tag/push, and creates or updates only the
  release (the update uses the release id, because the GitHub API has no PATCH-by-tag). The
  release body can be corrected this way without touching the tag.

## Marketplace metadata

Plugin indexes scan public GitHub repositories for standard DSH metadata. Keep these in sync when
releasing:

- `package.json`: `name` (`dsh-xerj`), `version`, `description`, `license`, `repository`,
  `engines.dsh`, `icon`, and the keywords `dsh`, `dsh-plugin`, `deepseek-harness`.
- `dsh.plugin.json`: id, version, description, engines, contributed tools/MCP server.
- `cordis.patch.yml` plus the package entry file, both inside the published package (`files`).
- `locale/en.json` / `locale/zh.json` display title and description, and a valid square icon.
- A `LICENSE` file that GitHub's licence detection recognises (plain MIT text; third-party notices
  live in `NOTICE.md`), a public repository, and at least one release.
- GitHub repository topics: `dsh`, `dsh-plugin`, `deepseek-harness`, `deepseek-ai`, `mcp`, plus the
  domain topics (`xerj`, `search-engine`, `code-search`, `rag`, `agent-memory`, `elasticsearch`).
- Submit to [Open Plugin Market](https://github.com/polang233/dsh-plugin-index/issues/new?template=plugin-add.yml)
  with the repository URL, version and pinned commit for a non-npm package. Other indexes
  (dpharness.com, dshmarketplace.dev) crawl public repositories and the `dsh-plugin` topic.
- After a listing exists, add its badge to the README; badges are rendered from the listed package
  name, so do not add one before the entry is live.

