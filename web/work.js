const newBtn = (action = 'new', title = '新建任务') => btn(action, ico('plus') + title, 'primary')
const mine = () => issues().filter((x) => x.assignee === signed())
const filtered = () => Object.assign({}, route === 'view' ? by(d.views, id) : {}, filters)
function issueSide() {
  const list = issues()
  return (
    panel('任务', tool('new', 'square-pen', '新建任务')) +
    sub('视图', tool('view', 'plus', '保存视图')) +
    row('mine', '我的任务', 'circle-user-round', mine().length) +
    row('agentswork', 'Agent 的任务', 'bot') +
    row('issues', '全部任务', 'clipboard-check', list.length) +
    (list.some((x) => x.pinned)
      ? row('pinned', '已置顶', 'pin', list.filter((x) => x.pinned).length)
      : '') +
    d.views.map((v) => row('view/' + v.id, v.name, 'list-filter')).join('') +
    sub('项目', tool('project', 'plus', '新建项目')) +
    d.projectInfo
      .filter(
        (p) => !p.archived && (!d.hideExamples || !p.sample || list.some((t) => t.project === p.name)),
      )
      .map((p) => {
        const items = list.filter((x) => x.project === p.name)
        const active = route === 'project' && id === p.id
        const show =
          expanded.has(p.id) ||
          (!expanded.has('-' + p.id) &&
            (active ||
              (route === 'issue' && task(id)?.project === p.name) ||
              (!d.hideExamples && p.sample)))
        return `<div class="treehead">${btn('expand/' + p.id, ico(show ? 'chevron-down' : 'chevron-right', 13), 'chevron', '展开或收起 ' + p.name)}${row('project/' + p.id, p.name, 'folder', items.length, active)}${tool('projectissue/' + p.id, 'plus', '在此项目创建任务')}</div>${
          show && items.length
            ? `<div class="tree">${items
                .slice(0, 4)
                .map((t) =>
                  row(
                    'issue/' + t.id,
                    t.title,
                    stateIcon(t.status),
                    activeRun(t) ? ico('loader-circle', 13) : '',
                  ),
                )
                .join(
                  '',
                )}${items.length > 4 ? link('project/' + p.id, '查看其余 ' + (items.length - 4) + ' 项', 'more') : ''}</div>`
            : ''
        }`
      })
      .join('') +
    row('projects', '全部项目', 'folders', d.projects.length) +
    row('archive', '已归档', 'archive', visible().filter((t) => t.archived).length) +
    row('recycle', '回收站', 'trash-2', d.cases.filter((t) => t.trashed).length || '')
  )
}
const activeRun = (t) => active(run(t.current))
const rows = (list, empty = '暂无任务') =>
  list.length
    ? `<div class="rows">${list.map((t) => link('issue/' + t.id, `${stateIcon(t.status)}<small>${t.id}</small><b class="cut">${h(t.title)}</b><div class="sp"></div>${pri(t.priority)}${av(t.assignee)}${time(t.updated)}`, 'line')).join('')}</div>`
    : blank(empty)
