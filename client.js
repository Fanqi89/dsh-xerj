// dsh-xerj — Client half: one settings section (Settings → dsh-xerj).
//
// Thin view over the Host API:
//   GET  /dsh-xerj/api/status     readiness, node, workspaces, jobs, tools switch
//   POST /dsh-xerj/api/node       { action: start|stop|restart, embedMode? }
//   POST /dsh-xerj/api/index      { folder, prefix }
//   GET  /dsh-xerj/api/job?id=…   index job progress
//   POST /dsh-xerj/api/job        { id, action: cancel }
//   POST /dsh-xerj/api/tools      { enabled } — load/unload the XERJ tools
//   GET  /dsh-xerj/api/update     current/latest version, update job
//   POST /dsh-xerj/api/update     { action: install }
//   POST /dsh-xerj/api/restart    restart the Harness
window.__ModuleLoader__.load({
  id: 'dsh-xerj',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const BASE = '/dsh-xerj/api'
    const LANG_KEY = 'dsh-xerj:lang'
    const STRINGS = {
      zh: {
        title: 'XERJ 搜索',
        subtitle: '本地节点、嵌入后端、工作区索引与插件更新',
        refresh: '刷新',
        loading: '读取状态…',
        tools: 'XERJ 工具',
        toolsOn: '已开启',
        toolsOff: '已关闭',
        toolsOnHint: 'Host 4 个工具 + MCP 25 个工具会进入会话上下文。关闭后这些工具立即卸载，本页面保留。',
        toolsOffHint: 'XERJ 工具未加载，不占用会话上下文；打开后重新加载。',
        toggleOn: '开启',
        toggleOff: '关闭',
        toggling: '切换中…',
        node: '本地节点',
        nodeUp: '运行中',
        nodeDown: '未运行',
        start: '启动节点',
        stop: '停止节点',
        starting: '正在启动…',
        stopping: '正在停止…',
        binary: '二进制',
        notInstalled: '未安装（可用 xerj_install 工具下载）',
        checkBinary: '检查',
        checkingBinary: '检查中…',
        binaryFound: '已安装',
        binaryNotFound: '没有找到 xerj 二进制',
        installBinary: '安装最新版',
        installingBinary: '正在下载安装…',
        binaryTarget: '安装目录',
        binaryCheckHint: '点「检查」确认系统里有没有 xerj（Windows 上是 xerj.exe）；没有时右侧「安装最新版」可用。',
        binaryCheckDone: '检查完成',
        binaryInstallDone: '安装完成',
        binaryInstallFailed: '安装失败',
        binaryInstallHint: '从 GitHub 下载最新 XERJ Release，校验 SHA-256 后装到插件数据目录。下载可能需要几分钟，取决于网络和代理。',
        dataDir: '数据目录',
        url: '地址',
        indices: '索引',
        docs: '文档',
        embed: '嵌入后端',
        embedAuto: 'auto（有 proxy 用 proxy，否则 lexical）',
        embedLexical: 'lexical（词法，无需模型）',
        embedNeural: 'neural（本地模型）',
        embedProxy: 'proxy（外部兼容接口）',
        applyMode: '应用并重启节点',
        applying: '正在应用…',
        modeHint: '切换嵌入后端会让现有索引失效，重启后需要重新索引该工作区。',
        indexing: '索引工作区',
        folder: '目录',
        prefix: '索引前缀',
        useCurrent: '用当前工作区',
        index: '建立索引',
        indexingNow: '正在索引…',
        cancel: '取消',
        jobDone: '完成',
        jobFailed: '失败',
        jobCancelled: '已取消',
        jobRunning: '运行中',
        jobEmpty: '还没有索引任务。选择目录后点「建立索引」。',
        log: '输出',
        error: '出错了',
        hint: '节点数据目录在插件数据区，不在工作区内；autoindex 不会扫描它。',
        none: '—',
        probeError: '无法连接',
        checkUpdate: '检查更新',
        checking: '检查中…',
        upToDate: '已是最新版本',
        updateTitle: '发现新版本',
        updateText: '当前版本 {current}，最新版本 {latest}。',
        updateNotes: '更新说明',
        updateInstall: '安装',
        updateCancel: '取消',
        installing: '正在安装…',
        installDone: '安装完成，正在重启 DSH…',
        restartWait: 'DSH 正在重启，页面稍后会自动恢复。',
        installFailed: '安装失败',
        devCopy: '当前是本地 link: 安装；更新会把它替换成 GitHub 发布版。',
        updateCommand: '将执行',
      },
      en: {
        title: 'XERJ search',
        subtitle: 'Local node, embedding backend, workspace indexing and updates',
        refresh: 'Refresh',
        loading: 'Reading status…',
        tools: 'XERJ tools',
        toolsOn: 'on',
        toolsOff: 'off',
        toolsOnHint: '4 Host tools + 25 MCP tools sit in the session context. Turning them off unloads them immediately; this page stays.',
        toolsOffHint: 'XERJ tools are unloaded, so they cost no context. Turn them on to reload.',
        toggleOn: 'Turn on',
        toggleOff: 'Turn off',
        toggling: 'Switching…',
        node: 'Local node',
        nodeUp: 'running',
        nodeDown: 'stopped',
        start: 'Start node',
        stop: 'Stop node',
        starting: 'Starting…',
        stopping: 'Stopping…',
        binary: 'Binary',
        notInstalled: 'not installed (use the xerj_install tool)',
        checkBinary: 'Check',
        checkingBinary: 'Checking…',
        binaryFound: 'installed',
        binaryNotFound: 'no xerj binary found',
        installBinary: 'Install latest',
        installingBinary: 'Downloading and installing…',
        binaryTarget: 'Install to',
        binaryCheckHint: 'Press Check to look for xerj (xerj.exe on Windows); Install latest becomes available when it is missing.',
        binaryCheckDone: 'Check complete',
        binaryInstallDone: 'Installed',
        binaryInstallFailed: 'Install failed',
        binaryInstallHint: 'Downloads the latest XERJ GitHub release, verifies its SHA-256 and installs it into the plugin data directory. This can take a few minutes depending on the network and proxy.',        dataDir: 'Data directory',
        url: 'URL',
        indices: 'Indices',
        docs: 'Docs',
        embed: 'Embedding backend',
        embedAuto: 'auto (proxy when configured, else lexical)',
        embedLexical: 'lexical (keywords, no model)',
        embedNeural: 'neural (local model)',
        embedProxy: 'proxy (OpenAI-compatible endpoint)',
        applyMode: 'Apply and restart node',
        applying: 'Applying…',
        modeHint: 'Changing the backend invalidates the existing vector index: restart, then re-index the workspace.',
        indexing: 'Index a workspace',
        folder: 'Folder',
        prefix: 'Index prefix',
        useCurrent: 'Use current workspace',
        index: 'Index folder',
        indexingNow: 'Indexing…',
        cancel: 'Cancel',
        jobDone: 'done',
        jobFailed: 'failed',
        jobCancelled: 'cancelled',
        jobRunning: 'running',
        jobEmpty: 'No index job yet. Pick a folder and press “Index folder”.',
        log: 'Output',
        error: 'Error',
        hint: 'The node data directory lives in the plugin data area, not in the workspace, so autoindex never scans it.',
        none: '—',
        probeError: 'unreachable',
        checkUpdate: 'Check for updates',
        checking: 'Checking…',
        upToDate: 'Already on the latest version',
        updateTitle: 'Update available',
        updateText: 'Installed {current}; latest is {latest}.',
        updateNotes: 'Release notes',
        updateInstall: 'Install',
        updateCancel: 'Cancel',
        installing: 'Installing…',
        installDone: 'Installed. Restarting the Harness…',
        restartWait: 'The Harness is restarting; this page will come back shortly.',
        installFailed: 'Install failed',
        devCopy: 'This is a local link: install; updating replaces it with the GitHub release.',
        updateCommand: 'Will run',
      },
    }

    const CSS = `
      .dshx { display: flex; flex-direction: column; gap: 14px; padding: 18px 20px 24px; max-width: 900px; color: var(--dsw-alias-label-primary, inherit); font-size: 13px; }
      .dshx-head { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
      .dshx-title { font-size: 16px; font-weight: 650; }
      .dshx-sub { color: var(--dsw-alias-label-secondary, #888); }
      .dshx-spacer { flex: 1; }
      .dshx-card { border: 1px solid var(--dsw-alias-border-l1, rgba(128,128,128,.28)); border-radius: 10px; background: var(--dsw-alias-bg-layer-1, transparent); padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; }
      .dshx-row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
      .dshx-label { color: var(--dsw-alias-label-secondary, #888); min-width: 92px; }
      .dshx-binary-value { flex: 1 1 320px; min-width: 0; }
      .dshx-mono { font-family: var(--dsw-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace); font-size: 12px; word-break: break-all; }
      .dshx-dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; flex: none; }
      .dshx-dot.up { background: var(--dsw-alias-state-success-primary, #3fb950); }
      .dshx-dot.down { background: var(--dsw-alias-state-idle-primary, #8b949e); }
      .dshx-dot.bad { background: var(--dsw-alias-state-error-primary, #f85149); }
      .dshx-btn { appearance: none; border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.45)); background: var(--dsw-alias-bg-layer-2, rgba(128,128,128,.08)); color: inherit; border-radius: 8px; padding: 6px 12px; font: inherit; cursor: pointer; }
      .dshx-btn:hover:not(:disabled) { border-color: var(--dsw-alias-brand-primary, #4c8dff); }
      .dshx-btn.primary { border-color: var(--dsw-alias-brand-primary, #4c8dff); color: var(--dsw-alias-brand-primary, #4c8dff); }
      .dshx-btn:disabled { opacity: .5; cursor: default; }
      .dshx-seg { display: inline-flex; border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.45)); border-radius: 8px; overflow: hidden; }
      .dshx-seg button { appearance: none; border: 0; background: transparent; color: inherit; padding: 5px 10px; font: inherit; cursor: pointer; }
      .dshx-seg button.active { background: var(--dsw-alias-brand-primary, #4c8dff); color: #fff; }
      .dshx-input, .dshx-select { appearance: none; border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.45)); background: var(--dsw-alias-bg-layer-2, rgba(128,128,128,.08)); color: inherit; border-radius: 8px; padding: 6px 10px; font: inherit; min-width: 0; }
      .dshx-input { flex: 1 1 320px; }
      .dshx-select { flex: 0 0 auto; }
      .dshx-hint { color: var(--dsw-alias-label-secondary, #888); font-size: 12px; line-height: 1.5; }
      .dshx-notice { border-radius: 8px; padding: 8px 12px; border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.45)); color: var(--dsw-alias-label-secondary, #888); }
      .dshx-error { border: 1px solid var(--dsw-alias-state-error-primary, #f85149); color: var(--dsw-alias-state-error-primary, #f85149); border-radius: 8px; padding: 8px 12px; background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #f85149) 8%, transparent); }
      .dshx-log { margin: 0; max-height: 220px; overflow: auto; background: var(--dsw-alias-bg-base, rgba(0,0,0,.25)); border: 1px solid var(--dsw-alias-border-l1, rgba(128,128,128,.28)); border-radius: 8px; padding: 10px 12px; font-family: var(--dsw-font-mono, ui-monospace, monospace); font-size: 12px; line-height: 1.5; white-space: pre-wrap; word-break: break-word; }
      .dshx-badge { border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.45)); border-radius: 999px; padding: 1px 8px; font-size: 12px; color: var(--dsw-alias-label-secondary, #888); }
      .dshx-switch { position: relative; width: 42px; height: 22px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.45)); background: var(--dsw-alias-bg-layer-2, rgba(128,128,128,.18)); cursor: pointer; padding: 0; }
      .dshx-switch span { position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: var(--dsw-alias-label-secondary, #aaa); transition: left .15s ease, background .15s ease; }
      .dshx-switch.on { border-color: var(--dsw-alias-brand-primary, #4c8dff); background: color-mix(in srgb, var(--dsw-alias-brand-primary, #4c8dff) 28%, transparent); }
      .dshx-switch.on span { left: 22px; background: var(--dsw-alias-brand-primary, #4c8dff); }
      .dshx-modal-backdrop { position: fixed; inset: 0; background: rgba(0,0,0,.45); display: flex; align-items: center; justify-content: center; z-index: 1000; padding: 20px; }
      .dshx-modal { width: min(520px, 100%); border-radius: 12px; border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.45)); background: var(--dsw-alias-bg-overlay, #1f1f1f); padding: 18px 20px; display: flex; flex-direction: column; gap: 12px; box-shadow: 0 18px 48px rgba(0,0,0,.35); }
      .dshx-modal-title { font-size: 16px; font-weight: 650; }
      .dshx-notes { margin: 0; max-height: 180px; overflow: auto; white-space: pre-wrap; word-break: break-word; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-secondary, #888); border: 1px solid var(--dsw-alias-border-l1, rgba(128,128,128,.28)); border-radius: 8px; padding: 10px 12px; }
      .dshx-actions { display: flex; justify-content: flex-end; gap: 8px; }
    `

    async function api(path, options = {}) {
      const headers = { accept: 'application/json', ...(options.headers || {}) }
      if (options.body !== undefined && !headers['content-type']) headers['content-type'] = 'application/json'
      const response = await fetch(BASE + path, { credentials: 'same-origin', ...options, headers })
      let body = null
      try {
        body = await response.json()
      } catch {
        /* non-JSON response */
      }
      if (!response.ok) {
        const message = body && body.error ? body.error : `HTTP ${response.status}`
        throw new Error(message)
      }
      return body
    }

    function readLang() {
      try {
        const stored = window.localStorage.getItem(LANG_KEY)
        if (stored === 'zh' || stored === 'en') return stored
      } catch {
        /* storage can be unavailable */
      }
      return (typeof navigator !== 'undefined' && String(navigator.language || '').toLowerCase().startsWith('zh')) ? 'zh' : 'en'
    }

    function format(text, values) {
      return String(text).replace(/\{(\w+)\}/g, (match, key) => (values && values[key] !== undefined ? String(values[key]) : match))
    }

    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

    function Row({ label, children }) {
      return h('div', { className: 'dshx-row' }, h('span', { className: 'dshx-label' }, label), h('span', null, children))
    }

    function Section() {
      const [lang, setLang] = React.useState(readLang)
      const t = STRINGS[lang] || STRINGS.en
      const [phase, setPhase] = React.useState('loading')
      const [data, setData] = React.useState(null)
      const [error, setError] = React.useState('')
      const [notice, setNotice] = React.useState('')
      const [busy, setBusy] = React.useState('')
      const [folder, setFolder] = React.useState('')
      const [prefix, setPrefix] = React.useState('')
      const [mode, setMode] = React.useState('auto')
      const [job, setJob] = React.useState(null)
      const [checking, setChecking] = React.useState(false)
      const [update, setUpdate] = React.useState(null)
      const [modal, setModal] = React.useState(false)
      const [installPhase, setInstallPhase] = React.useState('idle')
      const [installText, setInstallText] = React.useState('')
      const [restarting, setRestarting] = React.useState(false)
      const [binaryCheck, setBinaryCheck] = React.useState(null)
      const [binaryBusy, setBinaryBusy] = React.useState('')
      const [binaryJob, setBinaryJob] = React.useState(null)
      const initialised = React.useRef(false)

      const changeLang = (next) => {
        setLang(next)
        try {
          window.localStorage.setItem(LANG_KEY, next)
        } catch {
          /* ignore */
        }
      }

      const load = React.useCallback(async () => {
        try {
          const next = await api('/status')
          setData(next)
          setPhase('ready')
          if (!initialised.current) {
            initialised.current = true
            const candidate = next.lastFolder || (next.workspaces && next.workspaces.defaultDirectory) || ''
            setFolder(candidate)
            setPrefix(next.lastPrefix || '')
            setMode(next.embedMode || 'auto')
          }
          const running = (next.jobs || []).find((entry) => entry.status === 'running')
          if (running) setJob((current) => (current && current.id === running.id ? current : running))
        } catch (cause) {
          setPhase('error')
          setError(String((cause && cause.message) || cause))
        }
      }, [])

      React.useEffect(() => {
        let disposed = false
        const tick = () => {
          if (disposed || document.visibilityState === 'hidden') return
          load()
        }
        tick()
        const timer = setInterval(tick, 6000)
        return () => {
          disposed = true
          clearInterval(timer)
        }
      }, [load])

      React.useEffect(() => {
        if (!job || job.status !== 'running') return undefined
        let disposed = false
        const tick = () => {
          if (disposed || document.visibilityState === 'hidden') return
          api(`/job?id=${encodeURIComponent(job.id)}`)
            .then((value) => {
              if (value && value.job) setJob(value.job)
            })
            .catch(() => { /* the next status poll reconciles */ })
        }
        tick()
        const timer = setInterval(tick, 2000)
        return () => {
          disposed = true
          clearInterval(timer)
        }
      }, [job && job.id])

      const run = async (label, operation) => {
        if (busy) return
        setBusy(label)
        setError('')
        try {
          await operation()
          await load()
        } catch (cause) {
          setError(String((cause && cause.message) || cause))
        } finally {
          setBusy('')
        }
      }

      const checkUpdate = async () => {
        if (checking) return
        setChecking(true)
        setError('')
        setNotice('')
        try {
          const value = await api('/update?force=1')
          if (value.hasUpdate) {
            setUpdate(value)
            setInstallPhase('idle')
            setInstallText('')
            setModal(true)
          } else {
            setNotice(`${t.upToDate} (${value.current.version})`)
          }
        } catch (cause) {
          setError(String((cause && cause.message) || cause))
        } finally {
          setChecking(false)
        }
      }

      const installUpdate = async () => {
        if (!update || installPhase !== 'idle') return
        setInstallPhase('installing')
        setInstallText('')
        try {
          await api('/update', { method: 'POST', body: JSON.stringify({ action: 'install' }) })
          for (let index = 0; index < 90; index += 1) {
            await sleep(800)
            const report = await api('/update')
            const snapshot = report && report.job ? report.job : null
            if (snapshot && snapshot.detail) setInstallText(snapshot.detail)
            if (snapshot && snapshot.status === 'error') throw new Error(snapshot.error || 'install failed')
            if (snapshot && snapshot.status === 'done') {
              if (snapshot.result && snapshot.result.installed) {
                setInstallPhase('restarting')
                setRestarting(true)
                const result = await api('/restart', { method: 'POST' })
                if (result && result.ok === false) throw new Error(result.error || 'restart failed')
                return
              }
              setModal(false)
              setInstallPhase('idle')
              setNotice(`${t.upToDate} (${report.current.version})`)
              return
            }
          }
          throw new Error('the install did not finish in time')
        } catch (cause) {
          setInstallPhase('error')
          setInstallText(String((cause && cause.message) || cause))
        }
      }

      const toggleTools = () => {
        const enabled = !(data && data.tools && data.tools.enabled)
        run('tools', async () => {
          await api('/tools', { method: 'POST', body: JSON.stringify({ enabled }) })
        })
      }

      const checkBinary = async () => {
        if (binaryBusy) return
        setBinaryBusy('check')
        setError('')
        setNotice('')
        try {
          const value = await api('/binary')
          const found = value && value.binary ? value.binary : null
          setBinaryCheck(found)
          if (found && found.installed) {
            setNotice(`${t.binaryCheckDone}: ${t.binaryFound} · xerj ${found.version || ''} · ${found.path || ''}`.trim())
          } else {
            setNotice(`${t.binaryCheckDone}: ${t.binaryNotFound}`)
          }
        } catch (cause) {
          setError(String((cause && cause.message) || cause))
        } finally {
          setBinaryBusy('')
        }
      }

      const installBinary = async () => {
        if (binaryBusy || !binaryCheck || binaryCheck.installed) return
        setBinaryBusy('install')
        setError('')
        setNotice('')
        setBinaryJob(null)
        try {
          const started = await api('/binary', { method: 'POST', body: JSON.stringify({ action: 'install', version: 'latest' }) })
          let snapshot = (started && started.job) || null
          setBinaryJob(snapshot)
          let value = null
          for (let index = 0; index < 600; index += 1) {
            await sleep(1500)
            value = await api('/binary')
            snapshot = (value && value.job) || snapshot
            setBinaryJob(snapshot)
            if (snapshot && snapshot.status === 'error') throw new Error(snapshot.error || 'install failed')
            if (snapshot && snapshot.status === 'done') {
              const installed = (value && value.binary) || null
              setBinaryCheck(installed)
              const version = (snapshot.result && snapshot.result.version) || (installed && installed.version) || ''
              setNotice(`${t.binaryInstallDone}: xerj ${version}`.trim())
              await load()
              return
            }
          }
          throw new Error('the install did not finish in time')
        } catch (cause) {
          setError(`${t.binaryInstallFailed}: ${String((cause && cause.message) || cause)}`)
        } finally {
          setBinaryBusy('')
        }
      }

      const node = (data && data.node) || null
      const binary = (data && data.binary) || null
      const running = Boolean(node && node.reachable)
      const indices = node && node.indices ? node.indices : null
      const currentWorkspace = (data && data.workspaces && data.workspaces.defaultDirectory) || ''
      const toolsEnabled = Boolean(data && data.tools && data.tools.enabled)
      const mcpEnabled = data && data.tools ? data.tools.mcpEnabled : null
      const jobStatusLabel = job
        ? job.status === 'done' ? t.jobDone : job.status === 'failed' ? t.jobFailed : job.status === 'cancelled' ? t.jobCancelled : t.jobRunning
        : ''

      if (phase === 'loading' && !data) {
        return h('div', { className: 'dshx' }, h('style', null, CSS), h('div', { className: 'dshx-sub' }, t.loading))
      }

      return h('div', { className: 'dshx' },
        h('style', null, CSS),
        h('div', { className: 'dshx-head' },
          h('span', { className: 'dshx-title' }, t.title),
          h('span', { className: 'dshx-sub' }, t.subtitle),
          data && data.packageVersion ? h('span', { className: 'dshx-badge' }, `v${data.packageVersion}`) : null,
          h('span', { className: 'dshx-spacer' }),
          h('div', { className: 'dshx-seg' },
            h('button', { className: lang === 'zh' ? 'active' : '', onClick: () => changeLang('zh') }, '中文'),
            h('button', { className: lang === 'en' ? 'active' : '', onClick: () => changeLang('en') }, 'English')),
          h('button', { className: 'dshx-btn', disabled: checking, onClick: checkUpdate }, checking ? t.checking : t.checkUpdate),
          h('button', { className: 'dshx-btn', onClick: () => load() }, t.refresh)),

        notice ? h('div', { className: 'dshx-notice' }, notice) : null,
        error ? h('div', { className: 'dshx-error' }, `${t.error}: ${error}`) : null,
        restarting ? h('div', { className: 'dshx-notice' }, t.restartWait) : null,

        // --- tools switch -----------------------------------------------------------------
        h('div', { className: 'dshx-card' },
          h('div', { className: 'dshx-row' },
            h('span', { className: 'dshx-title', style: { fontSize: 14 } }, t.tools),
            h('button', {
              className: `dshx-switch ${toolsEnabled ? 'on' : ''}`,
              role: 'switch',
              'aria-checked': toolsEnabled,
              disabled: Boolean(busy),
              onClick: toggleTools,
            }, h('span', null)),
            h('span', null, toolsEnabled ? t.toolsOn : t.toolsOff),
            mcpEnabled === false ? h('span', { className: 'dshx-badge' }, 'MCP off') : null,
            h('span', { className: 'dshx-spacer' }),
            h('button', { className: 'dshx-btn', disabled: Boolean(busy), onClick: toggleTools },
              busy === 'tools' ? t.toggling : toolsEnabled ? t.toggleOff : t.toggleOn)),
          h('div', { className: 'dshx-hint' }, toolsEnabled ? t.toolsOnHint : t.toolsOffHint)),

        // --- local node -------------------------------------------------------------------
        h('div', { className: 'dshx-card' },
          h('div', { className: 'dshx-row' },
            h('span', { className: 'dshx-title', style: { fontSize: 14 } }, t.node),
            h('span', { className: `dshx-dot ${running ? (node && node.healthy ? 'up' : 'bad') : 'down'}` }),
            h('span', null, running ? `${t.nodeUp}${node && node.health && node.health.status ? ` · ${node.health.status}` : ''}` : t.nodeDown),
            running && node && node.pid ? h('span', { className: 'dshx-badge' }, `PID ${node.pid}`) : null,
            h('span', { className: 'dshx-spacer' }),
            h('button', { className: 'dshx-btn primary', disabled: Boolean(busy) || running || !binary || !binary.installed, onClick: () => run('start', () => api('/node', { method: 'POST', body: JSON.stringify({ action: 'start', embedMode: mode }) })) }, busy === 'start' ? t.starting : t.start),
            h('button', { className: 'dshx-btn', disabled: Boolean(busy) || !running, onClick: () => run('stop', () => api('/node', { method: 'POST', body: JSON.stringify({ action: 'stop' }) })) }, busy === 'stop' ? t.stopping : t.stop)),
          h('div', { className: 'dshx-row' },
            h('span', { className: 'dshx-label' }, t.binary),
            h('span', { className: 'dshx-binary-value' },
              binary && binary.installed
                ? h('span', { className: 'dshx-mono' }, `${binary.version ? `xerj ${binary.version}` : 'xerj'} · ${binary.path}`)
                : h('span', { className: 'dshx-sub' }, t.notInstalled)),
            h('span', { className: 'dshx-spacer' }),
            h('button', {
              className: 'dshx-btn',
              disabled: binaryBusy === 'check' || binaryBusy === 'install',
              onClick: checkBinary,
            }, binaryBusy === 'check' ? t.checkingBinary : t.checkBinary),
            h('button', {
              className: 'dshx-btn primary',
              disabled: binaryBusy === 'install' || !binaryCheck || binaryCheck.installed,
              onClick: installBinary,
            }, binaryBusy === 'install' ? t.installingBinary : t.installBinary)),
          h('div', { className: 'dshx-hint' },
            binaryCheck
              ? binaryCheck.installed
                ? `${t.binaryCheckDone}: ${t.binaryFound} · xerj ${binaryCheck.version || ''} · ${binaryCheck.path || ''}`.trim()
                : `${t.binaryCheckDone}: ${t.binaryNotFound} · ${t.binaryTarget}: ${binaryCheck.target}`
              : t.binaryCheckHint),
          binaryCheck && !binaryCheck.installed ? h('div', { className: 'dshx-hint' }, t.binaryInstallHint) : null,
          binaryJob && binaryJob.status === 'running'
            ? h('div', { className: 'dshx-hint' }, `${t.installingBinary} ${binaryJob.detail || ''}`.trim())
            : null,
          binaryJob && binaryJob.status === 'running'
            ? h('pre', { className: 'dshx-log' }, binaryJob.logTail || binaryJob.detail || '')
            : null,
          binaryJob && binaryJob.status === 'error'
            ? h('div', { className: 'dshx-error' }, `${t.binaryInstallFailed}: ${binaryJob.error || ''}`)
            : null,
          h(Row, { label: t.url }, h('span', { className: 'dshx-mono' }, node ? node.url : t.none)),
          h(Row, { label: t.dataDir }, h('span', { className: 'dshx-mono' }, node ? node.dataDir : t.none)),
          h(Row, { label: t.indices },
            h('span', null, indices
              ? `${indices.userCount ?? '?'} ${t.indices} · ${indices.userDocs ?? '?'} ${t.docs}`
              : (node && node.error ? `${t.probeError}: ${node.error}` : t.none)))),

        // --- embedding backend ------------------------------------------------------------
        h('div', { className: 'dshx-card' },
          h('div', { className: 'dshx-row' },
            h('span', { className: 'dshx-title', style: { fontSize: 14 } }, t.embed),
            h('select', {
              className: 'dshx-select',
              value: mode,
              disabled: Boolean(busy),
              onChange: (event) => setMode(event.target.value),
            },
              ['auto', 'lexical', 'neural', 'proxy'].map((value) => h('option', { key: value, value }, value === 'auto' ? t.embedAuto : value === 'lexical' ? t.embedLexical : value === 'neural' ? t.embedNeural : t.embedProxy))),
            h('button', {
              className: 'dshx-btn',
              disabled: Boolean(busy) || !binary || !binary.installed,
              onClick: () => run('restart', () => api('/node', { method: 'POST', body: JSON.stringify({ action: 'restart', embedMode: mode }) })),
            }, busy === 'restart' ? t.applying : t.applyMode)),
          h('div', { className: 'dshx-hint' }, t.modeHint)),

        // --- index a workspace ------------------------------------------------------------
        h('div', { className: 'dshx-card' },
          h('div', { className: 'dshx-row' },
            h('span', { className: 'dshx-title', style: { fontSize: 14 } }, t.indexing),
            currentWorkspace ? h('button', { className: 'dshx-btn', disabled: Boolean(busy), onClick: () => setFolder(currentWorkspace) }, t.useCurrent) : null),
          h('div', { className: 'dshx-row' },
            h('input', {
              className: 'dshx-input',
              value: folder,
              spellCheck: false,
              placeholder: t.folder,
              disabled: Boolean(busy),
              onChange: (event) => setFolder(event.target.value),
            }),
            h('input', {
              className: 'dshx-input',
              style: { flex: '0 1 170px' },
              value: prefix,
              spellCheck: false,
              placeholder: t.prefix,
              disabled: Boolean(busy),
              onChange: (event) => setPrefix(event.target.value),
            }),
            h('button', {
              className: 'dshx-btn primary',
              disabled: Boolean(busy) || !folder.trim(),
              onClick: () => run('index', async () => {
                const body = { folder: folder.trim() }
                if (prefix.trim()) body.prefix = prefix.trim()
                const value = await api('/index', { method: 'POST', body: JSON.stringify(body) })
                setJob(value.job)
              }),
            }, busy === 'index' ? t.indexingNow : t.index)),
          h('div', { className: 'dshx-hint' }, t.hint),

          job
            ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
                h('div', { className: 'dshx-row' },
                  h('span', { className: 'dshx-badge' }, jobStatusLabel),
                  h('span', { className: 'dshx-mono' }, `${job.folder}  ·  --prefix ${job.prefix}`),
                  job.status === 'running'
                    ? h('button', { className: 'dshx-btn', disabled: Boolean(busy), onClick: () => run('cancel', async () => {
                        const value = await api('/job', { method: 'POST', body: JSON.stringify({ id: job.id, action: 'cancel' }) })
                        setJob(value.job)
                      }) }, t.cancel)
                    : null),
                job.error ? h('div', { className: 'dshx-hint', style: { color: 'var(--dsw-alias-state-error-primary, #f85149)' } }, job.error) : null,
                h('pre', { className: 'dshx-log' }, (job.logTail || '').trim() || t.jobEmpty))
            : h('div', { className: 'dshx-hint' }, t.jobEmpty)),

        // --- update modal -----------------------------------------------------------------
        modal && update
          ? h('div', { className: 'dshx-modal-backdrop', onClick: (event) => { if (event.target === event.currentTarget && installPhase === 'idle') setModal(false) } },
              h('div', { className: 'dshx-modal' },
                h('div', { className: 'dshx-modal-title' }, t.updateTitle),
                h('div', null, format(t.updateText, {
                  current: update.current ? update.current.version : '?',
                  latest: update.latest ? update.latest.version : '?',
                })),
                update.devCopy ? h('div', { className: 'dshx-hint' }, t.devCopy) : null,
                update.latest && update.latest.notes ? h('pre', { className: 'dshx-notes' }, update.latest.notes) : null,
                update.install && update.install.command ? h('div', { className: 'dshx-hint' }, `${t.updateCommand}: ${update.install.command}`) : null,
                installPhase === 'installing' ? h('div', { className: 'dshx-hint' }, `${t.installing} ${installText || ''}`.trim()) : null,
                installPhase === 'restarting' ? h('div', { className: 'dshx-notice' }, t.installDone) : null,
                installPhase === 'error' ? h('div', { className: 'dshx-error' }, `${t.installFailed}: ${installText}`) : null,
                h('div', { className: 'dshx-actions' },
                  h('button', { className: 'dshx-btn', disabled: installPhase !== 'idle', onClick: () => setModal(false) }, t.updateCancel),
                  h('button', { className: 'dshx-btn primary', disabled: installPhase !== 'idle', onClick: installUpdate }, installPhase === 'idle' ? t.updateInstall : t.installing))))
          : null
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'dsh-xerj',
          order: 130,
          label: () => 'dsh-xerj',
        }, Section))
      },
    }
  },
})
