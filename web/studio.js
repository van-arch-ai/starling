const runnable = () => [...d.squads, ...d.agents].filter((a) => a.canRun !== false && !a.archived)
const studioActions = new Set(
  'shortcut useShortcut eraseShortcut fillShortcut duplicate discard split accessAgent archiveAgent undoChange roomEdit docFolder editLive mergeLive reloadLive leaveLive downloadDraft abandonDraft retryRun displayOptions preferences importSkill floating env'.split(
    ' ',
  ),
)
const studioForms = new Set(
  'shortcut duplicate split accessAgent roomEdit docFolder displayOptions preferences importSkill discard'.split(
    ' ',
  ),
)
const appChoices = { status: '按状态', assignee: '按负责人', project: '按项目', priority: '按优先级' }
const orders = {
  priority: '优先级',
  created: '最近创建',
  updated: '最近更新',
  due: '截止日',
  title: '标题',
}
const prefKey = () => ['starling', acct().space, signed()].join('.')
const preferences = () => {
  try {
    return JSON.parse(localStorage.getItem(prefKey()) || '{}')
  } catch {
    return {}
  }
}
function keepPreference(next) {
  localStorage.setItem(prefKey(), JSON.stringify({ ...preferences(), ...next }))
}
const isWaiting = (t) => t.depends?.some((i) => task(i)?.status !== 'done')
const visibilityLabels = { private: '仅所有人', selected: '指定成员', team: '整个工作区' }
function studioPage() {
  if (route === 'shortcuts')
    return sectionPage(
      '快捷操作',
      '在任务右侧直接执行常用请求，也可以在评论框输入 /，先编辑再发送。',
      renderRows(
        d.shortcuts.map((x) =>
          blockLine(
            'zap',
            x.name,
            (x.team ? '团队' : '仅自己') +
              ' · ' +
              (x.target ? who(x.target) : '仅发布评论') +
              ' · ' +
              x.body,
            !x.team || isAdmin()
              ? tool('shortcut/' + x.id, 'pencil', '编辑') +
                  tool('eraseShortcut/' + x.id, 'trash-2', '删除')
              : '',
          ),
        ),
        '还没有常用请求',
      ),
      newBtn('shortcut', '新建快捷操作'),
    )
  if (route === 'recycle')
    return sectionPage(
      '任务回收站',
      '任务、讨论和执行历史一起保留，可随时还原。',
      renderRows(
        d.cases
          .filter((t) => t.trashed)
          .map((t) =>
            blockLine(
              'archive',
              t.id + ' · ' + t.title,
              fmt(t.trashed),
              btn('discard/' + t.id + '/restore', '恢复任务', 'secondary'),
            ),
          ),
        '回收站为空',
      ),
    )
  if (route === 'errors') {
    const failed = d.runs.filter((r) => r.status === 'failed')
    const reasons = new Map()
    for (const r of failed) reasons.set(r.error, (reasons.get(r.error) || 0) + 1)
    return sectionPage(
      '错误分析',
      '汇总当前工作区可见的失败执行。重试会保留原始记录。',
      renderRows(
        [...reasons]
          .sort((a, b) => b[1] - a[1])
          .map(([e, n]) => blockLine('circle-alert', e || '执行中断', n + ' 次')),
        '暂无失败记录',
      ) +
        sub('执行明细') +
        listRuns(failed),
    )
  }
  if (route === 'archivedAgents')
    return sectionPage(
      '已归档的执行者',
      '恢复后可以再次派工。',
      renderRows(
        [...d.agents, ...d.squads]
          .filter((a) => a.archived)
          .map((a) =>
            blockLine(
              'bot',
              a.name,
              a.role || kinds[a.mode],
              btn('archiveAgent/' + a.id + '/restore', '恢复', 'secondary'),
            ),
          ),
        '暂无归档',
      ),
    )
}
function shortcutPanel(t) {
  return (
    sub('快捷操作', link('shortcuts', ico('settings-2'), 'icon', '管理快捷操作')) +
    (d.shortcuts.map((x) => mutebtn('useShortcut/' + t.id + '/' + x.id, x.name, 'zap')).join('') ||
      mutebtn('shortcut', '新建常用请求', 'plus'))
  )
}
function accessControls(a) {
  const owner = a.owner || 'me'
  return iconsRow(
    tag(visibilityLabels[a.access || 'team']),
    a.archived ? tag('已归档') : a.canRun === false ? tag('不可运行', 'amber') : tag('可运行', 'green'),
    '<span class="muted">' + h(who(owner)) + ' 管理</span>',
    owner === signed() ? btn('accessAgent/' + a.id, '访问权限', 'secondary') : '',
    owner === signed() || isAdmin()
      ? btn(
          'archiveAgent/' + a.id + '/' + (a.archived ? 'restore' : 'archive'),
          a.archived ? '恢复' : '归档',
          'secondary',
        )
      : '',
  )
}
function issueStatus(t) {
  const k = t.basis
  return (
    (t.duplicate
      ? `<div class="result">${iconsRow(tag('重复任务'), link('issue/' + t.duplicate, '原任务 ' + t.duplicate, 'ref'), btn('duplicate/' + t.id + '/clear', '取消重复', 'secondary'))}</div>`
      : '') +
    (k ? `<p>${link('issue/' + k.id, '来自 ' + k.id + ' · ' + h(k.refs.join('、')), 'ref')}</p>` : '') +
    (isWaiting(t)
      ? `<div class="result">${ico('flag')} 等待前置任务 · ${t.depends
          .filter((x) => task(x)?.status !== 'done')
          .map((x) => link('issue/' + x, h(x), 'ref'))
          .join(' ')}</div>`
      : '') +
    (t.cards?.some((x) => !x.child && x.type !== 'review')
      ? btn('split/' + t.id, ico('list-tree') + ' 将结果拆为子任务', 'secondary')
      : '')
  )
}
const defaultKeys = { create: 'c', find: 'k', undo: 'z', chat: 'j' }
const isGuest = () => acct().role === 'guest'
function preferencesDialog() {
  const prefs = preferences(),
    keys = { ...defaultKeys, ...prefs.keys }
  dialog(
    '个人偏好',
    styleSwitch() +
      cols(
        ...Object.entries({
          create: '新建任务',
          find: '搜索 · Ctrl +',
          undo: '撤销 · Ctrl +',
          chat: '悬浮对话 · Alt +',
        }).map(([k, label]) => inp(k, label, keys[k], '', 'required maxlength=1 pattern="[a-zA-Z]"')),
      ) +
      check('compact', '紧凑显示任务', prefs.compact) +
      check('hideDone', '默认隐藏已完成', prefs.hideDone) +
      check('notify', '新通知到达时更新标签标题', prefs.notify !== false),
    'preferences',
    '保存偏好',
  )
}
async function studioAction(cmd, x) {
  const [op, v, k] = cmd.split('/'),
    t = task(v)
  switch (op) {
    case 'env': {
      const data = await api('preview', { id: v, op: k || 'status' })
      const url = data.url
      return dialog(
        '本机预览 · ' + v,
        '<p>仅读取任务内选定文件的快照，支持 HTML 和 CSS，脚本不执行。持有此链接的本机用户可访问，30 分钟后自动关闭。</p>' +
          (url
            ? iconsRow(
                '<a class="ref" href="' +
                  h(url) +
                  '" target="_blank" rel="noreferrer noopener">在浏览器打开 ↗</a>',
                tag('有效至 ' + fmt(data.expires)),
                btn('env/' + v + '/restart', '载入最新版本', 'secondary'),
                btn('env/' + v + '/stop', '停止预览', 'secondary'),
              ) +
              '<p class="muted">' +
              h(url) +
              '</p>'
            : btn('env/' + v + '/start', '启动预览', 'primary')) +
          sub('预览日志', tool('env/' + v, 'refresh-cw', '刷新')) +
          data.logs.map((l) => '<p>' + h(fmt(l.at)) + ' · ' + h(l.text) + '</p>').join(''),
        '',
        '',
        true,
      )
    }
    case 'preferences':
      return preferencesDialog()
    case 'displayOptions': {
      const prefs = preferences()
      return dialog(
        '任务显示',
        cols(
          select('group', '分组', appChoices, prefs.group || 'status'),
          select('sort', '排序', orders, prefs.sort || 'priority'),
        ) +
          select(
            'focus',
            '仅显示',
            {
              '': '全部',
              waiting: '等待前置',
              late: '已逾期',
              root: '不含子任务',
              due: '有截止日',
              unassigned: '未分派',
            },
            prefs.focus,
          ) +
          check('compact', '紧凑显示', prefs.compact) +
          check('hideDone', '隐藏已完成', prefs.hideDone),
        'displayOptions',
        '应用',
      )
    }
    case 'shortcut': {
      const a = by(d.shortcuts, v)
      return dialog(
        '快捷操作',
        inp('name', '名称', a?.name, '如 总结未解决的问题', 'required maxlength=38') +
          select('target', '执行者', dict(runnable(), '仅发布评论'), a?.target) +
          area('body', '常用请求', a?.body, '输入指令或回复…', 5, 'required maxlength=4000') +
          (isAdmin() ? check('team', '与团队共享', a?.team) : ''),
        cmd,
      )
    }
    case 'eraseShortcut':
      if (confirm('移除此快捷操作？')) await act('shortcut', { id: v, remove: true })
      return
    case 'useShortcut':
      await act('useShortcut', { id: v, shortcut: k }, '已提交请求')
      return
    case 'fillShortcut': {
      const a = by(d.shortcuts, v),
        form = x.closest('form')
      form.elements.body.value = a.body
      if (form.elements.target) form.elements.target.value = a.target
      x.closest('.slash').remove()
      form.elements.body.focus()
      return
    }
    case 'accessAgent': {
      const a = robot(v),
        people = [
          { id: 'me', name: d.person },
          ...d.people.filter((m) => m.account && ['admin', 'member'].includes(m.role)),
        ]
      return dialog(
        '访问权限 · ' + a.name,
        select('access', '谁能运行', visibilityLabels, a.access || 'team') +
          '<div class="choices">' +
          people.map((m) => check('allow', h(m.name), a.allow?.includes(m.id), m.id)).join('') +
          '</div>' +
          select('owner', '所有人', dict(people), a.owner || 'me') +
          '<p>小队运行时还会检查每位成员的权限。转交所有权后，只有新的所有人可以再改此设置。</p>',
        cmd,
      )
    }
    case 'archiveAgent':
      if (k === 'restore' || confirm('归档后将停止相关运行，保留历史记录。继续？'))
        await act('accessAgent', { id: v, op: k })
      return
    case 'discard':
      if (k === 'restore') {
        await act('discard', { id: v, restore: true })
        return
      }
      return dialog(
        '移入任务回收站',
        textblock('保留讨论和历史，停止未触发的唤醒，可从回收站恢复。'),
        cmd,
        '移入回收站',
      )
    case 'duplicate':
      if (k === 'clear') {
        await act('duplicate', { id: v, clear: true })
        return
      }
      return dialog(
        '标记重复',
        select(
          'other',
          '原任务',
          Object.fromEntries(
            issues()
              .filter((c) => c.id !== v && c.project === t.project && !c.duplicate)
              .map((c) => [c.id, c.id + ' · ' + c.title]),
          ),
        ) + '<p>此任务会移入储备，保留原讨论和双向记录。</p>',
        cmd,
        '确认重复',
      )
    case 'split':
      return dialog(
        '拆分交付物',
        '<p>选中的结果会保留原任务与证据编号，创建后可逐项派工。</p><div class="choices">' +
          t.cards
            .filter((c) => !c.child && c.type !== 'review')
            .map((c) =>
              check('cards', h(c.title) + ' · ' + h(c.detail.slice(0, 90)), c.type === 'step', c.id),
            )
            .join('') +
          '</div>' +
          selectPeople('assignee', '指派给', '') +
          check('chain', '依次设为前置任务'),
        cmd,
        '创建子任务',
        true,
      )
    case 'undoChange':
      return act('undoChange', { id: v }, '已撤销修改')
    case 'roomEdit':
      return dialog(
        '整理对话',
        inp('title', '对话标题', t.title, '', 'required maxlength=100') +
          inp('folder', '分组', t.folder) +
          inp(
            'defer',
            '稍后提醒',
            t.reminder
              ? new Date(Date.parse(t.reminder) - new Date(t.reminder).getTimezoneOffset() * 60000)
                  .toISOString()
                  .slice(0, 16)
              : '',
            '',
            'type=datetime-local',
          ),
        cmd,
      )
    case 'retryRun': {
      const r = run(v)
      if (
        r.engine !== 'local' ||
        r.worker ||
        task(r.caseId).revision !== r.revision ||
        task(r.caseId).current !== r.id ||
        r.docs?.some((k) => by(d.docs, k.id)?.revision !== k.revision)
      )
        return action('dispatch/' + r.caseId)
      const next = await act('retryRun', { id: r.caseId, run: v })
      return go('run/' + next)
    }
    case 'docFolder': {
      const folder = by(d.docs, v).folder
      return dialog(
        '整理文件夹 · ' + folder,
        inp('next', '新文件夹名称', folder, '留空将移到未分类', 'maxlength=48') +
          '<p>移动当前可见的未删除文档，保留每份文档的原有权限和历史。</p>',
        cmd,
      )
    }
    case 'editLive':
      return startLive(by(d.docs, v))
    case 'reloadLive':
    case 'mergeLive':
    case 'downloadDraft':
    case 'abandonDraft':
    case 'leaveLive':
      return liveSession?.choose(op)
    case 'importSkill':
      return dialog(
        '导入本机技能',
        '<p>选择一份 Markdown 技能说明，核对内容后保存。只导入文本。</p><input name="skillfile" type="file" accept=".md,.txt">' +
          inp('name', '技能名称', '', '', 'required maxlength=28') +
          area('body', '技能指令', '', '', 9, 'required maxlength=4000'),
        cmd,
        '保存技能',
        true,
      )
    case 'floating':
      return toggleFloating()
  }
}
async function studioSubmit(op, v, k, p, list) {
  let dest
  switch (op) {
    case 'preferences': {
      const keys = Object.fromEntries(Object.keys(defaultKeys).map((k) => [k, p[k].toLowerCase()]))
      if (keys.find === keys.undo) throw Error('搜索和撤销不能使用相同的组合键')
      keepPreference({ keys, compact: !!p.compact, hideDone: !!p.hideDone, notify: !!p.notify })
      localStorage.starTheme = p.theme
      theme()
      paint()
      break
    }
    case 'displayOptions':
      keepPreference({ ...p, compact: !!p.compact, hideDone: !!p.hideDone })
      paint()
      break
    case 'shortcut':
      await act('shortcut', { ...p, id: v, team: !!p.team })
      break
    case 'accessAgent':
      await act(op, { ...p, id: v, allow: list('allow') })
      break
    case 'discard':
      await act(op, { id: v })
      dest = 'issues'
      break
    case 'duplicate':
      await act(op, { id: v, other: p.other })
      dest = 'issue/' + v
      break
    case 'split':
      await act(
        op,
        { id: v, assignee: p.assignee, cards: list('cards'), chain: !!p.chain },
        '子任务已创建',
      )
      break
    case 'roomEdit':
      await act(op, { ...p, id: v, defer: p.defer ? new Date(p.defer).toISOString() : '' })
      break
    case 'docFolder': {
      const docs = d.docs.filter((x) => !x.deleted && x.folder === by(d.docs, v).folder)
      await act(op, {
        folder: docs[0].folder,
        next: p.next,
        ids: docs.map((x) => x.id),
        revisions: Object.fromEntries(docs.map((x) => [x.id, x.revision])),
      })
      break
    }
    case 'importSkill':
      await act('skill', { name: p.name, body: p.body })
      break
  }
  modal.close()
  if (dest) go(dest)
}