function matchTasks() {
  const f = filtered()
  return visible()
    .filter(
      (t) =>
        matchFocus(t, f) &&
        !!t.archived === (route === 'archive') &&
        (route !== 'mine' || t.assignee === signed()) &&
        (route !== 'agentswork' || robot(t.assignee)) &&
        (route !== 'pinned' || t.pinned) &&
        (route !== 'project' || project(t.project)?.id === id) &&
        ['assignee', 'project', 'status', 'priority'].every((k) => !f[k] || f[k] === t[k]) &&
        (!f.query ||
          [t.id, t.title, t.intent, t.label, who(t.assignee)]
            .join(' ')
            .toLowerCase()
            .includes(f.query.toLowerCase())),
    )
    .sort(
      (a, b) =>
        Number(!!b.pinned) - Number(!!a.pinned) ||
        priority.indexOf(a.priority) - priority.indexOf(b.priority),
    )
}
function card(t) {
  const kids = issues().filter((a) => a.parent === t.id)
  const s = by(d.squads, t.assignee)
  return `<article class="card ${chosen.has(t.id) ? 'picked' : ''}" data-card="${t.id}" draggable="true">
 <div class="cardmeta">${btn('choose/' + t.id, chosen.has(t.id) ? ico('square-check', 15) : pri(t.priority), 'choose', '选择 ' + t.id)}<small>${t.id}</small>${t.pinned ? ico('pin', 13) : ''}<span class="sp"></span>${activeRun(t) ? tag(progress[run(t.current).status], 'blue') : s ? tag(kinds[s.mode], s.mode === 'squad' ? 'purple' : '') : t.due ? tag(t.due, t.status !== 'done' && t.due < new Date().toLocaleDateString('sv-SE') ? 'red' : '') : ''}${tool('quick/' + t.id, 'ellipsis', '任务操作')}</div>
 ${link('issue/' + t.id, h(t.title), 'cardtitle')}${isWaiting(t) ? tag('等待前置', 'amber') : ''}${t.duplicate ? tag('重复于 ' + t.duplicate) : ''}
 ${t.project || t.label ? `<div class="labels">${t.project ? link('project/' + project(t.project)?.id, folder(t.project) + h(t.project), 'projecttag') : ''}${t.label ? `<span class="label">${h(t.label)}</span>` : ''}</div>` : ''}
 <div class="foot">${btn('assign/' + t.id, av(t.assignee) + '<span class="cut">' + h(who(t.assignee)) + '</span>', 'owner', '分派 ' + t.id)}<div class="sp"></div>${kids.length ? ico('list-tree', 13) + kids.length : ''}${t.comments?.length ? ico('message-circle', 13) + t.comments.length : ''}${time(t.updated)}</div></article>`
}
function board() {
  const p = route === 'project' ? by(d.projectInfo, id) : null,
    v = route === 'view' ? by(d.views, id) : null
  const title =
    p?.name ||
    v?.name ||
    { mine: '我的任务', agentswork: 'Agent 的任务', pinned: '已置顶', archive: '已归档' }[route] ||
    '全部任务'
  const list = matchTasks()
  const sel = filtered(),
    applied = ['project', 'priority', 'assignee', 'status', 'query'].filter((k) => sel[k])
  const bar = head(
    (p ? folder(p.name) : ico('clipboard-check', 18)) +
      '<b class="cut">' +
      h(title) +
      '</b>' +
      (p
        ? tool('project/' + p.id, 'settings-2', '编辑项目')
        : v
          ? tool('remove/view/' + v.id, 'trash-2', '删除视图')
          : '') +
      tool('displayOptions', 'sliders-horizontal', '显示设置', preferences().focus ? 'accent' : '') +
      tool('filter', 'list-filter', '筛选任务', applied.length ? 'accent' : ''),
    btn(
      'runs',
      faces(d.agents.slice(-4).map((x) => x.id)) + `<span>${d.runs.filter(active).length} 运行中</span>`,
      'running',
      '查看运行',
    ) +
      `<div class="segment">${tool('layout/board', 'columns-3', '看板视图', layout === 'board' ? 'on' : '')}${tool('layout/list', 'list', '列表视图', layout === 'list' ? 'on' : '')}${tool('layout/table', 'table-2', '表格视图', layout === 'table' ? 'on' : '')}</div>` +
      (route !== 'archive' ? newBtn() : ''),
  )
  const tools = chosen.size
    ? `<div class="filterbar">已选 ${chosen.size} 项 ${btn('bulk', '批量修改', 'secondary')} ${btn('clear', '取消选择')}</div>`
    : applied.length
      ? `<div class="filterbar">${applied.map((k) => tag(k === 'assignee' ? who(sel[k]) : k === 'status' ? statuses[sel[k]] : sel[k])).join('')}${btn('view', '保存视图', 'secondary')}${tool('reset', 'x', '重置筛选')}</div>`
      : ''
  return (
    bar +
    projectHeader(p) +
    tools +
    (!list.length
      ? blank(
          '没有匹配的任务',
          route === 'archive' ? '已归档的任务会显示在这里' : '在这里创建任务，指派给成员或小队。',
          route === 'archive' ? '' : newBtn(),
          'clipboard-list',
        )
      : displayGroup(list, sel))
  )
}
function workPage() {
  if (route === 'projects')
    return (
      head('项目', newBtn('project', '新建项目')) +
      `<div class="page" data-scroll="projects"><h1>全部项目</h1><div class="rows">${d.projectInfo
        .map((p) => {
          const items = issues().filter((x) => x.project === p.name),
            done = items.filter((x) => x.status === 'done').length
          return link(
            'project/' + p.id,
            `${folder(p.name)}<div class="grow"><b>${h(p.name)} ${p.archived ? tag('已归档') : p.private ? tag('私有') : ''}</b><p class="cut">${h([p.folder, p.desc].filter(Boolean).join(' / ') || '暂无项目说明')}</p></div>${faces([...new Set(items.map((x) => x.assignee).filter(Boolean))])}<progress value="${done}" max="${Math.max(1, items.length)}"></progress><small>${done} / ${items.length}</small>`,
            'line tall',
          )
        })
        .join('')}</div></div>`
    )
  if (route !== 'issue') return board()
  const t = task(id)
  if (!t) return blank('找不到任务', '', link('issues', '返回全部任务'))
  const r = run(t.current),
    children = issues().filter((x) => x.parent === t.id),
    parent = task(t.parent)
  const action = active(r)
    ? btn('stop/' + t.id, ico('square', 13) + '停止', 'secondary')
    : t.archived
      ? btn('archive/' + t.id, '恢复任务', 'secondary')
      : btn('dispatch/' + t.id, ico('play', 14) + '运行', 'primary')
  const title =
    (t.project
      ? link('project/' + project(t.project)?.id, h(t.project), 'muted') + ico('chevron-right', 14)
      : link('issues', '任务', 'muted') + ico('chevron-right', 14)) +
    stateIcon(t.status) +
    t.id
  return (
    head(
      title,
      action +
        tool('pin/' + t.id, 'pin', t.pinned ? '取消置顶' : '置顶', t.pinned ? 'accent' : '') +
        tool('quick/' + t.id, 'ellipsis', '任务操作') +
        tool('props', 'panel-right', '任务属性'),
    ) +
    `<div class="split"><div class="content" data-scroll="content"><div class="paper">
 ${parent ? link('issue/' + parent.id, ico('corner-left-up') + parent.id + ' · ' + h(parent.title), 'muted') : ''}
 <h1>${isGuest() ? h(t.title) : btn('edit/' + t.id, h(t.title), 'titleedit', '编辑任务')}${t.sample ? tag('示例') : ''}</h1>
 ${issueStatus(t)}${textblock(t.intent || '添加任务描述…')}${fileBlock(t)}
 <div class="mini">${btn('edit/' + t.id, ico('pencil', 14) + ' 编辑') + btn('child/' + t.id, ico('list-plus') + ' 子任务') + btn('attach/' + t.id, ico('book-open', 15) + ' 关联知识')}</div>
 ${repositoryBlock(t, r)}${children.length ? sub('子任务 · ' + children.filter((x) => x.status === 'done').length + ' / ' + children.length, tool('child/' + t.id, 'plus', '新建子任务')) + rows(children) : ''}
 ${r ? sub('执行结果', link('run/' + r.id, ico('activity', 14) + ' 查看运行记录', 'muted')) + output(r, t) : ''}
 ${t.template === 'discussion' ? details('原始讨论', t.sources.map((s) => textblock(s.id + '  ' + s.line)).join('') + btn('append/' + id, '补充讨论并复核', 'secondary')) : ''}
 ${sub('动态', mutebtn('subscribe/' + id, t.watchers?.includes(signed()) ? '取消订阅' : '订阅', 'bell') + btn('note/' + id, ico('book-plus') + ' 沉淀为知识', 'muted'))}
 ${details(t.history.length + ' 条活动', t.history.map((e) => `<p>${time(e.time)}　${h(e.text)}</p>`).join(''))}
 ${commentsBlock(t)}
 </div>${t.archived ? '' : composer(t)}</div>
 <div class="props" data-scroll="props">${sub('属性', tool('props', 'x', '关闭属性'))}
 ${property('状态', 'status', t.status, statuses, stateIcon(t.status))}${property('负责人', 'assignee', t.assignee, dict(allPeople(), '未分派'), av(t.assignee))}${property('项目', 'project', t.project, dict(d.projects, '无项目'), folder(t.project))}${property('优先级', 'priority', t.priority, dict(priority), pri(t.priority))}
 ${isOwner() && location.hostname === '127.0.0.1' && (t.file || t.bundle) && !t.archived ? btn('env/' + t.id, ico('monitor-play', 15) + ' 管理本机预览', 'secondary') : ''}
 ${property('截止日', 'due', t.due || '', null, ico('calendar', 15))}${btn('edit/' + id, '<span>标签</span>' + tag(t.label || '添加标签'), 'prop')}
 ${issueExtras(t)}${sub('关联知识', tool('attach/' + t.id, 'plus', '选择知识'))}${(t.links || []).map((k) => noteLink(note(k))).join('') || btn('attach/' + id, '从知识库中选择', 'muted')}
 ${sub('任务产出的知识', tool('note/' + id, 'plus', '添加知识'))}${
   d.notes
     .filter((n) => n.caseId === id && n.kind !== 'quote')
     .map(noteLink)
     .join('') || '<p>暂无条目</p>'
 }
 ${sub('运行记录', tool('dispatch/' + id, 'play', '新建运行'))}${
   d.runs
     .filter((r) => r.caseId === id)
     .map((r) =>
       link(
         'run/' + r.id,
         ico('activity', 15) + h(kinds[r.mode]) + ' · ' + progress[r.status] + time(r.created),
         'sideitem',
       ),
     )
     .join('') || '<p>尚未运行</p>'
 }
 ${sub('详情')}<p>创建于 ${fmt(t.created)}</p><p>更新于 ${fmt(t.updated)}</p></div></div>`
  )
}
const details = (title, content, open = false) =>
  `<details ${open ? 'open' : ''}><summary>${h(title)}</summary>${content}</details>`
