function teamSide() {
  const live = d.runs.filter(active)
  return (
    panel('团队', tool('agent', 'plus', '创建 Agent')) +
    (live.length
      ? sub('正在工作') +
        live.map((r) => row('run/' + r.id, task(r.caseId).title, av(r.members[0] || r.ids?.[0]))).join('')
      : '') +
    sub('Agent', tool('agent', 'plus', '添加 Agent')) +
    row('team', '全部 Agent', 'bot', d.agents.length) +
    sub('小队与成员', tool('squad', 'plus', '新建小队')) +
    row('squads', '全部小队', 'panels-top-left', d.squads.length) +
    d.squads
      .filter((a) => !a.archived)
      .map((s) =>
        row(
          'squad/' + s.id,
          s.name,
          av(s.id),
          tag(kinds[s.mode], s.mode === 'squad' ? 'purple' : ''),
          undefined,
          'indent',
        ),
      )
      .join('') +
    row('members', '成员', 'users', d.people.length + 1) +
    sub('资源') +
    row('skills', '技能', 'puzzle', d.skills.length) +
    row('runtimes', '运行环境', 'monitor', d.online ? tag('在线', 'green') : tag('离线')) +
    row('runs', '运行记录', 'activity', live.length || '') +
    row('stats', '用量分析', 'chart-no-axes-combined') +
    row('errors', '错误分析', 'circle-alert') +
    row('archivedAgents', '已归档', 'archive')
  )
}
function listRuns(list) {
  return list.length
    ? `<div class="rows">${list.map((r) => link('run/' + r.id, `${ico('activity')}<small>${r.caseId}</small><b class="cut">${h(task(r.caseId).title)}</b><div class="sp"></div>${tag(kinds[r.mode])}${tag(engines[r.engine])}${tag(progress[r.status], r.status === 'failed' ? 'red' : active(r) ? 'blue' : 'green')}${time(r.created)}`, 'line')).join('')}</div>`
    : blank('还没有运行记录', '将任务分派给 Agent 或小队，点击运行即可看到进度。', newBtn(), 'activity')
}
const pages = (name, content, action = '') =>
  head('<b>' + h(name) + '</b>', action) + '<div class="page" data-scroll="page">' + content + '</div>'
const profileLink = (v) => (by(d.squads, v) ? 'squad/' + v : 'agent/' + v)
const memberLine = (a, lead = false) =>
  link(
    profileLink(a.id),
    `${av(a.id, true)}<div class="grow"><b>${h(a.name)} ${lead ? tag('队长') : ''}</b><p class="cut">${h(a.role || a.desc)}</p></div>${a.mode ? tag(kinds[a.mode], 'purple') + faces(a.members) : ''}<small>${issues().filter((t) => t.assignee === a.id).length} 个任务</small>${ico('chevron-right')}`,
    'line tall',
  )