let liveSession
function startLive(doc) {
  const client = crypto.randomUUID(),
    authorId = signed()
  let version = doc.revision,
    saved = doc.body,
    flight = false,
    overlap,
    edited = 0,
    done = false,
    waiting = false
  dialog(
    doc.title,
    `<div class="inline"><b class="saved">连接中</b><span class="sp"></span><small class="peers"></small></div><textarea id="draft" maxlength="50000" rows="16" aria-label="共同编辑正文">${h(doc.body)}</textarea><div class="overlap"></div><div class="inline"><span class="muted">自动保存 · 不同位置的修改自动合并</span><div class="sp"></div>${btn('downloadDraft', '下载草稿', 'secondary')}${btn('abandonDraft', '放弃草稿', 'muted')}${btn('leaveLive', '完成', 'primary')}</div>`,
    '',
    '',
    true,
  )
  const area = $('#draft'),
    badge = $('.saved', modal),
    peers = $('.peers', modal),
    warning = $('.overlap', modal)
  const dirty = () => saved.replace(/\r\n?/g, '\n') !== area.value
  area.addEventListener('input', () => {
    edited = Date.now()
    badge.textContent = overlap ? '请确认合并结果' : '等待保存'
  })
  const show = (body) => {
    if (area.value === body) return
    const caret = area.selectionStart
    const prior = area.value
    area.value = body
    const diff = body.length - prior.length
    const start = body.slice(0, caret) === prior.slice(0, caret) ? caret : Math.max(0, caret + diff)
    area.setSelectionRange(start, start)
  }
  async function sync(force = false) {
    if (flight || done || overlap || !modal.open || !area.isConnected) return
    if (!force && dirty() && Date.now() - edited < 480) return
    const current = area.value
    const sent = dirty()
    flight = true
    try {
      const response = await api('live', {
        id: doc.id,
        authorId,
        client,
        revision: version,
        cursor: area.selectionStart,
        body: sent ? current : undefined,
      })
      if (done) return
      peers.textContent =
        response.peers.map((p) => p.name + ' · 第 ' + (p.cursor + 1) + ' 字').join('，') ||
        '当前只有你在编辑'
      if (response.body !== undefined) {
        if (response.conflict || (area.value !== current && response.body !== current)) {
          overlap = response
          badge.textContent = '修改重叠，已暂停自动保存'
          warning.innerHTML = `<div class="conflict"><b>${h(response.by)} 的版本 · v${response.revision}</b><p>你的文本保留在上方。请核对差异并编辑上方文本。</p>${compare(response.body, area.value)}${iconsRow(btn('reloadLive', '采用对方版本', 'secondary'), btn('mergeLive', '保存上方合并结果', 'primary'))}</div>`
          waiting = false
          return
        }
        saved = response.body
        version = response.revision
        if (area.value === current) show(saved)
      }
      badge.textContent = dirty() ? '等待保存' : '已保存 · v' + version
      if (waiting && !dirty()) modal.close()
    } catch (e) {
      badge.textContent = '保存未确认 · ' + e.message
      waiting = false
    } finally {
      flight = false
    }
  }
  const timer = setInterval(() => sync(), 850)
  function protect(e) {
    if (dirty() || overlap) {
      e.preventDefault()
      e.returnValue = true
    }
  }
  window.addEventListener('beforeunload', protect)
  modal.addEventListener(
    'close',
    () => {
      done = true
      clearInterval(timer)
      window.removeEventListener('beforeunload', protect)
      const changed = liveSession?.route !== location.hash
      liveSession = null
      api('live', { id: doc.id, client, leave: true }).catch(() => {})
      if (changed) locate()
      if (d) refresh(true).catch(error)
    },
    { once: true },
  )
  liveSession = {
    route: location.hash,
    choose: async (op) => {
      if (op === 'downloadDraft') return exportText('starling-draft-' + doc.id + '.md', area.value)
      if (op === 'abandonDraft') {
        if (flight) return say('正在同步，请稍后再试')
        if (confirm('丢弃尚未保存的内容并退出？已保存的版本仍会保留。')) modal.close()
        return
      }
      if (op === 'leaveLive') {
        if (overlap) {
          warning.scrollIntoView()
          return
        }
        if (!dirty() && !flight) return modal.close()
        waiting = true
        await sync(true)
        return
      }
      if (!overlap) return
      if (op === 'reloadLive' && !confirm('用对方版本替换当前草稿？')) return
      version = overlap.revision
      saved = overlap.body
      if (op === 'reloadLive') show(saved)
      warning.innerHTML = ''
      overlap = null
      await sync(true)
    },
  }
  sync()
}
modal.addEventListener('cancel', (event) => {
  if (liveSession) {
    event.preventDefault()
    liveSession.choose('leaveLive')
  }
})
document.addEventListener('input', (e) => {
  if (e.target.name !== 'body' || !e.target.closest('.composer') || task(id)?.room) return
  const f = e.target.form
  f.querySelector('.slash')?.remove()
  if (!e.target.value.startsWith('/')) return
  const q = e.target.value.slice(1).toLowerCase()
  const list = d.shortcuts.filter((s) => s.name.toLowerCase().includes(q))
  f.insertAdjacentHTML(
    'afterbegin',
    '<div class="slash">' +
      (list
        .map((s) =>
          btn(
            'fillShortcut/' + s.id,
            h(s.name) + ' · ' + h(s.target ? who(s.target) : '评论'),
            'sideitem',
          ),
        )
        .join('') || link('shortcuts', '管理快捷操作', 'ref')) +
      '</div>',
  )
})
document.addEventListener('change', async (e) => {
  if (e.target.name !== 'skillfile' || !e.target.files[0]) return
  try {
    const f = e.target.files[0]
    if (f.size > 20000) throw Error('文件过大，请精简内容后导入')
    const data = await f.text()
    const name = data.match(/^name:\s*(.+)$/m)?.[1] || f.name.replace(/\.[^.]+$/, '')
    const body = data.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim()
    if (!body || body.length > 4000 || body.includes('\0')) throw Error('技能内容需为 1–4000 字文本')
    $('input[name=name]', modal).value = name.slice(0, 28)
    $('textarea[name=body]', modal).value = body
  } catch (e) {
    error(e)
  }
})
function toggleFloating() {
  const prior = $('#floating')
  if (prior) {
    prior.hidden = !prior.hidden
    return
  }
  const box = document.createElement('section')
  box.id = 'floating'
  box.innerHTML = `<div class="inline">${ico('messages-square')}<b>对话</b><div class="sp"></div>${tool('floating', 'minus', '收起对话')}</div><iframe title="悬浮对话" src="/?panel=chat#chat"></iframe>`
  document.body.append(box)
  icons()
}
function chatSide() {
  const rows = d.cases
    .filter((t) => t.room && !t.trashed)
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updated.localeCompare(a.updated))
  const item = (t) => row('chat/' + t.id, t.title, av(t.assignee), t.pinned ? ico('pin', 14) : '')
  return (
    panel('对话', tool('newchat', 'square-pen', '新对话')) +
    row('chat', '发起对话', 'plus') +
    [...new Set(rows.filter((x) => !x.archived).map((t) => t.folder || ''))]
      .map(
        (folder) =>
          sub(folder || '最近对话') +
          rows
            .filter((t) => !t.archived && (t.folder || '') === folder)
            .map(item)
            .join(''),
      )
      .join('') +
    (rows.some((t) => t.archived)
      ? details(
          '已归档',
          rows
            .filter((t) => t.archived)
            .map(item)
            .join(''),
        )
      : '')
  )
}
function displayGroup(list, sel) {
  const { group = 'status', sort = 'priority' } = preferences()
  const base = { ...appChoices }
  const map =
    group === 'status'
      ? statuses
      : group === 'priority'
        ? dict(priority)
        : group === 'assignee'
          ? dict(allPeople(), '未分派')
          : dict(d.projects, '无项目')
  const col = (t) => t[group] || ''
  const order = (x, y) =>
    sort === 'priority'
      ? priority.indexOf(x.priority) - priority.indexOf(y.priority)
      : sort === 'due'
        ? (x.due || '9999').localeCompare(y.due || '9999')
        : sort === 'title'
          ? x.title.localeCompare(y.title, 'zh')
          : (y[sort] || '').localeCompare(x[sort] || '')
  list.sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || order(a, b))
  if (layout === 'table')
    return `<div class="tablewrap" data-scroll="board"><table class="issuetable"><thead><tr>${['编号', '任务', '状态', '负责人', '优先级', '项目', '截止日期', '更新'].map((c) => '<th>' + c + '</th>').join('')}</tr></thead><tbody>${list.map((t) => `<tr data-card="${t.id}"><td>${btn('choose/' + t.id, ico(chosen.has(t.id) ? 'square-check' : 'square', 14) + t.id, 'muted')}</td><td>${link('issue/' + t.id, h(t.title), 'cut')}${isWaiting(t) ? tag('等待', 'amber') : ''}</td><td>${stateIcon(t.status)} ${h(statuses[t.status])}</td><td>${h(who(t.assignee))}</td><td>${pri(t.priority)} ${h(t.priority)}</td><td>${h(t.project)}</td><td>${h(t.due || '—')}</td><td>${time(t.updated)}</td></tr>`).join('')}</tbody></table></div>`
  const groups = Object.keys(map).filter((key) =>
    group === 'status'
      ? (!sel.status || key === sel.status) && !(preferences().hideDone && key === 'done' && !sel.status)
      : list.some((t) => col(t) === key),
  )
  for (const t of list) if (!groups.includes(col(t))) groups.push(col(t))
  return `<div class="board ${layout === 'list' ? 'list' : 'board'}" data-scroll="board">${groups
    .map((key) => {
      const items = list.filter((t) => col(t) === key),
        status = group === 'status',
        canAdd = status && route !== 'archive'
      return `<section data-stage="${h(key)}" data-group="${h(group)}"><div class="group">${status ? stateIcon(key) : group === 'assignee' ? av(key) : ico('layers', 15)}<b class="cut">${h(map[key] || '未分类')}</b><small>${items.length}</small><span class="sp"></span>${items.length && status ? tool('selectall/' + key, 'ellipsis', '选择本列任务') : ''}${canAdd ? tool('new/' + key, 'plus', '在' + map[key] + '中新建') : ''}</div><div class="stack" data-scroll="${h(key)}">${items.map(card).join('')}${canAdd ? btn('new/' + key, ico('plus', 15) + ' 添加任务', 'addcard') : ''}</div></section>`
    })
    .join('')}</div>`
}
function matchFocus(t, f) {
  const pref = preferences()
  if (pref.hideDone && !f.status && t.status === 'done' && route !== 'archive') return false
  return {
    waiting: isWaiting(t),
    late: t.due && t.due < new Date().toLocaleDateString('sv-SE') && t.status !== 'done',
    root: !t.parent,
    due: !!t.due,
    unassigned: !t.assignee,
    '': true,
  }[pref.focus || '']
}
function mobileNav() {
  return (
    '<div class="mobilebar">' +
    [
      ['issues', 'clipboard-list', '任务'],
      ['inbox', 'inbox', '收件箱'],
      ['chat', 'messages-square', '对话'],
      ['kb', 'library', '知识库'],
      ['team', 'users', '团队'],
    ]
      .map(([path, ic, label]) => link(path, ico(ic, 19) + label, path === section() ? 'current' : ''))
      .join('') +
    '</div>'
  )
}
function undoToast() {
  const undo = d.undo
  if (!undo || undo.expires <= Date.now()) return
  clearTimeout(notice)
  toast.innerHTML = '已更新任务　' + btn('undoChange/' + undo.id, ico('undo-2', 15) + ' 撤销', 'undo')
  toast.className = 'on'
  notice = setTimeout(() => (toast.className = ''), undo.expires - Date.now())
  icons()
}
if ('serviceWorker' in navigator && window.isSecureContext)
  navigator.serviceWorker.register('/sw.js').catch(() => {})

function evidenceRow(x) {
  const doc = x.kind === 'doc',
    obj = doc ? by(d.docs, x.id) : note(x.id)
  const source = h(x.title) + ' · v' + Number(x.revision) + ' · 第 ' + Number(x.line) + ' 行'
  const stale = !obj || obj.revision !== x.revision || obj.deleted || (!doc && obj.state !== 'active')
  return (
    '<div class="evidence">' +
    (obj
      ? link(
          (doc ? 'doc/' : 'note/') + encodeURIComponent(x.id),
          ico(doc ? 'file-text' : 'book-open', 14) + ' ' + source,
          'ref',
        )
      : source) +
    (stale ? tag('原版本已变化', 'amber') : '') +
    textblock(x.quote) +
    '</div>'
  )
}
function showEvidence(r) {
  const items = r.result?.evidence || []
  if (!items.length) return ''
  return details('相关原文 · ' + items.length, items.map(evidenceRow).join(''))
}