const property = (label, k, v, values, icon) =>
  `<div class="prop"><span>${label}</span>${icon}${values ? `<select aria-label="${label}" data-field="${k}">${options(values, v)}</select>` : `<input type="date" aria-label="${label}" data-field="${k}" value="${v}">`}</div>`
function composer(t) {
  return `<form data-form="reply/${t.id}" class="composer"><textarea name="body" rows="2" required maxlength="12000" placeholder="${t.room ? '发送消息' : '添加评论，输入 @ 或选择 Agent 发起协作'}"></textarea><div class="inline"><label class="icon" title="附上文本文件">${ico('paperclip')}<input type="file" accept=".md,.txt,.csv,.json,.ts,.js,.py,.diff,.patch" hidden></label><input name="file" type="hidden">${t.room ? tag(who(t.assignee)) : `<select name="target" aria-label="提及 Agent">${options(dict([...d.agents, ...d.squads], '@ 成员或小队'))}</select>`}<div class="sp"></div>${t.room ? select('engine', '', Object.fromEntries(d.engines.map((e) => [e, engines[e]])), 'local') : ''}<button class="send" type="submit" title="发送 (Ctrl Enter)">${ico('arrow-up')}</button></div></form>`
}
const cardKinds = {
  review: '需确认',
  fact: '结果',
  expect: '意向',
  received: '已收件',
  commit: '承诺',
  step: '步骤',
  check: '验收',
  knowledge: '参考知识',
}
function output(r, t) {
  const live = t.current === r.id
  if (active(r))
    return `<div class="result inline">${ico('loader-circle')}${h(r.steps.at(-1)?.label || '等待执行')}<div class="sp"></div>${time(r.created)}</div>`
  if (!r.result) return `<div class="result">${h(r.error || progress[r.status])}</div>`
  const cards = live ? t.cards : r.result.cards
  return `<div class="result"><div class="inline">${faces(r.ids || r.result.ids)}<b>${kinds[r.mode]}</b>${tag(engines[r.engine])}<div class="sp"></div>${tool('export/' + r.id, 'download', '下载运行结果')}</div>
 ${r.engine === 'local' ? '<p>本机规则整理了输入和参考资料，未调用模型或执行代码。</p>' : ''}
 ${r.kbError ? '<p>知识检索不可用，本次未自动引用历史知识。</p>' : ''}
 ${r.related.map((k) => link('note/' + k.id, ico('book-open', 14) + h(note(k.id)?.title) + ' · v' + k.revision, 'ref')).join('')}
 ${showEvidence(r)}
 ${cards
   .map(
     (
       x,
       i,
     ) => `<div class="answer"><div class="inline">${tag(cardKinds[x.type], x.type === 'review' ? 'amber' : '')}<b>${h(x.title)}</b></div>${textblock(x.detail)}${x.evidence ? evidenceRow(x.evidence) : ''}
 ${x.refs?.length ? details('依据 · ' + x.refs.join('、'), x.refs.map((ref) => textblock(by(t.sources, ref)?.line)).join('')) : ''}
 ${x.resolution ? textblock('已确认 · ' + x.resolution.answer) : x.type === 'review' && live ? btn('decide/' + x.id + '/' + t.id, h(x.question || '请人工确认'), 'decision') : ''}
 <div class="mini">${btn('capture/' + r.id + '/' + i, ico('book-plus', 14) + ' 提交知识')}${btn('convert/' + r.id + '/' + i, ico('list-plus', 14) + (t.room ? '转为任务' : '转为子任务'))}${btn('copy/' + r.id + '/' + i, ico('copy', 14) + ' 复制')}</div></div>`,
   )
   .join('')}
 ${fileChange(r, t)}${r.candidate ? noteLink(note(r.candidate)) : r.result.suggestion ? btn('capture/' + r.id + '/lesson', '查看建议沉淀的知识 →', 'accent') : ''}</div>`
}

