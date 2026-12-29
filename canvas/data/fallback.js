// Repo-grounded fallback dataset conforming 100% to docs/Glassbox-V2-Contract.md.
// Automatically replaced the moment GPT's /api/v2/* backend daemon is online.

export const FALLBACK_WORKSPACE = {
  rootName: 'Glassbox',
  version: 'v2-preview-local',
  branch: 'main',
  dirtyFiles: ['studio/records.js', 'studio/app.js', 'server/login.js'],
  attachStatus: { connected: false },
  features: [
    {
      id: 'save-exploration',
      name: '保存探索与重开恢复',
      category: 'action',
      entry: { file: 'studio/app.js', line: 518, symbol: 'saveSnapshot' },
      fileCount: 3,
      hasRuntimeEvidence: true,
      diff: {
        status: 'modified',
        changedFiles: ['studio/records.js', 'studio/app.js'],
        hunkCount: 2,
        summary: '更新了 IndexedDB 写入键合并逻辑',
      },
    },
    {
      id: 'user-login',
      name: '用户登录与口令核对',
      category: 'route',
      entry: { file: 'web/login.js', line: 18, symbol: 'submitLogin' },
      fileCount: 4,
      hasRuntimeEvidence: true,
      diff: {
        status: 'modified',
        changedFiles: ['server/login.js'],
        hunkCount: 1,
        summary: '调整了口令失败时的会话拒绝路径',
      },
    },
    {
      id: 'task-create-shared',
      name: '新建任务与列表刷新',
      category: 'route',
      entry: { file: 'src/tasks/CreateModal.tsx', line: 64, symbol: 'onSubmitTask' },
      fileCount: 5,
      hasRuntimeEvidence: true,
      diff: {
        status: 'impacted',
        changedFiles: ['server/routes/tasks.ts'],
        hunkCount: 1,
        summary: '422 校验失败后仍触发列表 GET 刷新',
      },
    },
    {
      id: 'pool-contention',
      name: '搜索与导出线程池争用',
      category: 'job',
      entry: { file: 'checks/learning/shared-pool.py', line: 42, symbol: 'handle_search' },
      fileCount: 2,
      hasRuntimeEvidence: true,
    },
  ],
};

