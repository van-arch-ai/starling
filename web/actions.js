const engineSelect = (choices = d.engines) =>
  select('engine', '执行器', Object.fromEntries(choices.map((k) => [k, engines[k]])), 'local') +
  `<div class="consent" hidden>${check('approve', '允许将任务标题、说明、讨论、工作文件、仓库快照、关联文档、决定、成员和项目指令、所选知识及上轮结果发送到该模型。GoA 会多次调用，可能产生费用。')}</div>`
const linksField = (ids = [], publicOnly = false) =>
  `<div>参考知识 · 最多 3 条<div class="choices">${
    approved()
      .filter((n) => !n.scope || (!publicOnly && !n.scope.startsWith('room:')))
      .map((n) =>
        check(
          'links',
          h(n.title) + (n.scope ? ' · ' + h(noteProject(n)) : '') + ' ' + tag('v' + n.revision),
          ids.includes(n.id),
          n.id,
        ),
      )
      .join('') || '<p>暂无已发布知识</p>'
  }</div></div>`
function editIssue(values = {}, edit = false) {
  const t = values,
    parent = task(t.parent),
    p = by(d.projectInfo, id),
    s = filtered()
  const title = edit ? '编辑任务' : parent ? '添加子任务 · ' + parent.id : '新建任务'
  dialog(
    title,
    inp('title', '', t.title, '任务标题', 'required maxlength="100" class="biginput"') +
      area('intent', '', t.intent, '描述你希望完成的工作、背景和验收条件…', 5, 'maxlength="16000"') +
      cols(
        select(
          'project',
          '项目',
          dict(d.projects, '无项目'),
          t.project ?? parent?.project ?? p?.name ?? s.project,
        ),
        select(
          'assignee',
          '负责人',
          dict(allPeople(), '未分派'),
          t.assignee ?? s.assignee ?? (route === 'mine' ? 'me' : ''),
        ),
      ) +
      cols(
        select('status', '状态', statuses, t.status || s.status || 'open'),
        select('priority', '优先级', dict(priority), t.priority || s.priority || '普通'),
      ) +
      cols(
        inp('label', '标签', t.label, '如 设计、接口', 'maxlength="48"'),
        inp('due', '截止日', t.due, '', 'type="date"'),
      ) +
      (!edit
        ? details(
            '执行与参考知识',
            select(
              'template',
              '任务类型',
              { work: '通用任务', discussion: '讨论中的承诺与交付' },
              'work',
            ) +
              linksField(t.links) +
              (t.documents ? docChoices(t) : '') +
              check('dispatch', '创建后立即运行（需指派 Agent 或小队）') +
              engineSelect(),
            !!t.links,
          )
        : ''),
    (edit ? 'edit/' + t.id + '/' : 'issue/' + (t.parent || '') + '/') + (edit ? t.updated : ''),
    edit ? '保存' : '创建任务',
    true,
  )
}
const filterFields = () => {
  const f = filtered()
  return (
    inp('query', '关键词', f.query, '任务编号、标题、标签或负责人') +
    cols(
      select('project', '项目', dict(d.projects, '全部项目'), f.project || by(d.projectInfo, id)?.name),
      select('assignee', '负责人', dict(allPeople(), '不限'), f.assignee),
    ) +
    cols(
      select('status', '状态', { '': '不限', ...statuses }, f.status),
      select('priority', '优先级', dict(priority, '不限'), f.priority),
    )
  )
}
function knowledgeForm(t, card, origin = '', edit = null) {
  dialog(
    edit ? '编辑知识' : '新建知识',
    inp('title', '标题', card?.title || t?.title, '', 'required maxlength="100"') +
      area(
        'body',
        '正文',
        card?.detail || t?.intent,
        '适用范围、具体做法与例外',
        7,
        'required maxlength="16000"',
      ) +
      inp(
        'collection',
        '知识分类',
        edit?.collection,
        '如 交付、需求澄清、评审规范',
        'maxlength="40" list="collections"',
      ) +
      '<datalist id="collections">' +
      options(dict([...new Set(d.notes.map((x) => x.collection).filter(Boolean))])) +
      '</datalist>' +
      (edit
        ? ''
        : (t
            ? ''
            : card?.doc
              ? `<input type="hidden" name="sourceDoc" value="${h(card.doc.id)}"><input type="hidden" name="docRevision" value="${card.doc.revision}"><input type="hidden" name="project" value="${h(card.doc.project)}">${tag(card.doc.project || '工作区')}`
              : select('project', '归属项目', dict(d.projects, '工作区通用'))) +
          select('kind', '类型', { method: '方法', decision: '决策' }, 'method') +
          (origin ? inp('origin', '来源', origin, '', 'readonly') : '') +
          (t?.sources.length
            ? details(
                '选择引用原文',
                `<div class="choices">${t.sources.map((s) => check('refs', h(s.id + ' ' + s.line.slice(0, 100)), card?.refs?.includes(s.id), s.id)).join('')}</div>`,
                !!card,
              )
            : '') +
          (isAdmin() ? check('draft', '提交审核，暂不发布', true) : '<p>保存后由管理员审核发布。</p>')),
    edit ? 'editnote/' + edit.id + '/' + edit.revision : 'note/' + (t?.id || ''),
    edit ? '保存版本' : '保存知识',
    true,
  )
}
const menu = (...items) => items.map(([act, icon, n]) => btn(act, ico(icon) + n, 'sideitem')).join('')
const ownerSelect = (v = '') => select('target', '执行者', dict(runnable()), v)
function quickSearch() {
  dialog(
    '搜索工作区',
    inp('search', '', '', '搜索任务、项目、成员和知识…', 'autocomplete="off"') +
      '<div id="matches"></div>',
  )
  matches('')
}
function matches(q) {
  const results = [
    ...visible().map((t) => [
      'issue/' + t.id,
      t.id + ' ' + t.title,
      'clipboard-check',
      [t.intent, t.label, ...t.comments.filter((m) => !m.deleted).map((m) => m.body)].join(' '),
    ]),
    ...d.docs.filter((x) => !x.deleted).map((x) => ['doc/' + x.id, x.title, 'file-text', x.body]),
    ...d.cases
      .filter((x) => x.room && !x.trashed)
      .map((x) => ['chat/' + x.id, x.title, 'message-circle', x.intent]),
    ...d.views.map((x) => ['view/' + x.id, x.name, 'list-filter']),
    ...d.timers.map((x) => ['auto/' + x.id, x.title, 'zap', x.intent]),
    ...d.people.map((x) => ['members', x.name, 'user-round']),
    ...[
      ['issues', '全部任务', 'renwu'],
      ['team', '团队', 'tuandui'],
      ['docs', '文档', 'wendang'],
      ['kb', '知识库', 'zhishiku'],
      ['shortcuts', '快捷操作', 'kuaijie'],
      ['auto', '自动化', 'zidonghua'],
      ['settings', '设置', 'shezhi'],
      ['flows', '工作流', 'gongzuoliu'],
    ].map(([path, title, alias]) => [path, title, 'arrow-up-right', alias]),
    ...d.projectInfo.map((x) => ['project/' + x.id, x.name, 'folder']),
    ...[...d.agents, ...d.squads].map((x) => [profileLink(x.id), x.name, 'bot']),
    ...knowledge().map((n) => ['note/' + n.id, n.title, 'book-open', n.body]),
  ]
  $('#matches').innerHTML =
    results
      .filter((x) =>
        /^ST-\d+$/i.test(q.trim())
          ? x[0] === 'issue/' + q.trim().toUpperCase()
          : q
              .trim()
              .toLowerCase()
              .split(/\s+/)
              .every((word) => (x[1] + ' ' + (x[3] || '')).toLowerCase().includes(word)),
      )
      .slice(0, 32)
      .map(([path, n, ic]) => link(path, ico(ic) + h(n), 'sideitem'))
      .join('') || blank('没有结果')
  icons()
}
async function action(cmd, x) {
  const [op, v, k, index] = cmd.split('/'),
    t = d ? task(v) : null
  if (d && !canOperate(op)) return say('当前账号没有此操作权限')
  if (studioActions.has(op)) return studioAction(cmd, x)
  switch (op) {
    case 'close':
      if (liveSession) return liveSession.choose('leaveLive')
      modal.close()
      return
    case 'nav':
      nav = !nav
      break
    case 'back':
      history.back()
      return
    case 'forward':
      history.forward()
      return
    case 'fold':
      if (innerWidth <= 760) nav = !nav
      else {
        folded = !folded
        localStorage.folded = folded ? 'yes' : 'no'
      }
      break
    case 'props':
      if (innerWidth <= 1100) {
        drawer = !drawer
        properties = true
      } else properties = !properties
      break
    case 'expand': {
      const on =
        expanded.has(v) ||
        (!expanded.has('-' + v) &&
          ((by(d.projectInfo, v)?.sample && !d.hideExamples) ||
            id === v ||
            project(task(id)?.project)?.id === v))
      expanded.delete(on ? v : '-' + v)
      expanded.add(on ? '-' + v : v)
      break
    }
    case 'layout':
      layout = v
      localStorage.layout = v
      break
    case 'search':
      return quickSearch()
    case 'new':
      return editIssue({ status: v })
    case 'edit':
      return editIssue(t, true)
    case 'child':
      return editIssue({ parent: v })
    case 'projectissue':
      return editIssue({ project: by(d.projectInfo, v).name })
    case 'assignwork':
      return editIssue({ assignee: v })
    case 'use':
      return editIssue({ links: [v], project: noteProject(note(v)) })
    case 'fromchat':
      return editIssue({
        title: t.title,
        intent: [t.intent, ...t.comments.map((x) => x.body)].join('\n').slice(0, 16000),
        assignee: t.assignee,
      })
    case 'project': {
      const p = by(d.projectInfo, v)
      return dialog(
        p ? '编辑项目' : '新建项目',
        inp('name', '名称', p?.name, '', 'maxlength="32" required') +
          area('desc', '项目说明', p?.desc, '项目目标、里程碑和边界') +
          (p ? btn('remove/project/' + v, '删除空项目', 'muted') : ''),
        cmd,
      )
    }
    case 'quick':
      return dialog(
        t.id + ' · 任务操作',
        menu(
          ['edit/' + v, 'pencil', '编辑任务'],
          ['assign/' + v, 'user-round', '调整负责人'],
          ['pin/' + v, 'pin', t.pinned ? '取消置顶' : '置顶'],
          ['child/' + v, 'list-plus', '添加子任务'],
          ['attach/' + v, 'book-open', '关联知识'],
          ['dispatch/' + v, 'play', '运行'],
          ['duplicate/' + v, 'copy-check', '标记为重复'],
          ['discard/' + v, 'trash-2', '移入回收站'],
          ['archive/' + v, 'archive', t.archived ? '恢复' : '归档'],
        ),
      )
    case 'choose':
      if (chosen.has(v)) chosen.delete(v)
      else chosen.add(v)
      break
    case 'selectall':
      for (const a of matchTasks().filter((x) => x.status === v)) chosen.add(a.id)
      break
    case 'clear':
      chosen.clear()
      break
    case 'bulk':
      return dialog(
        '批量修改 ' + chosen.size + ' 项任务',
        select('status', '状态', { '': '保持不变', ...statuses }) +
          select('assignee', '负责人', dict(allPeople(), '保持不变')) +
          select('priority', '优先级', dict(priority, '保持不变')),
        cmd,
      )
    case 'filter':
      return dialog('筛选任务', filterFields() + btn('reset', '清除筛选', 'muted'), cmd, '应用筛选')
    case 'view':
      return dialog(
        '保存视图',
        inp('name', '名称', '', '视图名称', 'required maxlength="36"') + filterFields(),
        cmd,
      )
    case 'reset':
      filters = {}
      modal.close()
      if (route === 'view') return go('issues')
      break
    case 'assign':
      return dialog(
        '分派任务',
        select('assignee', '负责人', dict(allPeople(), '未分派'), t.assignee) +
          check('dispatch', '分派后使用本机规则运行'),
        cmd,
      )
    case 'runs':
      return go('runs')
    case 'pin':
    case 'stop':
    case 'archive':
    case 'tick':
    case 'toggle':
    case 'read': {
      modal.close()
      const res = await act(
        op,
        { id: v },
        op === 'tick' ? '已生成任务' : op === 'archive' ? '已更新归档状态' : '',
      )
      if (op === 'archive' && (route === 'issue' || route === 'chat')) go(t.room ? 'chat' : 'issues')
      if (op === 'tick') go(task(res)?.runOnly ? 'run/' + task(res).current : 'issue/' + res)
      if (op === 'read' && v) {
        const x = by(d.inbox, v)
        go(x.kind + '/' + x.link)
      }
      return
    }
    case 'dispatch':
      return dialog(
        '运行任务 · ' + t.id,
        ownerSelect(t.assignee) +
          workerSelect() +
          engineSelect([
            ...new Set([...d.engines, ...d.workers.filter((w) => w.online).flatMap((w) => w.engines)]),
          ]) +
          '<div id="suggested">' +
          linksField(
            recommended(t, robot(t.assignee) ? t.assignee : d.squads[0]?.id || d.agents[0]?.id),
          ) +
          '</div>' +
          '<p>本机规则只整理材料，并在未选知识时自动检索本机索引。使用模型时只附带已选择的知识。</p>',
        cmd,
        '开始运行',
      )
    case 'attach':
      return dialog('关联知识', linksField(t.links), cmd)
    case 'append':
      return dialog(
        '补充讨论',
        area('text', '补充材料', '', '每行一条讨论', 5, 'required') +
          (t.sample ? btn('follow', '填入示例后续', 'secondary') : ''),
        cmd,
        '补充并复核',
      )
    case 'follow':
      $('textarea', modal).value = d.followUp
      return
    case 'decide': {
      const x = by(task(k).cards, v)
      return dialog(
        '人工确认',
        textblock(x.detail) +
          area('answer', x.question || '判断和依据', '', '', 4, 'required maxlength="2000"') +
          check('publish', '确认同时发布为团队决策'),
        cmd,
        '确认决定',
      )
    }
    case 'agent': {
      const a = person(v)
      return dialog(
        a ? '编辑 Agent' : '创建 Agent',
        cols(
          inp('name', '名称', a?.name, '', 'required maxlength="28"'),
          inp('role', '角色', a?.role, '', 'required maxlength="40"'),
        ) +
          area('desc', '工作指令', a?.desc, '负责什么，如何交付，哪些决定需交给人', 5, 'required') +
          inp('skills', '匹配关键词', a?.skills, '用空格分隔') +
          details('常用知识', linksField(a?.library, true)) +
          sub('挂载技能') +
          d.skills.map((x) => check('tools', h(x.name), a?.tools?.includes(x.id), x.id)).join(''),
        cmd,
      )
    }
    case 'squad': {
      const s = person(v)
      return dialog(
        s ? '编辑小队' : '新建小队',
        inp('name', '小队名称', s?.name, '', 'required maxlength="28"') +
          cols(
            select(
              'mode',
              '协作方式',
              { squad: 'GoA · 互评与双向修订', leader: '队长制 · 分工与汇总' },
              s?.mode,
            ),
            select('pooling', 'GoA 汇总方式', { mean: '综合汇总', max: '最高权重' }, s?.pooling),
          ) +
          area('desc', '小队指令', s?.desc, '团队目标和协作约定', 3, 'required') +
          '<p>GoA 选择 3–6 名成员，队长制选择 2–6 名成员。队长须在成员中。</p><div class="grid">' +
          d.agents
            .map((a) => check('members', av(a.id) + h(a.name), s?.members.includes(a.id), a.id))
            .join('') +
          '</div>' +
          select('lead', '队长（仅队长制）', dict(d.agents), s?.members[0]) +
          select(
            'limit',
            'GoA 选人',
            { all: '全部成员参与', 3: '按任务选最匹配的三位' },
            s?.limit === 3 && s?.members?.length > 3 ? '3' : 'all',
          ) +
          details('常用知识', linksField(s?.library, true)),
        cmd,
        '保存小队',
        true,
      )
    }
    case 'member':
    case 'skill': {
      const a = by(op === 'member' ? d.people : d.skills, v)
      return dialog(
        op === 'member' ? '成员资料' : '技能指令',
        inp('name', '名称', a?.name, '', 'required maxlength="28"') +
          (op === 'member'
            ? inp('role', '职责', a?.role)
            : area('body', '指令', a?.body, '', 5, 'required')),
        cmd,
      )
    }
    case 'timer':
      return timerForm(by(d.timers, v))
    case 'newchat':
      return dialog(
        '发起对话',
        ownerSelect(v) +
          area('intent', '首条消息', '', '描述希望讨论的问题…', 4, 'required') +
          engineSelect() +
          details('关联知识', linksField()),
        cmd,
        '发送',
      )
    case 'remove':
      return dialog('确认移除', '<p>移除后无法撤销，仍被引用的资源将保留。</p>', cmd, '确认移除')
    case 'note':
      return knowledgeForm(t)
    case 'backup': {
      const a = document.createElement('a')
      a.download = 'starling-' + new Date().toISOString().slice(0, 10) + '.json'
      a.href = URL.createObjectURL(new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' }))
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 1000)
      return
    }
    case 'promote': {
      const n = note(v)
      return dialog(
        '整理成技能',
        inp('name', '技能名称', n.title.slice(0, 28), '', 'required maxlength="28"') +
          area(
            'body',
            '审核操作步骤与适用范围',
            n.body.slice(0, 4000),
            '',
            7,
            'required maxlength="4000"',
          ) +
          select('agent', '同时挂载给', dict(d.agents, '仅加入技能库')) +
          '<p>仅将可信的操作步骤设为模型指令。来源知识版本变化时，该技能会暂停使用。</p>',
        cmd + '/' + n.revision,
        '确认创建技能',
      )
    }
    case 'editnote': {
      const n = note(v)
      return knowledgeForm(null, { title: n.title, detail: n.body }, '', n)
    }
    case 'import': {
      const r = v === 'page' ? kbPage : kbResults[Number(v)]
      return knowledgeForm(
        null,
        { title: String(r.title || r.key).slice(0, 100), detail: r.body || r.text },
        (
          d.kb.host +
          ' · ' +
          (r.key || r.title) +
          (r.version ? ' v' + r.version : '') +
          (r.incomplete ? ' · 节选' : '')
        ).slice(0, 300),
      )
    }
    case 'capture':
    case 'convert':
    case 'copy': {
      const r = run(v),
        x = k === 'lesson' ? r.result.suggestion : r.result.cards[Number(k)],
        src = task(r.caseId)
      if (op === 'copy') {
        await navigator.clipboard.writeText(x.detail)
        return say('已复制')
      }
      return op === 'capture'
        ? knowledgeForm(src, x)
        : editIssue({
            title: x.title,
            intent: x.detail,
            parent: src.room ? '' : src.id,
            project: src.project,
          })
    }
    case 'knowledge':
      if (v === 'publish') {
        const n = note(k),
          matches = conflicts(n)
        if (matches.length)
          return dialog(
            '确认同名知识的处理',
            compareNotes(n, matches) +
              matches
                .map((x) => `<input type="hidden" name="prior" value="${h(x.id + '@' + x.revision)}">`)
                .join('') +
              check(
                'replace',
                '我已核对来源，撤回以上生效版本并发布此条。历史版本会保留。',
                false,
                '1',
                'required',
              ),
            'resolveKnowledge/' + k + '/' + index,
            '替换并发布',
            true,
          )
      }
      return act('knowledge', { op: v, note: k, revision: Number(index) }, '知识已更新')
    case 'feedback':
      return dialog(
        '复用反馈',
        select('value', '本次使用情况', dict(['适用', '例外', '过期'])) +
          '<p>过期会重新进入审核。例外只对本次任务停止自动召回。</p>',
        cmd,
      )
    case 'connect':
    case 'disconnect':
    case 'health':
    case 'entries': {
      say('正在访问知识服务…')
      const r = await api('kb', { op })
      if (op === 'entries') {
        kbMode = '共享条目'
        kbResults = r
        kbPage = null
      }
      if (op === 'health') health = '本机 ' + r.local + (r.remote ? ' · 共享 ' + r.remote : '')
      if (op === 'disconnect') health = ''
      await refresh(true)
      return say('操作完成')
    }
    case 'readpage':
    case 'propose':
      return dialog(
        op === 'propose' ? '提交共享库提案' : '读取共享页',
        cols(
          inp('type', '类型', 'topic', '', 'required'),
          inp('name', '页名', note(v)?.title, '', 'required'),
        ) +
          (op === 'propose'
            ? inp('base', '读取时的版本号（新页为 0）', '', '', 'type="number" min="0" required') +
              check(
                'confirm',
                '确认提交本条已发布知识的标题和正文。服务端可能调用模型，写页失败也可能保留证据。',
                false,
                '1',
                'required',
              )
            : ''),
        cmd + '/' + (note(v)?.revision || ''),
        op === 'propose' ? '确认提交' : '读取',
      )
    case 'upload':
      return dialog(
        '添加工作文件',
        '<p>选择一个文本或代码文件。保存本机副本，模型运行前须确认发送。单文件最多 24000 字。</p><input type="file" name="workfile" required>',
        cmd + '/' + (t.file?.version || 0),
        '保存副本',
      )
    case 'preview':
      return dialog(
        t.file.name + ' · v' + t.file.version,
        '<pre>' +
          h(t.file.body) +
          '</pre>' +
          t.file.history
            .map((f) =>
              details(
                'v' + f.version,
                '<pre>' +
                  h(f.body) +
                  '</pre>' +
                  btn('download/' + v + '/' + f.version, '下载此版本', 'secondary'),
              ),
            )
            .join(''),
        '',
        '',
        true,
      )
    case 'download': {
      const f = k ? t.file.history.find((a) => a.version === Number(k)) : t.file,
        a = document.createElement('a')
      a.download = t.file.name
      a.href = URL.createObjectURL(new Blob([f.body], { type: 'text/plain' }))
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 1000)
      return
    }
    case 'accept':
    case 'reject':
      return act('fileReview', { id: run(v).caseId, run: v, accept: op === 'accept' }, '已记录审核结果')
    case 'export': {
      const r = run(v),
        a = document.createElement('a')
      a.download = r.caseId + '-' + r.id + '.md'
      a.href = URL.createObjectURL(
        new Blob(
          [
            r.result.cards
              .map((x) => '## ' + x.title + '\n\n' + x.detail + '\n\n' + x.refs.join(', '))
              .join('\n\n'),
          ],
          { type: 'text/markdown' },
        ),
      )
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 1000)
      return
    }
    default:
      return moreAction(cmd, x)
  }
  paint()
}