function fileBlock(t) {
  if (t.template !== 'work' || t.room) return ''
  const f = t.file
  return `<div class="inline filebar">${f ? btn('preview/' + t.id, ico('file-code-2', 16) + h(f.name) + ' · v' + f.version, 'secondary') + tool('download/' + t.id, 'download', '下载文件') : ''}${btn('upload/' + t.id, ico('paperclip', 15) + (f ? '更新文件' : '添加工作文件'), 'muted')}</div>`
}
// Keep comparison bounded, even for long or minified files.
function compare(before, after) {
  const a = before.split('\n'),
    b = after.split('\n'),
    out = []
  const line = (value, style) =>
    `<span class="${style}">${style === 'added' ? '+' : style === 'removed' ? '−' : ' '} ${h(value)}</span>`
  if (a.length * b.length > 1000000)
    return (
      '<div class="cols">' + [before, after].map((v) => '<pre>' + h(v) + '</pre>').join('') + '</div>'
    )
  const m = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      m[i][j] = a[i] === b[j] ? m[i + 1][j + 1] + 1 : Math.max(m[i + 1][j], m[i][j + 1])
  let i = 0,
    j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      out.push(line(a[i++], ''))
      j++
    } else if (j >= b.length || (i < a.length && m[i + 1][j] >= m[i][j + 1]))
      out.push(line(a[i++], 'removed'))
    else out.push(line(b[j++], 'added'))
  }
  return '<pre class="diff">' + out.join('') + '</pre>'
}
function fileChange(r, t) {
  if (!r.fileChange) return ''
  const base = [t.file, ...t.file.history].find((x) => x.version === r.fileChange.base)
  return `<div class="answer"><div class="inline"><b>${h(t.file.name)}</b>${tag('基于 v' + base.version)}${tag(r.fileDecision ? (r.fileDecision.accepted ? '已采纳' : '已拒绝') : '待审核')}</div>${details('查看文件差异', compare(base.body, r.fileChange.body), !r.fileDecision)}
 ${r.fileDecision ? '' : `<p>采纳只更新本任务中的副本，可下载到本地。</p><div class="inline">${btn('accept/' + r.id, '采纳修改', 'primary')}${btn('reject/' + r.id, '拒绝', 'secondary')}</div>`}</div>`
}
function recommended(t, target) {
  const a = robot(target)
  const pool = [
    ...(t?.links || []),
    ...(project(t?.project)?.resources?.notes || []),
    ...(a?.library || []),
    ...(a?.members || []).flatMap((id) => person(id)?.library || []),
  ]
  return [...new Set(pool)]
    .filter((v) =>
      approved().some((n) => n.id === v && n.feedback.find((f) => f.caseId === t?.id)?.value !== '例外'),
    )
    .slice(0, 3)
}
