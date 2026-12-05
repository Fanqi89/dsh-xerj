// dsh-xerj — Client half: one settings section (Settings → dsh-xerj).
//
// The page is a thin view over the Host API in lib/ui.mjs:
//   GET  /dsh-xerj/api/status          readiness, node, workspaces, jobs
//   POST /dsh-xerj/api/node            { action: start|stop|restart, embedMode? }
//   POST /dsh-xerj/api/index           { folder, prefix } -> starts autoindex
//   GET  /dsh-xerj/api/job?id=…        one job's progress and log tail
//   POST /dsh-xerj/api/job             { id, action: cancel }
//
// Everything is same-origin; the cookie the Harness page already holds admits the requests and
// the Host handler refuses anonymous browser sessions.
window.__ModuleLoader__.load({
  id: 'dsh-xerj',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const BASE = '/dsh-xerj/api'
    const zh = (typeof navigator !== 'undefined' && String(navigator.language || '').toLowerCase().startsWith('zh'))
    const L = zh
      ? {
          title: 'XERJ 搜索',
          subtitle: '本地节点、嵌入后端与工作区索引',
          refresh: '刷新',
          loading: '读取状态…',
          node: '本地节点',
          nodeUp: '运行中',
          nodeDown: '未运行',
          nodeUnknown: '未知',
          start: '启动节点',
          stop: '停止节点',
          restart: '重启节点',
          starting: '正在启动…',
          stopping: '正在停止…',
          version: '版本',
          binary: '二进制',
          notInstalled: '未安装（可用 xerj_install 工具下载）',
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
          notRunning: '未运行',
          healthy: '健康',
          unhealthy: '异常',
          probeError: '无法连接',
        }
      : {
          title: 'XERJ search',
          subtitle: 'Local node, embedding backend and workspace indexing',
          refresh: 'Refresh',
          loading: 'Reading status…',
          node: 'Local node',
          nodeUp: 'running',
          nodeDown: 'stopped',
          nodeUnknown: 'unknown',
          start: 'Start node',
          stop: 'Stop node',
          restart: 'Restart node',
          starting: 'Starting…',
          stopping: 'Stopping…',
          version: 'Version',
          binary: 'Binary',
          notInstalled: 'not installed (use the xerj_install tool)',
          dataDir: 'Data directory',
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
          notRunning: 'not running',
          healthy: 'healthy',
          unhealthy: 'unhealthy',
          probeError: 'unreachable',
        }

    const CSS = `
      .dshx { display: flex; flex-direction: column; gap: 14px; padding: 18px 20px 24px; max-width: 860px; color: var(--dsw-alias-label-primary, inherit); font-size: 13px; }
      .dshx-head { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
      .dshx-title { font-size: 16px; font-weight: 650; }
      .dshx-sub { color: var(--dsw-alias-label-secondary, #888); }
      .dshx-card { border: 1px solid var(--dsw-alias-border-l1, rgba(128,128,128,.28)); border-radius: 10px; background: var(--dsw-alias-bg-layer-1, transparent); padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; }
      .dshx-row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
      .dshx-label { color: var(--dsw-alias-label-secondary, #888); min-width: 92px; }
      .dshx-mono { font-family: var(--dsw-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace); font-size: 12px; word-break: break-all; }
      .dshx-dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; flex: none; }
      .dshx-dot.up { background: var(--dsw-alias-state-success-primary, #3fb950); }
      .dshx-dot.down { background: var(--dsw-alias-state-idle-primary, #8b949e); }
      .dshx-dot.bad { background: var(--dsw-alias-state-error-primary, #f85149); }
      .dshx-btn { appearance: none; border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.45)); background: var(--dsw-alias-bg-layer-2, rgba(128,128,128,.08)); color: inherit; border-radius: 8px; padding: 6px 12px; font: inherit; cursor: pointer; }
      .dshx-btn:hover:not(:disabled) { border-color: var(--dsw-alias-brand-primary, #4c8dff); }
      .dshx-btn.primary { border-color: var(--dsw-alias-brand-primary, #4c8dff); color: var(--dsw-alias-brand-primary, #4c8dff); }
      .dshx-btn:disabled { opacity: .5; cursor: default; }
      .dshx-input, .dshx-select { appearance: none; border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.45)); background: var(--dsw-alias-bg-layer-2, rgba(128,128,128,.08)); color: inherit; border-radius: 8px; padding: 6px 10px; font: inherit; min-width: 0; }
      .dshx-input { flex: 1 1 320px; }
      .dshx-select { flex: 0 0 auto; }
      .dshx-hint { color: var(--dsw-alias-label-secondary, #888); font-size: 12px; line-height: 1.5; }
      .dshx-error { border: 1px solid var(--dsw-alias-state-error-primary, #f85149); color: var(--dsw-alias-state-error-primary, #f85149); border-radius: 8px; padding: 8px 12px; background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #f85149) 8%, transparent); }
      .dshx-log { margin: 0; max-height: 220px; overflow: auto; background: var(--dsw-alias-bg-base, rgba(0,0,0,.25)); border: 1px solid var(--dsw-alias-border-l1, rgba(128,128,128,.28)); border-radius: 8px; padding: 10px 12px; font-family: var(--dsw-font-mono, ui-monospace, monospace); font-size: 12px; line-height: 1.5; white-space: pre-wrap; word-break: break-word; }
      .dshx-badge { border: 1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.45)); border-radius: 999px; padding: 1px 8px; font-size: 12px; color: var(--dsw-alias-label-secondary, #888); }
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
        const error = new Error(message)
        error.status = response.status
        throw error
      }
      return body
    }

    function Row({ label, children }) {
      return h('div', { className: 'dshx-row' },
        h('span', { className: 'dshx-label' }, label),
        h('span', null, children))
    }

    function Section() {
      const [phase, setPhase] = React.useState('loading')
      const [data, setData] = React.useState(null)
      const [error, setError] = React.useState('')
      const [busy, setBusy] = React.useState('')
      const [folder, setFolder] = React.useState('')
      const [prefix, setPrefix] = React.useState('')
      const [mode, setMode] = React.useState('auto')
      const [job, setJob] = React.useState(null)
      const initialised = React.useRef(false)

      const load = React.useCallback(async () => {
        try {
          const next = await api('/status')
          setData(next)
          setPhase('ready')
          setError('')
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
            .catch(() => { /* the next status poll will reconcile */ })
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

      const node = (data && data.node) || null
      const binary = (data && data.binary) || null
      const running = Boolean(node && node.reachable)
      const canStart = Boolean(binary && binary.installed) && !running
      const indices = node && node.indices ? node.indices : null
      const currentWorkspace = (data && data.workspaces && data.workspaces.defaultDirectory) || ''
      const jobStatusLabel = job
        ? job.status === 'done' ? L.jobDone : job.status === 'failed' ? L.jobFailed : job.status === 'cancelled' ? L.jobCancelled : L.jobRunning
        : ''

      if (phase === 'loading' && !data) {
        return h('div', { className: 'dshx' }, h('style', null, CSS), h('div', { className: 'dshx-sub' }, L.loading))
      }

      return h('div', { className: 'dshx' },
        h('style', null, CSS),
        h('div', { className: 'dshx-head' },
          h('span', { className: 'dshx-title' }, L.title),
          h('span', { className: 'dshx-sub' }, L.subtitle),
          data && data.packageVersion ? h('span', { className: 'dshx-badge' }, `v${data.packageVersion}`) : null,
          h('button', { className: 'dshx-btn', onClick: () => load(), disabled: Boolean(busy) }, L.refresh)),

        error ? h('div', { className: 'dshx-error' }, `${L.error}: ${error}`) : null,

        // --- local node -------------------------------------------------------------------
        h('div', { className: 'dshx-card' },
          h('div', { className: 'dshx-row' },
            h('span', { className: 'dshx-title', style: { fontSize: 14 } }, L.node),
            h('span', { className: `dshx-dot ${running ? (node && node.healthy ? 'up' : 'bad') : 'down'}` }),
            h('span', null, running ? `${L.nodeUp}${node && node.health && node.health.status ? ` · ${node.health.status}` : ''}` : L.nodeDown),
            running && node && node.pid ? h('span', { className: 'dshx-badge' }, `PID ${node.pid}`) : null,
            h('span', { style: { flex: 1 } }),
            h('button', { className: 'dshx-btn primary', disabled: Boolean(busy) || !canStart, onClick: () => run('start', () => api('/node', { method: 'POST', body: JSON.stringify({ action: 'start', embedMode: mode }) })) }, busy === 'start' ? L.starting : L.start),
            h('button', { className: 'dshx-btn', disabled: Boolean(busy) || !running, onClick: () => run('stop', () => api('/node', { method: 'POST', body: JSON.stringify({ action: 'stop' }) })) }, busy === 'stop' ? L.stopping : L.stop)),
          h(Row, { label: L.binary },
            binary && binary.installed
              ? h('span', { className: 'dshx-mono' }, `${binary.version ? `xerj ${binary.version}` : 'xerj'} · ${binary.path}`)
              : h('span', { className: 'dshx-sub' }, L.notInstalled)),
          h(Row, { label: L.url }, h('span', { className: 'dshx-mono' }, node ? node.url : L.none)),
          h(Row, { label: L.dataDir }, h('span', { className: 'dshx-mono' }, node ? node.dataDir : L.none)),
          h(Row, { label: L.indices },
            h('span', null, indices
              ? `${indices.userCount ?? '?'} ${L.indices} · ${indices.userDocs ?? '?'} ${L.docs}`
              : (node && node.error ? `${L.probeError}: ${node.error}` : L.none)))),

        // --- embedding backend ------------------------------------------------------------
        h('div', { className: 'dshx-card' },
          h('div', { className: 'dshx-row' },
            h('span', { className: 'dshx-title', style: { fontSize: 14 } }, L.embed),
            h('select', {
              className: 'dshx-select',
              value: mode,
              disabled: Boolean(busy),
              onChange: (event) => setMode(event.target.value),
            },
              ['auto', 'lexical', 'neural', 'proxy'].map((value) => h('option', { key: value, value }, value === 'auto' ? L.embedAuto : value === 'lexical' ? L.embedLexical : value === 'neural' ? L.embedNeural : L.embedProxy))),
            h('button', {
              className: 'dshx-btn',
              disabled: Boolean(busy) || !binary || !binary.installed,
              onClick: () => run('restart', () => api('/node', { method: 'POST', body: JSON.stringify({ action: 'restart', embedMode: mode }) })),
            }, busy === 'restart' ? L.applying : L.applyMode)),
          h('div', { className: 'dshx-hint' }, L.modeHint)),

        // --- index a workspace ------------------------------------------------------------
        h('div', { className: 'dshx-card' },
          h('div', { className: 'dshx-row' },
            h('span', { className: 'dshx-title', style: { fontSize: 14 } }, L.indexing),
            currentWorkspace ? h('button', { className: 'dshx-btn', disabled: Boolean(busy), onClick: () => setFolder(currentWorkspace) }, L.useCurrent) : null),
          h('div', { className: 'dshx-row' },
            h('input', {
              className: 'dshx-input',
              value: folder,
              spellCheck: false,
              placeholder: L.folder,
              disabled: Boolean(busy),
              onChange: (event) => setFolder(event.target.value),
            }),
            h('input', {
              className: 'dshx-input',
              style: { flex: '0 1 170px' },
              value: prefix,
              spellCheck: false,
              placeholder: L.prefix,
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
            }, busy === 'index' ? L.indexingNow : L.index)),
          h('div', { className: 'dshx-hint' }, L.hint),

          job
            ? h('div', { className: 'dshx-card', style: { background: 'transparent', padding: 0, border: 'none', gap: 6 } },
                h('div', { className: 'dshx-row' },
                  h('span', { className: 'dshx-badge' }, jobStatusLabel),
                  h('span', { className: 'dshx-mono' }, `${job.folder}  ·  --prefix ${job.prefix}`),
                  job.status === 'running'
                    ? h('button', { className: 'dshx-btn', disabled: Boolean(busy), onClick: () => run('cancel', async () => {
                        const value = await api('/job', { method: 'POST', body: JSON.stringify({ id: job.id, action: 'cancel' }) })
                        setJob(value.job)
                      }) }, L.cancel)
                    : null),
                job.error ? h('div', { className: 'dshx-hint', style: { color: 'var(--dsw-alias-state-error-primary, #f85149)' } }, job.error) : null,
                h('pre', { className: 'dshx-log' }, (job.logTail || '').trim() || L.jobEmpty))
            : h('div', { className: 'dshx-hint' }, L.jobEmpty))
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