const memberList = (arr) => '<div class="rows">' + arr.map((a) => memberLine(a)).join('') + '</div>'
const rankName = (r, v) => by(r.roster, v)?.name || who(v)
function runView() {
  const r = run(id)
  if (!r) return blank('找不到这次运行')
  const t = task(r.caseId),
    result = r.result,
    g = result?.topology
  const visual = g
    ? `${flowDiagram(r, g)} <p>按入边总分排序，低于 0.05 的节点退出传递。分歧仍进入人工评审。</p>
 ${details('查看互评矩阵', `<div class="table"><table><thead><tr><th>评分人 ↓</th>${result.ids.map((v) => '<th>' + h(rankName(r, v)) + '</th>').join('')}</tr></thead><tbody>${result.ids.map((v) => `<tr><th>${h(rankName(r, v))}</th>${result.ids.map((k) => `<td>${g.rows[v][k]?.toFixed(3) || '—'}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`)}
 ${['forward', 'reverse']
   .map((key) =>
     details(
       key === 'forward' ? '正向传递权重' : '反向传递权重',
       Object.entries(g[key])
         .map(([v, refs]) =>
           textblock(
             rankName(r, v) +
               ' ← ' +
               (refs.map((x) => rankName(r, x.id) + ' ' + x.weight.toFixed(3)).join('、') || '起点'),
           ),
         )
         .join(''),
     ),
   )
   .join('')}`
    : ''
  return pages(
    '运行记录 / ' + r.caseId,
    `<h1>${h(t.title)}</h1><div class="inline">${tag(progress[r.status])}${tag(kinds[r.mode])}${tag(engines[r.engine])}${tag((result?.calls || 0) + ' 次模型调用')}${time(r.created)}</div>
 ${['failed', 'cancelled'].includes(r.status) ? btn('retryRun/' + r.id, '重试运行', 'secondary') : ''}${r.retryOf ? link('run/' + r.retryOf, '查看上次执行', 'ref') : ''}${usagePanel([r], true)}${result?.selection ? textblock('任务选人 · ' + result.selection.ids.map((x) => rankName(r, x)).join('、')) : ''}${sub('执行日志')}<div class="rows">${r.steps.map((s) => `<div class="line">${ico('circle-check', 15)}${h(s.label)}<small>${fmt(s.at)}</small></div>`).join('')}</div>
 ${visual ? sub('GoA 协作图 · ' + (r.pooling === 'mean' ? '综合汇总' : '最高权重')) + visual : ''}
 ${result?.plan ? sub('队长分工') + result.ids.map((v) => textblock(rankName(r, v) + ' · ' + result.plan[v])).join('') : ''}
 ${
   result
     ? sub('成员贡献') +
       result.contributions
         .map((x) =>
           details(
             rankName(r, x.id) + ' · ' + x.count + ' 条初稿',
             result.phases
               ? Object.entries(result.phases)
                   .map(([k, phase]) =>
                     phase[x.id]
                       ? `<h4>${{ draft: '初稿', forward: '正向', reverse: '反向' }[k]}</h4>${phase[x.id].map((c) => textblock(c.title + '\n' + c.detail)).join('')}`
                       : '',
                   )
                   .join('')
               : textblock('初稿 · ' + x.initial.join('、')) +
                   textblock('修订 · ' + x.revised.join('、')),
           ),
         )
         .join('')
     : ''
 }
 ${sub('交付内容')}${output(r, t)}`,
    link((t.room ? 'chat/' : 'issue/') + t.id, '打开' + (t.room ? '对话' : '任务'), 'secondary') +
      (active(r)
        ? btn('stop/' + t.id, '停止', 'secondary')
        : btn('dispatch/' + t.id, '再次运行', 'primary')),
  )
}
function teamPage() {
  const agents = d.agents.filter((a) => !a.archived),
    squads = d.squads.filter((a) => !a.archived)
  if (route === 'run') return runView()
  if (route === 'runs') return pages('运行记录', listRuns(d.runs))
  if (route === 'team' || route === 'squads') {
    const team = route === 'team',
      title = team ? '全部 Agent' : '全部小队'
    return pages(
      title,
      `<h1>${title} <small>${team ? agents.length : squads.length}</small></h1>${team ? memberList(agents) : memberList(squads) || ''}`,
      team ? newBtn('agent', '创建 Agent') : newBtn('squad', '新建小队'),
    )
  }
  if (route === 'agent' || route === 'squad') {
    const a = robot(id)
    if (!a) return blank('找不到这个成员')
    const list = d.runs.filter((r) => r.squad === id || r.members.includes(id) || r.ids?.includes(id))
    const jobs = issues().filter((x) => x.assignee === id)
    return (
      head(
        link(a.mode ? 'squads' : 'team', a.mode ? '小队' : 'Agent', 'muted') +
          ico('chevron-right') +
          h(a.name),
        tool('newchat/' + id, 'message-square', '发起对话') +
          newBtn('assignwork/' + id, '分派任务') +
          tool(route + '/' + id, 'settings-2', '编辑') +
          tool('props', 'panel-right', '属性'),
      ) +
      `<div class="split"><div class="page" data-scroll="page"><div class="inline">${av(id, true)}<div><h2>${h(a.name)}</h2><p>${h(a.role || kinds[a.mode])}</p></div></div>${accessControls(a)}${a.members ? sub('成员 · ' + a.members.length, btn('squad/' + id, '编辑成员', 'muted')) + `<div class="rows">${a.members.map((v, i) => memberLine(person(v) || { id: v, name: '受限成员' }, !i && a.mode === 'leader')).join('')}</div>` : ''}${sub('工作指令', tool(route + '/' + id, 'pencil', '编辑指令'))}${textblock(a.desc)}${(a.tools || []).map((v) => details(by(d.skills, v).name, textblock(by(d.skills, v).body))).join('')}
 ${sub('负责的任务', tool('assignwork/' + id, 'plus', '新建任务'))}${rows(jobs)}${list.length ? sub('最近运行') + listRuns(list) : ''}</div>
 <div class="props">${sub('属性', tool('props', 'x', '关闭属性'))}<p>${list.some(active) ? '工作中' : '空闲'} · ${h(a.role || kinds[a.mode])}</p>
 ${a.mode ? (a.mode === 'leader' ? '队长 · ' + h(who(a.members[0])) : '汇总方式 · ' + (a.pooling === 'max' ? '最高权重' : '综合汇总')) : textblock(a.skills)}
 ${sub('常用知识')}${a.library?.map((k) => noteLink(note(k))).join('') || '<p>未关联</p>'}${sub('可用执行器')}${d.engines.map((e) => tag(engines[e])).join(' ')}
 ${sub('运行统计')}<p>共 ${list.length} 次 · 成功 ${list.filter((r) => r.status === 'done').length} 次</p>${btn('remove/' + route + '/' + id, '移除' + (a.mode ? '小队' : '成员'), 'muted')}</div></div>`
    )
  }
  if (route === 'members')
    return pages(
      '成员',
      `<h1>工作区成员</h1><p>本机名册用于任务分派。登录成员和邀请码由访问管理维护。${link('access', '账号与访问 ↗', 'ref')}</p><div class="rows">${[{ id: 'me', name: d.person, role: '我' }, ...d.people].map((a) => `<div class="line">${av(a.id)}${h(a.name)}<small>${h(a.role)}</small><div class="sp"></div>${a.account ? link('access', h(roleNames[a.role]), 'muted') : a.id === 'me' ? link('settings', '编辑') : tool('member/' + a.id, 'pencil', '编辑') + tool('remove/member/' + a.id, 'trash-2', '删除')}</div>`).join('')}</div>`,
      newBtn('member', '添加成员'),
    )
  if (route === 'skills')
    return pages(
      '技能',
      `<h1>技能库</h1><p>在 Agent 的编辑页挂载技能。执行时，将所选技能作为指令传给模型。</p><div class="rows">${d.skills.map((s) => `<div class="line tall">${ico('puzzle', 19)}<div class="grow"><b>${h(s.name)}</b>${textblock(s.body)}${s.origin ? link('note/' + s.origin.id, '来源 · ' + h(note(s.origin.id)?.title) + ' v' + s.origin.revision + (note(s.origin.id)?.revision !== s.origin.revision ? ' · 已变化，暂停引用' : ''), 'ref') : ''}</div>${faces(agents.filter((a) => a.tools?.includes(s.id)).map((a) => a.id))}${tool('skill/' + s.id, 'pencil', '编辑技能')}${tool('remove/skill/' + s.id, 'trash-2', '删除技能')}</div>`).join('')}</div>`,
      btn('importSkill', ico('import') + ' 导入技能', 'secondary') + newBtn('skill', '新建技能'),
    )
  if (route === 'runtimes')
    return pages(
      '运行环境',
      `<h1>本机 Daemon ${tag(d.online ? '在线' : '离线', d.online ? 'green' : 'red')}</h1><p>一次运行一个任务，同一任务内可并行调用多个成员。</p>${sub('独立执行端', link('keys', '管理令牌 ↗', 'muted'))}${workerList()}${sub('执行器')}<div class="rows">${Object.entries(
        engines,
      )
        .map(
          ([e, name]) =>
            `<div class="line tall">${ico('terminal', 19)}<div class="grow"><b>${name}</b><p>${{ local: '整理输入、拆分要点、提示待确认项。无需模型。', codex: '使用已登录的 Codex CLI，以只读模式生成文本、代码或补丁。', chat: '通过 STARLING_MODEL_URL 和 STARLING_MODEL 配置兼容服务。' }[e]}</p></div>${tag(d.engines.includes(e) ? (e === 'local' ? '可用' : '已检测，未探测') : '未配置')}</div>`,
        )
        .join('')}</div>${sub('最近运行')}${listRuns(d.runs.slice(0, 10))}`,
      link('runs', '全部记录', 'secondary'),
    )
  if (route === 'stats')
    return pages(
      '用量分析',
      `<h1>运行统计</h1><p>累计 ${d.runs.length} 次运行 · ${d.runs.reduce((s, r) => s + (r.result?.calls || 0), 0)} 次成功运行中的模型请求</p><div class="rows">${Object.entries(
        engines,
      )
        .map(([e, n]) => {
          const list = d.runs.filter((r) => r.engine === e)
          return `<div class="line tall"><b>${n}</b><div class="sp"></div><progress max="${d.runs.length || 1}" value="${list.length}"></progress>${list.length} 次 · 失败 ${list.filter((r) => r.status === 'failed').length} 次</div>`
        })
        .join('')}</div>${usagePanel()}${sub('知识复用')}${approved()
        .map(
          (n) =>
            `<div class="line">${noteLink(n)}<small>${d.runs.filter((r) => r.related.some((k) => k.id === n.id)).length} 次引用</small></div>`,
        )
        .join('')}`,
    )
  return otherPage()
}
function otherPage() {
  if (route === 'chat') {
    const t = task(id)
    if (!t?.room)
      return pages(
        '对话',
        blank(
          '选择对话对象',
          '与单个 Agent 或整个小队讨论，随时将结论转成任务或知识。',
          newBtn('newchat', '发起对话'),
          'messages-square',
        ) +
          `<div class="grid">${runnable()
            .map((a) => btn('newchat/' + a.id, av(a.id) + h(a.name), 'secondary'))
            .join('')}</div>`,
      )
    const initial = d.runs.findLast((r) => r.caseId === t.id)
    return (
      head(
        av(t.assignee) + h(who(t.assignee)),
        tool('roomEdit/' + id, 'folder-clock', '整理与提醒') +
          tool('pin/' + id, 'pin', t.pinned ? '取消置顶' : '置顶') +
          tool('attach/' + id, 'book-open', '关联知识') +
          tool('fromchat/' + id, 'clipboard-plus', '转为任务') +
          tool('archive/' + id, 'archive', t.archived ? '恢复对话' : '归档对话'),
      ) +
      `<div class="content chatstream" data-scroll="chat"><div class="paper">${[{ body: t.intent, run: initial?.id }, ...t.comments].map((m) => `<div class="bubble">${textblock(m.body)}</div>${run(m.run) ? output(run(m.run), t) : ''}`).join('')}</div>${composer(t)}</div>`
    )
  }
  if (route === 'settings')
    return pages(
      '偏好设置',
      `<h1>合聚变 · starling</h1><form class="fields settings" data-form="settings">${inp('workspace', '工作区名称', d.workspace, '', 'required maxlength="28"')}${inp('person', '我的显示名称', d.person, '', 'required maxlength="20"')}${check('hideExamples', '隐藏内置示例任务和知识', d.hideExamples)}${check('autoDispatch', '分派给 Agent 或小队时自动运行本机规则', d.autoDispatch)}${styleSwitch()}${save('保存设置')}</form>${sub('服务')}${link('runtimes', '本机运行环境 ↗', 'sideitem')}${link('connections', '管理知识库连接 ↗', 'sideitem')}${sub('数据归档')}<p>导出当前工作区的任务、工作文件、知识和执行记录。归档含原文，请妥善保存。</p>${btn('backup', ico('download') + ' 导出 JSON', 'secondary')}<p>v0.4.0 · ${roleNames[acct().role]}</p>`,
    )
  return pages(
    '帮助',
    `<h1>合聚变 · starling</h1>${sub('快捷键')}${textblock('C　新建任务\nCtrl K　全局搜索\nCtrl Enter　提交表单或发送消息\nEsc　关闭弹窗')}${sub('分派和运行')}${textblock('创建任务时可以先不运行。选定 Agent 或小队后，点击运行，选择执行器并确认知识范围。拖动卡片改变状态，选择左上角的优先级图标可以批量操作。')}${sub('小队协作')}${textblock('队长制由队长分工后汇总。GoA 使用至少三位成员独立作答、互评、双向修订，运行记录中可查看每次贡献。')}${sub('知识沉淀')}${textblock('原文引用可自动保留在本地。方法和判断进入审核，确认发布后才可供后续任务复用。共享知识库需单独连接。')}`,
  )
}

function flowDiagram(r, g) {
  const ids = g.ranked
  const width = Math.max(360, ids.length * 124)
  const x = (i) => (width * (i + 0.5)) / ids.length
  const edge = (i, j, dir) => {
    const id = ids[i],
      dest = ids[j],
      weight = g[dir][dest].find((p) => p.id === id)?.weight
    const start = x(i),
      end = x(j),
      fwd = dir === 'forward'
    const y = fwd ? 79 : 141,
      control = y + (fwd ? -1 : 1) * (58 + Math.abs(j - i) * 15)
    const color = fwd ? '#6364bc' : '#30917e'
    return `<path fill="none" d="M${start},${y} Q${(start + end) / 2},${control} ${end},${y}" stroke="${color}" stroke-width="${1.1 + weight * 1.6}" opacity=".79" marker-end="url(#${dir})"><title>${h(rankName(r, id))} → ${h(rankName(r, dest))} · ${weight.toFixed(3)}</title></path>`
  }
  return `<div class="graph"><div class="flow" style="width:${width}px;min-width:${width}px"><svg width="${width}" height="220" role="img" aria-label="正向与反向传递图"><defs>${['forward', 'reverse'].map((dir) => `<marker id="${dir}" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path fill="${dir === 'forward' ? '#6364bc' : '#30917e'}" d="M0 0L6 3L0 6Z"/></marker>`).join('')}</defs>${ids.map((_, i) => ids.map((_, j) => (i === j ? '' : edge(i, j, i < j ? 'forward' : 'reverse'))).join('')).join('')}</svg>
 ${ids.map((v, i) => link('agent/' + v, `${av(v)}<b class="cut">${h(rankName(r, v))}</b><small>${g.score[v].toFixed(3)}</small>`, 'node')).join('')}</div></div><div class="legend"><span>● 正向传递</span><span>● 反向反馈</span><span>数字为入边总分</span></div>`
}