export const FALLBACK_GRAPHS = {
  'save-exploration': {
    featureId: 'save-exploration',
    version: 'v2-preview-local',
    summary: '点击保存只把当前快照按 ID 覆盖写入 IndexedDB；之后单纯切步骤不会更新存储。',
    nodes: [
      {
        id: 'save-trigger',
        kind: 'trigger',
        lane: 0,
        title: '点击「保存」按钮',
        subtitle: 'studio/app.js:518',
        tier: 'observed',
        tierNote: '来自本机浏览器实测记录',
        location: { file: 'studio/app.js', line: 518, symbol: 'saveButton.onclick' },
        snapshot: { preview: { context: '漫屿 · 第 6 / 9 步', control: '保存探索' } },
        metrics: [
          { label: '当前聚焦步骤', value: '第 6 步' },
          { label: '随后切换（未保存）', value: '第 3 步' },
        ],
        expandables: ['source'],
      },
      {
        id: 'save-snapshot',
        kind: 'handler',
        lane: 1,
        title: '构建快照对象',
        subtitle: 'studio/app.js:458 · makeSnapshot()',
        tier: 'observed',
        tierNote: '实测调用并核对字段',
        diffStatus: 'modified',
        location: { file: 'studio/app.js', line: 458, symbol: 'makeSnapshot' },
        metrics: [
          { label: '快照编号', value: 'rec-2026-01' },
          { label: '记录位置', value: 'focus: 6', delta: 'changed' },
        ],
        expandables: ['source', 'callers'],
      },
      {
        id: 'save-idb',
        kind: 'storage',
        lane: 2,
        title: '按编号写入 IndexedDB',
        subtitle: 'studio/records.js:20 · set()',
        tier: 'observed',
        tierNote: '事务 complete 事件已实测确认',
        diffStatus: 'modified',
        location: { file: 'studio/records.js', line: 20, symbol: 'set' },
        metrics: [
          { label: '写入方式', value: 'store.put(record)' },
          { label: '同 ID 提交 2 次后总条数', value: '1 条' },
        ],
        expandables: ['source', 'callers', 'experiment'],
      },
      {
        id: 'save-reopen',
        kind: 'state',
        lane: 3,
        title: '重开页面读回位置',
        subtitle: 'studio/records.js:19 · getAll()',
        tier: 'observed',
        tierNote: '关闭后新标签页实测读回',
        location: { file: 'studio/records.js', line: 19, symbol: 'getAll' },
        metrics: [
          { label: '读回位置', value: '第 6 步', delta: 'changed' },
          { label: '未保存的第 3 步', value: '未落盘' },
        ],
        expandables: ['source', 'timeline'],
      },
    ],
    edges: [
      { id: 'e1', from: 'save-trigger', to: 'save-snapshot', label: 'click', tier: 'observed' },
      { id: 'e2', from: 'save-snapshot', to: 'save-idb', label: 'put(id, snap)', tier: 'observed' },
      { id: 'e3', from: 'save-idb', to: 'save-reopen', label: '重开后读回', tier: 'observed' },
    ],
  },

  'user-login': {
    featureId: 'user-login',
    version: 'v2-preview-local',
    summary: '账号查到但口令不匹配，后端返回 401 且未签发会话 Cookie，页面停留在原表单。',
    nodes: [
      {
        id: 'login-ui',
        kind: 'trigger',
        lane: 0,
        title: '提交登录表单',
        subtitle: 'web/login.js:18',
        tier: 'observed',
        location: { file: 'web/login.js', line: 18, symbol: 'submitLogin' },
        snapshot: { preview: { context: '账号 linxia · 错误口令', control: '登录 →' } },
        metrics: [
          { label: '账号字段', value: 'linxia' },
          { label: '前端完整性检查', value: '通过' },
        ],
        expandables: ['source'],
      },
      {
        id: 'login-api',
        kind: 'network',
        lane: 1,
        title: '发送登录请求',
        subtitle: 'POST /api/login · HTTP 401',
        tier: 'observed',
        location: { file: 'web/api.js', line: 10, symbol: 'postLogin' },
        metrics: [
          { label: '响应状态', value: '401 Unauthorized', delta: 'error' },
          { label: 'Set-Cookie', value: '无' },
        ],
        expandables: ['source', 'timeline'],
      },
      {
        id: 'login-check',
        kind: 'handler',
        lane: 2,
        title: '核对口令与拒绝登录',
        subtitle: 'server/login.js:10 · login()',
        tier: 'observed',
        diffStatus: 'modified',
        location: { file: 'server/login.js', line: 10, symbol: 'login' },
        metrics: [
          { label: '查到账号', value: '是' },
          { label: '口令匹配', value: '否', delta: 'error' },
          { label: '创建会话', value: '跳过' },
        ],
        expandables: ['source', 'callers', 'experiment'],
      },
      {
        id: 'login-err',
        kind: 'state',
        lane: 3,
        title: '界面展示错误提示',
        subtitle: 'web/page.js:61',
        tier: 'observed',
        location: { file: 'web/page.js', line: 61, symbol: 'showError' },
        metrics: [
          { label: '页面跳转', value: '保持原页' },
          { label: '错误文案', value: '口令不匹配' },
        ],
        expandables: ['source'],
      },
    ],
    edges: [
      { id: 'le1', from: 'login-ui', to: 'login-api', label: 'fetch', tier: 'observed' },
      { id: 'le2', from: 'login-api', to: 'login-check', label: 'JSON body', tier: 'observed' },
      { id: 'le3', from: 'login-check', to: 'login-err', label: '401 响应', tier: 'observed' },
    ],
  },

  'task-create-shared': {
    featureId: 'task-create-shared',
    version: 'v2-preview-local',
    summary: '新建任务返回 422 校验失败且未写库，但前端随后仍请求了共享的 GET /api/tasks（200）。',
    nodes: [
      {
        id: 'task-ui',
        kind: 'trigger',
        lane: 0,
        title: '提交新建任务',
        subtitle: 'src/tasks/CreateModal.tsx:64',
        tier: 'observed',
        location: { file: 'src/tasks/CreateModal.tsx', line: 64, symbol: 'onSubmitTask' },
        snapshot: { preview: { context: '任务标题为空 · 表单提交', control: 'Create Task' } },
        metrics: [{ label: '提交方式', value: 'POST /api/tasks' }],
        expandables: ['source'],
      },
      {
        id: 'task-post',
        kind: 'network',
        lane: 1,
        title: '创建请求被拒绝',
        subtitle: 'POST /api/tasks · HTTP 422',
        tier: 'observed',
        diffStatus: 'modified',
        location: { file: 'server/routes/tasks.ts', line: 48, symbol: 'createTask' },
        metrics: [
          { label: '响应码', value: '422 Unprocessable', delta: 'error' },
          { label: '数据库写入', value: '0 行' },
        ],
        expandables: ['source', 'experiment'],
      },
      {
        id: 'task-get',
        kind: 'network',
        lane: 2,
        title: '共用接口：拉取任务列表',
        subtitle: 'GET /api/tasks · HTTP 200',
        tier: 'observed',
        location: { file: 'server/routes/tasks.ts', line: 22, symbol: 'listTasks' },
        metrics: [
          { label: '响应码', value: '200 OK', delta: 'changed' },
          { label: '共用此接口的操作', value: '4 项', delta: 'up' },
        ],
        expandables: ['source', 'callers', 'timeline'],
      },
      {
        id: 'task-db',
        kind: 'storage',
        lane: 3,
        title: 'SQLite 独立回读核验',
        subtitle: 'tasks 表 · 净变化 0 行',
        tier: 'observed',
        location: { file: 'server/db/tasks.ts', line: 14, symbol: 'selectAll' },
        metrics: [
          { label: '操作前 / 后行数', value: '1 → 1 行' },
          { label: '结论', value: '读到列表 ≠ 写入成功' },
        ],
        expandables: ['source'],
      },
    ],
    edges: [
      { id: 'te1', from: 'task-ui', to: 'task-post', label: 'POST', tier: 'observed' },
      { id: 'te2', from: 'task-post', to: 'task-get', label: 'finally 刷新', tier: 'observed', shared: true },
      { id: 'te3', from: 'task-get', to: 'task-db', label: 'SELECT', tier: 'observed' },
    ],
  },

  'pool-contention': {
    featureId: 'pool-contention',
    version: 'v2-preview-local',
    summary: '同为延迟 250ms：1 线程时卡在队列等待；2 线程加锁时卡在工作线程内部抢锁。',
    nodes: [
      {
        id: 'pool-req',
        kind: 'trigger',
        lane: 0,
        title: '同时发起导出与搜索',
        subtitle: 'checks/learning/shared-pool.py:42',
        tier: 'observed',
        location: { file: 'checks/learning/shared-pool.py', line: 42, symbol: 'handle_search' },
        metrics: [
          { label: '导出占用', value: '250 ms' },
          { label: '搜索触发延迟', value: '+20 ms' },
        ],
        expandables: ['source'],
      },
      {
        id: 'pool-queue',
        kind: 'thread',
        lane: 1,
        title: '工作线程池调度与锁争用',
        subtitle: 'ThreadPoolExecutor · Lock',
        tier: 'observed',
        location: { file: 'checks/learning/shared-pool.py', line: 55, symbol: 'run_with_lock' },
        metrics: [
          { label: '提交到开始', value: '0.27 ms' },
          { label: '开始到拿到锁', value: '250.43 ms', delta: 'error' },
        ],
        expandables: ['source', 'timeline', 'experiment'],
      },
      {
        id: 'pool-done',
        kind: 'state',
        lane: 2,
        title: '返回搜索结果',
        subtitle: 'HTTP 200 · 总耗时 251 ms',
        tier: 'observed',
        location: { file: 'checks/learning/shared-pool.py', line: 68, symbol: 'send_json' },
        metrics: [{ label: '加到 3 线程是否有用', value: '否（仍等锁）', delta: 'up' }],
        expandables: ['source'],
      },
    ],
    edges: [
      { id: 'pe1', from: 'pool-req', to: 'pool-queue', label: 'submit()', tier: 'observed' },
      { id: 'pe2', from: 'pool-queue', to: 'pool-done', label: 'release lock', tier: 'observed' },
    ],
  },
};

export const FALLBACK_EXPAND = {
  source: {
    'save-trigger': {
      location: { file: 'studio/app.js', line: 518 },
      note: '绑定保存按钮点击事件',
      lines: [
        { n: 516, text: '// 保存当前探索快照到本机浏览器' },
        { n: 517, text: "$('save').onclick = async () => {" },
        { n: 518, text: '  const snap = makeSnapshot(state.run, state.focus);', focus: true },
        { n: 519, text: '  await records.set(snap.id, snap);' },
        { n: 520, text: "  toast('已保存当前探索位置');" },
        { n: 521, text: '};' },
      ],
    },
    'save-snapshot': {
      location: { file: 'studio/app.js', line: 458 },
      note: '含最近 Git 改动（1 处）',
      lines: [
        { n: 456, text: 'export function makeSnapshot(run, focus) {' },
        { n: 457, text: '  return {' },
        { n: 458, text: '    id: run.savedId || run.id,', focus: true, diff: 'add' },
        { n: '', text: '    id: crypto.randomUUID(),', diff: 'del' },
        { n: 459, text: '    focus,' },
        { n: 460, text: '    version: project.version,' },
        { n: 461, text: '    updatedAt: Date.now(),' },
        { n: 462, text: '  };' },
        { n: 463, text: '}' },
      ],
    },
    'save-idb': {
      location: { file: 'studio/records.js', line: 20 },
      note: '使用同一主键 put 会覆盖旧记录',
      lines: [
        { n: 18, text: 'export async function set(id, record) {' },
        { n: 19, text: "  const tx = db.transaction('explorations', 'readwrite');" },
        { n: 20, text: "  tx.objectStore('explorations').put({ ...record, id });", focus: true, diff: 'add' },
        { n: 21, text: '  await done(tx);' },
        { n: 22, text: '}' },
      ],
    },
    'save-reopen': {
      location: { file: 'studio/records.js', line: 19 },
      note: '重开页面只从 IndexedDB 读回已提交记录',
      lines: [
        { n: 12, text: 'export async function getAll() {' },
        { n: 13, text: "  const tx = db.transaction('explorations', 'readonly');" },
        { n: 14, text: "  return await read(tx.objectStore('explorations').getAll());", focus: true },
        { n: 15, text: '}' },
      ],
    },
    'login-check': {
      location: { file: 'server/login.js', line: 10 },
      note: '含最近 Git 改动',
      lines: [
        { n: 8, text: 'const member = findMember(fields.account);' },
        { n: 9, text: '// 口令核对在查到账号后才执行' },
        { n: 10, text: 'const correct = member ? matches(fields.passcode, member) : false;', focus: true, diff: 'add' },
        { n: 11, text: 'if (!correct) return reply(401, { error: "口令不匹配" });' },
        { n: 12, text: 'const cookie = issueSession(member.id);' },
      ],
    },
    'task-get': {
      location: { file: 'server/routes/tasks.ts', line: 22 },
      note: '多个界面操作共用的列表读取路由',
      lines: [
        { n: 20, text: "router.get('/api/tasks', requireAuth, async (req, res) => {" },
        { n: 21, text: '  const rows = await db.tasks.selectAll(req.user.teamId);' },
        { n: 22, text: '  res.status(200).json({ tasks: rows });', focus: true },
        { n: 23, text: '});' },
      ],
    },
    'pool-queue': {
      location: { file: 'checks/learning/shared-pool.py', line: 55 },
      note: '两个接口争用同一把导出锁',
      lines: [
        { n: 53, text: 'def handle_search(use_lock: bool):' },
        { n: 54, text: '    started = perf_counter()' },
        { n: 55, text: '    with (shared_lock if use_lock else nullcontext()):', focus: true },
        { n: 56, text: '        acquired = perf_counter()' },
        { n: 57, text: '        return {"queue_ms": started - submitted, "lock_ms": acquired - started}' },
      ],
    },
  },
  callers: {
    'save-snapshot': {
      sharedBy: [
        { featureId: 'save-exploration', featureName: '点击顶栏「保存」', role: '主动保存当前步骤', callSite: { file: 'studio/app.js', line: 518 } },
        { featureId: 'user-login', featureName: '实验结果页「保存这次对照」', role: '连同实验判定一起写入', callSite: { file: 'studio/lab.js', line: 194 } },
      ],
    },
    'save-idb': {
      sharedBy: [
        { featureId: 'save-exploration', featureName: '保存探索位置', role: '按同一编号覆盖更新', callSite: { file: 'studio/app.js', line: 519 } },
        { featureId: 'user-login', featureName: '保存对照实验结果', role: '追加实验记录到同组', callSite: { file: 'studio/lab.js', line: 201 } },
        { featureId: 'task-create-shared', featureName: '全栈现场保存快照', role: '保存本次 9 条操作与源码版本', callSite: { file: 'studio/live/index.js', line: 142 } },
      ],
    },
    'login-check': {
      sharedBy: [
        { featureId: 'user-login', featureName: '正确口令登录', role: '通过并签发会话 Cookie', callSite: { file: 'server/login.js', line: 10 } },
        { featureId: 'user-login', featureName: '错误口令登录（当前）', role: '查到账号但比对返回 false', callSite: { file: 'server/login.js', line: 10 } },
        { featureId: 'user-login', featureName: '未登记账号登录', role: '短路跳过 matches()', callSite: { file: 'server/login.js', line: 10 } },
      ],
    },
    'task-get': {
      sharedBy: [
        { featureId: 'task-create-shared', featureName: '新建任务失败（422）', role: '仍触发列表刷新，未写库', callSite: { file: 'src/tasks/CreateModal.tsx', line: 79 } },
        { featureId: 'task-create-shared', featureName: '新建任务成功（201）', role: '写库 1 行后刷新列表', callSite: { file: 'src/tasks/CreateModal.tsx', line: 79 } },
        { featureId: 'user-login', featureName: '登录进入工作区', role: '首屏初始化拉取列表', callSite: { file: 'src/pages/Dashboard.tsx', line: 31 } },
        { featureId: 'task-create-shared', featureName: '编辑任务进度（PUT）', role: '更新后拉取最新列表', callSite: { file: 'src/tasks/TaskRow.tsx', line: 88 } },
      ],
    },
  },
  timeline: {
    'save-reopen': {
      totalMs: 42,
      lanes: [
        { name: '主线程 UI', kind: 'main', spans: [{ label: 'click 保存', startMs: 0, endMs: 5 }, { label: '切到第 3 步', startMs: 16, endMs: 21 }] },
        { name: 'IndexedDB', kind: 'db', spans: [{ label: 'put(focus: 6)', startMs: 4, endMs: 14 }, { label: '重开 getAll() → 6', startMs: 28, endMs: 39 }] },
      ],
    },
    'login-api': {
      totalMs: 28,
      lanes: [
        { name: '浏览器', kind: 'main', spans: [{ label: '校验表单', startMs: 0, endMs: 4 }, { label: '渲染 401 错误', startMs: 22, endMs: 27 }] },
        { name: 'HTTP /api', kind: 'network', spans: [{ label: 'POST /api/login', startMs: 4, endMs: 22, status: 'lock' }] },
        { name: 'SQLite', kind: 'db', spans: [{ label: 'SELECT member', startMs: 8, endMs: 15 }] },
      ],
    },
    'task-get': {
      totalMs: 68,
      lanes: [
        { name: '前端组件', kind: 'main', spans: [{ label: 'onSubmit', startMs: 0, endMs: 6 }, { label: 'finally: reload()', startMs: 26, endMs: 31 }] },
        { name: 'HTTP 接口', kind: 'network', spans: [{ label: 'POST 422', startMs: 6, endMs: 25, status: 'lock' }, { label: 'GET 200', startMs: 31, endMs: 62 }] },
        { name: '数据库', kind: 'db', spans: [{ label: '无写入', startMs: 12, endMs: 18, status: 'wait' }, { label: 'SELECT tasks', startMs: 38, endMs: 56 }] },
      ],
    },
    'pool-queue': {
      totalMs: 280,
      lanes: [
        { name: 'Worker #1', kind: 'worker', spans: [{ label: 'export() 持锁', startMs: 0, endMs: 250, status: 'lock' }] },
        { name: 'Worker #2', kind: 'worker', spans: [{ label: '等待 shared_lock', startMs: 20, endMs: 250, status: 'wait' }, { label: 'search 执行', startMs: 250, endMs: 274 }] },
      ],
    },
  },
  experiment: {
    'save-idb': {
      available: [
        { id: 'skip-second-save', kind: 'storage', label: '跳过第二次保存', description: '保持前一次第 2 步保存，跳过第 6 步保存', metric: '重开读回的位置' },
        { id: 'fork-save-id', kind: 'storage', label: '第二次保存换新编号', description: '不覆盖原记录，改用新 ID 写入', metric: '已保存记录总数' },
      ],
      results: {
        'skip-second-save': {
          changed: true,
          summary: '跳过第二次保存后，重开回到第 2 步而非第 6 步。',
          rows: [
            { name: '关闭前页面位置', baseline: '第 3 步', variant: '第 3 步', changed: false },
            { name: '重开读回位置', baseline: '第 6 步', variant: '第 2 步', changed: true },
            { name: 'IndexedDB 记录数', baseline: '1 条', variant: '1 条', changed: false },
          ],
        },
        'fork-save-id': {
          changed: true,
          summary: '换编号保存产生第 2 条记录，原记录仍停在第 2 步。',
          rows: [
            { name: '原记录重开位置', baseline: '第 6 步', variant: '第 2 步', changed: true },
            { name: 'IndexedDB 记录数', baseline: '1 条', variant: '2 条', changed: true },
          ],
        },
      },
    },
    'login-check': {
      available: [
        { id: 'fix-passcode', kind: 'input-boundary', label: '只将口令改为匹配值', description: '在独立 Worker 副本中仅替换口令字段', metric: '是否签发会话并进入手记' },
      ],
      results: {
        'fix-passcode': {
          changed: true,
          summary: '仅改口令后响应变为 200 并创建会话，原登录现场不受影响。',
          rows: [
            { name: '查到账号', baseline: '是', variant: '是', changed: false },
            { name: '口令匹配', baseline: '否', variant: '是', changed: true },
            { name: '创建会话', baseline: '否', variant: '是', changed: true },
            { name: '返回状态码', baseline: '401', variant: '200', changed: true },
          ],
        },
      },
    },
    'task-post': {
      available: [
        { id: 'omit-post', kind: 'network-mock', label: '补齐标题后对照省略 POST', description: '在隔离副本比较正常提交与跳过写入', metric: '数据库 tasks 行数' },
      ],
      results: {
        'omit-post': {
          changed: true,
          summary: '只有 POST 返回 201 时数据库才增加 1 行；GET 200 本身不写入。',
          rows: [
            { name: 'POST 响应状态', baseline: '201 Created', variant: '已跳过', changed: true },
            { name: 'GET /api/tasks', baseline: '200 OK', variant: '200 OK', changed: false },
            { name: '独立回读 tasks 行数', baseline: '2 行 (+1)', variant: '1 行 (+0)', changed: true },
          ],
        },
      },
    },
    'pool-queue': {
      available: [
        { id: 'add-worker-with-lock', kind: 'node-test', label: '保留共享锁，工作线程从 2 增至 3', description: '检验增加线程能否消除 250ms 等待', metric: '搜索拿到锁的等待时间' },
      ],
      results: {
        'add-worker-with-lock': {
          changed: false,
          summary: '增加到 3 个线程后依然等待 250.96ms，瓶颈在共享锁而非线程数。',
          rows: [
            { name: '提交到开始', baseline: '0.27 ms', variant: '0.24 ms', changed: false },
            { name: '开始到拿到锁', baseline: '250.43 ms', variant: '250.96 ms', changed: false },
          ],
        },
      },
    },
  },
};
