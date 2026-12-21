const acct = () => d.account
const isOwner = () => acct().role === 'owner'
const isAdmin = () => ['owner', 'admin'].includes(acct().role)
const signed = () => acct().uid
const roleNames = { owner: '所有者', admin: '管理员', member: '成员', guest: '访客', removed: '已移除' }
const selectPeople = (key, label, val) => select(key, label, dict(allPeople(), '未分派'), val)
const sectionPage = (title, desc, body, button = '') =>
  pages(title, `<h1>${h(title)}</h1><p>${h(desc)}</p>${body}`, button)
const iconsRow = (...items) => '<div class="inline">' + items.join('') + '</div>'
const renderRows = (arr, empty) =>
  arr.length ? '<div class="rows">' + arr.join('') + '</div>' : blank(empty)
const blockLine = (icon, title, detail = '', tools = '') =>
  `<div class="line tall">${ico(icon, 18)}<div class="grow"><b>${h(title)}</b>${detail ? '<p>' + h(detail) + '</p>' : ''}</div>${tools}</div>`
const mutebtn = (cmd, name, icon) => btn(cmd, ico(icon, 14) + h(name), 'muted')
const styleSwitch = () =>
  select(
    'theme',
    '外观',
    { auto: '跟随系统', light: '浅色', dark: '深色' },
    localStorage.starTheme || 'light',
  )
function theme() {
  document.documentElement.dataset.theme = localStorage.starTheme || 'light'
}
theme()
function switchTo(key, hash = 'issues') {
  sessionStorage.space = key
  location.replace('/#' + hash)
  location.reload()
}
const accountRequest = (op, fields = {}) => api('account', { op, ...fields })
const setSecret = (title, code, desc) =>
  dialog(
    title,
    `<p>${h(desc)}</p><textarea readonly rows="2" id="once">${h(code)}</textarea>${btn('copysecret', '复制', 'primary')}`,
  )
let authPaused = false
function loginPage(message, spaces) {
  authPaused = true
  d = null
  modal.close()
  root.innerHTML = `<div class="gate"><img src="/logo.svg" width="44"><h2>合聚变 · starling</h2><p>${h(message)}</p>${
    spaces?.length
      ? spaces
          .filter((a) => !a.archived)
          .map((x) => btn('switch/' + x.id, h(x.name), 'secondary'))
          .join('')
      : btn('signin', '登录工作区', 'primary') + btn('join', '使用邀请码加入', 'secondary')
  }${spaces ? btn('logout', '退出登录', 'muted') : ''}</div>`
}
const settingsLinks = () =>
  row('spaces', '工作区管理', 'layers-3') +
  row('access', '账号与访问', 'shield-check') +
  row('flows', '工作流', 'workflow', d.workflows.length) +
  row('keys', '开发者与执行端', 'terminal') +
  row('audit', '操作记录', 'history')
function accountPage() {
  const a = acct()
  if (route === 'spaces')
    return sectionPage(
      '工作区管理',
      '工作区分别保存项目、队伍、知识、文档和自动化。',
      renderRows(
        a.spaces.map((s) =>
          blockLine(
            'layers-3',
            s.name,
            s.id,
            (a.space === s.id
              ? tag('当前', 'green')
              : s.archived
                ? tag('已归档')
                : btn('switch/' + s.id, '切换', 'secondary')) +
              (isOwner() && s.id !== 'main'
                ? tool(
                    s.archived ? 'restoreSpace/' + s.id : 'archiveSpace/' + s.id,
                    s.archived ? 'rotate-ccw' : 'archive',
                    s.archived ? '恢复工作区' : '归档工作区',
                  )
                : ''),
          ),
        ),
        '无工作区',
      ),
      isOwner() ? newBtn('space', '创建工作区') : '',
    )
  if (route === 'access')
    return sectionPage(
      '账号与访问',
      a.enabled
        ? '已开启登录，邀请链接不会自动发给其他人。'
        : '当前允许本机直接访问。启用登录后，其他浏览器需使用账号登录。',
      `<div class="result">${iconsRow(av(a.uid), '<b>' + h(who(a.uid)) + '</b>', tag(roleNames[a.role]), '<span class="sp"></span>', a.enabled ? btn('passwd', '更改密码', 'secondary') + btn('logout', '退出登录', 'secondary') : btn('enable', '启用登录', 'primary'))}</div>${sub('登录成员')}${renderRows(
        a.members
          .filter((m) => m.role)
          .map((m) =>
            blockLine(
              'user',
              m.name,
              roleNames[m.role],
              isOwner() && m.id !== 'me' ? btn('role/' + m.id, '修改权限', 'secondary') : '',
            ),
          ),
        '启用登录后可邀请成员',
      )}${
        isAdmin() && a.enabled
          ? sub('待接受的邀请') +
            renderRows(
              a.invites.map((x) =>
                blockLine(
                  'ticket',
                  x.name,
                  roleNames[x.role] + ' · ' + fmt(x.expires) + ' 到期',
                  tool('revoke/' + x.id, 'x', '撤销邀请'),
                ),
              ),
              '没有待接受邀请',
            )
          : ''
      }${
        isOwner() && a.members.some((m) => !m.role)
          ? sub('其他工作区成员') +
            renderRows(
              a.members
                .filter((m) => !m.role)
                .map((m) => blockLine('user', m.name, '', btn('role/' + m.id, '授予访问', 'secondary'))),
              '',
            )
          : ''
      }`,
      a.enabled && isAdmin() ? newBtn('invite', '邀请成员') : '',
    )
  if (route === 'keys')
    return sectionPage(
      '开发者与执行端',
      '令牌绑定当前工作区，有效期 30 天。可在这里撤销访问。',
      `${sub('工作区 ID')}<code>${a.space}</code>${sub('个人令牌')}${renderRows(
        a.keys.map((k) =>
          blockLine(
            'key-round',
            k.name,
            k.scope + ' · ' + fmt(k.expires) + ' 到期',
            tool('revoke/' + k.id, 'trash-2', '撤销令牌'),
          ),
        ),
        '尚无令牌',
      )}${sub('执行端')}${workerList()}${sub('连接说明')}${textblock('设置 STARLING_TOKEN 和 STARLING_SPACE 环境变量。执行 node cli.mjs list 查看任务。使用执行端令牌运行 node cli.mjs worker 机器名，可领取指定给此机器的任务。MCP 使用 node mcp.mjs，默认只读。用任务读写令牌并设置 STARLING_MCP_WRITE=1 才可建单与提案。异机运行需通过受控隧道连接本机服务。')}`,
      a.enabled ? newBtn('key', '生成令牌') : link('access', '启用登录', 'secondary'),
    )
  if (route === 'audit')
    return sectionPage(
      '操作记录',
      '显示最近 500 条工作区操作。',
      isOwner()
        ? renderRows(
            d.events.map((e) =>
              blockLine('activity', e.action + ' ' + e.ref, who(e.by) + ' · ' + fmt(e.at)),
            ),
            '暂无操作',
          )
        : '仅所有者可查看',
    )
  if (route === 'flows')
    return sectionPage(
      '工作流',
      '为项目设置交接顺序、执行者和每一步的工作指令。',
      d.workflows
        .map(
          (f) =>
            `<div class="result">${iconsRow('<b>' + h(f.name) + '</b>', '<span class="sp"></span>', workflowSource(f), tool('flow/' + f.id, 'pencil', '编辑工作流'), tool('remove/workflow/' + f.id, 'trash-2', '删除工作流'))}<div class="stages">${f.steps.map((s, i) => `<div>${stateIcon(s.status)}<b>${i + 1}　${h(s.name)}</b><p>${h(who(s.who))}</p>${textblock(s.instruction)}</div>`).join('')}</div></div>`,
        )
        .join('') ||
        blank('还没有工作流', '可以从研发交付模板开始。', newBtn('flow', '新建工作流'), 'workflow'),
      newBtn('flow', '新建工作流'),
    )
}
const workerList = () =>
  renderRows(
    d.workers.map((w) =>
      blockLine(
        'monitor',
        w.name,
        w.engines.map((e) => engines[e]).join(' · '),
        tag(w.online ? '在线' : '离线', w.online ? 'green' : ''),
      ),
    ),
    '还没有独立执行端',
  )
const workerSelect = () =>
  d.workers.some((w) => w.online)
    ? select(
        'worker',
        '执行位置',
        dict(
          d.workers.filter((w) => w.online),
          '本机 Daemon',
        ),
      ) + check('allowWorker', '允许所选独立执行端接收本任务资料和成员指令')
    : ''
const newDoc = () => newBtn('doc', '新建文档')
const docLink = (x) =>
  link('doc/' + x.id, ico('file-text') + '<span class="cut">' + h(x.title) + '</span>', 'sideitem')
function docSide() {
  return (
    panel('文档', tool('doc', 'plus', '新建文档')) +
    row('docs', '全部文档', 'files', d.docs.filter((x) => !x.deleted).length) +
    row(
      'docs/personal',
      '仅自己',
      'lock-keyhole',
      d.docs.filter((x) => x.personal && !x.deleted).length,
    ) +
    row('docs/trash', '回收站', 'trash-2') +
    [...new Set(d.docs.filter((x) => !x.deleted).map((x) => x.folder))]
      .sort()
      .map(
        (folder) =>
          sub(
            folder || '未分类',
            folder
              ? tool(
                  'docFolder/' + d.docs.find((x) => !x.deleted && x.folder === folder).id,
                  'folder-pen',
                  '整理文件夹',
                )
              : '',
          ) +
          d.docs
            .filter((x) => x.folder === folder && !x.deleted)
            .map(docLink)
            .join(''),
      )
      .join('')
  )
}
function docPage() {
  const doc = by(d.docs, id)
  if (!doc || route === 'docs') {
    const list = d.docs
      .filter((x) => !!x.deleted === (id === 'trash') && (id !== 'personal' || x.personal))
      .sort((a, b) => b.at.localeCompare(a.at))
    return sectionPage(
      id === 'trash' ? '回收站' : id === 'personal' ? '仅自己' : '工作区文档',
      '按项目和文件夹维护文档。可从讨论创建任务，或将内容提交为团队知识。',
      renderRows(
        list.map((x) =>
          link(
            'doc/' + x.id,
            ico('file-text', 18) +
              `<div class="grow"><b>${h(x.title)}</b><p class="cut">${h([x.project, x.folder, x.by].filter(Boolean).join(' / '))}</p></div>${tag('v' + x.revision)}${time(x.at)}`,
            'line tall',
          ),
        ),
        '还没有文档',
      ),
      newDoc(),
    )
  }
  return pages(
    '文档 / ' + (doc.folder || '未分类'),
    `<h1>${h(doc.title)}</h1>${iconsRow(tag('v' + doc.revision), tag(doc.personal ? '仅自己' : doc.project || '工作区'), h(doc.by), time(doc.at))}<div class="docbody">${textblock(doc.body)}</div>${doc.deleted ? '' : iconsRow(doc.personal ? '' : btn('docIssue/' + doc.id, '创建任务', 'secondary') + btn('docNote/' + doc.id, '提交知识', 'secondary'), btn('copylink', '复制链接', 'secondary'))}${sub('讨论 · ' + doc.replies.length, tool('docReply/' + doc.id, 'message-square-plus', '评论文档'))}
 ${doc.replies.map((x) => `<div class="comment">${iconsRow('<b>' + h(x.by) + '</b>', time(x.at), x.resolved ? tag('已解决', 'green') : btn('docResolve/' + doc.id + '/' + x.id, '解决讨论', 'muted'))}${textblock(x.body)}</div>`).join('')}
 ${sub('历史版本')}${doc.history.map((x) => details('v' + x.revision + ' · ' + x.by + ' · ' + fmt(x.at), textblock(x.body) + btn('docRestore/' + doc.id + '/' + x.revision, '恢复为新版本', 'secondary'))).join('')}`,
    doc.deleted
      ? btn('docUntrash/' + id, '恢复文档', 'primary')
      : btn('editLive/' + id, ico('users', 14) + ' 共同编辑', 'secondary') +
          tool('docTrash/' + id, 'trash-2', '移入回收站') +
          btn('doc/' + id, ico('pencil') + ' 编辑', 'primary'),
  )
}
const wakeLabel = (w) =>
  ({
    at: '定时 · ' + fmt(w.when),
    children: '全部子任务完成',
    reply: '收到新评论',
    status: w.target + ' 进入' + statuses[w.status],
  })[w.kind]
const wakeTools = (w) =>
  w.fired
    ? tag('已唤醒')
    : tool('wakeToggle/' + w.id, w.enabled ? 'pause' : 'play', w.enabled ? '暂停' : '恢复') +
      tool('cancelWake/' + w.id, 'x', '取消唤醒')
const timerDesc = (t) =>
  ({
    daily: '每天 ' + t.clock,
    weekly: '每周' + '日一二三四五六'[t.day] + ' ' + t.clock,
    hook: 'Webhook 触发',
  })[t.schedule] || '每 ' + t.minutes + ' 分钟'
function automationPage() {
  if (id === 'channels' && isOwner()) return channelPage()
  if (id === 'wakes')
    return sectionPage(
      '任务唤醒',
      '等待条件成立后回到原任务。',
      renderRows(
        d.wakes.map((w) =>
          blockLine(
            'alarm-clock',
            task(w.issue)?.title,
            wakeLabel(w) + ' · ' + w.text,
            link('issue/' + w.issue, w.issue, 'secondary') + wakeTools(w),
          ),
        ),
        '在任务属性中添加唤醒',
      ),
    )
  const list = d.timers.filter((x) => !id || x.id === id)
  return sectionPage(
    '自动化',
    '使用计划或 Webhook 触发任务，执行记录保留在工作区。',
    `<div class="kpis">${[
      ['已启用', d.timers.filter((t) => t.enabled).length],
      ['等待唤醒', d.wakes.filter((w) => w.enabled).length],
      ['累计触发', d.timers.reduce((s, x) => s + (x.history?.length || 0), 0)],
    ]
      .map(([n, v]) => `<div><p>${n}</p><strong>${v}</strong></div>`)
      .join('')}</div>${
      list
        .map(
          (
            t,
          ) => `<div class="result">${iconsRow(ico('zap'), link('auto/' + t.id, '<b>' + h(t.title) + '</b>'), tag(t.enabled ? '已启用' : '已暂停', t.enabled ? 'green' : ''), '<div class="sp"></div>', tool('timer/' + t.id, 'pencil', '编辑计划'), tool('remove/timer/' + t.id, 'trash-2', '删除计划'))}${textblock(t.intent)}<p>${timerDesc(t)} · ${h(who(t.assignee))} · ${engines[t.engine || 'local']} · ${t.runOnly ? '仅运行' : '新建任务'}${t.enabled && t.next ? ' · 下次 ' + fmt(t.next) : ''}</p>
 ${iconsRow(btn('tick/' + t.id, '立即运行', 'primary'), btn('toggle/' + t.id, t.enabled ? '暂停' : '启用', 'secondary'), btn('hook/' + t.id, 'Webhook', 'secondary'))}
 ${
   t.history?.length
     ? details(
         '投递历史 · ' + t.history.length,
         renderRows(
           t.history.map((e) =>
             link(
               e.run ? 'run/' + e.run : 'issue/' + e.issue,
               h(e.reason) +
                 ' · ' +
                 e.issue +
                 ' · ' +
                 (progress[run(e.run)?.status] || '已建单') +
                 time(e.at),
               'line',
             ),
           ),
           '',
         ),
         !!id,
       )
     : ''
 }</div>`,
        )
        .join('') ||
      blank(
        '创建第一项自动化',
        '定期整理项目周报、验收清单或收集外部事件。',
        newBtn('timer', '新建自动化'),
        'calendar-clock',
      )
    }`,
    newBtn('timer', '新建自动化'),
  )
}
const later = (e) => e.until && Date.parse(e.until) > Date.now()
const unread = () => d.inbox.filter((e) => !e.read && !e.archive && !later(e))
function inboxPage() {
  const entries = d.inbox.filter((x) =>
    id === 'archive'
      ? x.archive
      : id === 'later'
        ? later(x) && !x.archive
        : !later(x) && !x.archive && (id !== 'unread' || !x.read),
  )
  return pages(
    '收件箱',
    renderRows(
      entries.map(
        (x) =>
          `<div class="line">${btn('read/' + x.id, ico(x.read ? 'mail-open' : 'mail') + '<span class="cut">' + h(x.title) + '</span>', 'grow ' + (x.read ? '' : 'accent'))}${time(x.time)}${later(x) ? tag(fmt(x.until)) : ''}${tool('inbox/' + x.id + '/' + (x.read ? 'unread' : 'read'), x.read ? 'mail' : 'mail-open', x.read ? '标为未读' : '标为已读')}${x.archive || later(x) ? tool('inbox/' + x.id + '/restore', 'undo', '恢复') : tool('snooze/' + x.id, 'clock', '稍后提醒') + tool('inbox/' + x.id + '/archive', 'archive', '归档')}</div>`,
      ),
      '暂无通知',
    ),
    btn('read', '全部标为已读', 'secondary'),
  )
}

const docChoices = (t = {}) =>
  `<div class="choices">${
    d.docs
      .filter((x) => !x.deleted && !x.personal && (!x.project || x.project === t.project))
      .map((x) => check('documents', h(x.title) + ' · v' + x.revision, t.documents?.includes(x.id), x.id))
      .join('') || '<p>暂无可用文档</p>'
  }</div>`
function projectHeader(p) {
  if (!p) return ''
  const list = issues().filter((x) => x.project === p.name),
    done = list.filter((x) => x.status === 'done').length
  return `<div class="projectbar">${iconsRow(p.private ? tag('私有') : tag('工作区'), av(p.owner), h(who(p.owner)), tag(by(d.workflows, p.workflow)?.name || '默认流程'), '<div class="sp"></div>', tag(done + ' / ' + list.length + ' 已完成'), tool('resources/' + p.id, 'library', '项目资源'), tool('docProject/' + p.id, 'file-plus', '创建项目文档'), isOwner() ? tool('repo/' + p.id, 'git-branch', '仓库设置') + tool('options/' + p.id, 'sliders-horizontal', '项目设置') : '')}${p.desc ? '<p>' + h(p.desc) + '</p>' : ''}</div>`
}
function issueExtras(t) {
  const p = project(t.project),
    flow = by(d.workflows, p?.workflow)
  const relations = [
    ...(t.depends || []).map((k) => [k, '前置', 'depends']),
    ...(t.related || []).map((k) => [k, '相关', 'related']),
    ...issues()
      .filter((x) => x.depends?.includes(t.id))
      .map((x) => [x.id, '后续']),
  ]
  const wakes = d.wakes.filter((w) => w.issue === t.id)
  return `${flow ? sub('工作流', tool('advance/' + t.id, 'arrow-right-left', '交接任务')) + btn('advance/' + t.id, ico('workflow') + h(flow.steps[t.step || 0]?.name || flow.name), 'secondary') : ''}
 ${shortcutPanel(t)}${sub('任务关系', tool('relation/' + t.id, 'plus', '添加关联'))}${relations.map(([k, n, key]) => (task(k) ? iconsRow(tag(n), link('issue/' + k, stateIcon(task(k).status) + '<span class="cut">' + h(task(k).title) + '</span>', 'grow'), key ? tool('unlink/' + k + '/' + key, 'x', '解除关联') : '') : '')).join('') || mutebtn('relation/' + t.id, '添加依赖或相关任务', 'link')}
 ${sub('唤醒', tool('wake/' + t.id, 'plus', '添加唤醒'))}${wakes.map((w) => iconsRow(ico('alarm-clock', 14), '<small class="grow">' + h(wakeLabel(w)) + '</small>', wakeTools(w))).join('') || mutebtn('wake/' + t.id, '等待时间或事件', 'clock')}
 ${sub('参考文档', tool('docAttach/' + id, 'plus', '关联文档'))}${
   (t.documents || [])
     .map((k) => by(d.docs, k))
     .filter(Boolean)
     .map(docLink)
     .join('') || mutebtn('docAttach/' + id, '选择项目或工作区文档', 'files')
 }
 ${sub('自定义属性', tool('custom/' + id, 'plus', '添加属性'))}${(t.attributes || []).map((x, i) => btn('custom/' + id + '/' + i, '<span>' + h(x.key) + '</span>' + h(x.value), 'prop')).join('')}
 ${t.project && isOwner() ? sub('仓库与 Pull Request', tool('repo/' + p.id, 'settings-2', '仓库设置')) + (p.repo ? iconsRow(mutebtn('repoFiles/' + t.id, '载入仓库文件', 'git-branch'), p.repo.github ? mutebtn('pr/' + t.id, '关联 PR', 'git-pull-request') : '') : mutebtn('repo/' + p.id, '连接本地仓库', 'git-branch')) : ''}
 ${(t.prs || []).map((pr) => iconsRow(`<a class="cut" href="${h(pr.url)}" target="_blank" rel="noopener noreferrer">#${pr.number} ${h(pr.title)}</a>`, tag(pr.state), isOwner() ? tool('pr/' + t.id + '/' + pr.number, 'refresh-cw', '更新 PR') : '')).join('')}`
}
function repositoryBlock(t, r) {
  const b = t.bundle
  if (!b) return ''
  const proposed =
    r?.bundleChanges?.length &&
    !r.bundleAccepted &&
    r.bundleRevision === b.version &&
    r.revision === t.revision &&
    r.bundleBase === b.base
      ? r.bundleChanges
      : []
  const changed = b.files.filter((f) => f.body !== f.before)
  return `<div class="result">${iconsRow(ico('git-branch'), '<b>仓库文件</b>', tag(b.base.slice(0, 8)), tag(b.files.length + ' 个文件'), '<span class="sp"></span>', isOwner() ? tool('repoFiles/' + t.id, 'folder-open', '重新选择文件') : '')}
 ${b.files.map((f, i) => details(f.path + (f.body !== f.before ? ' · 已修改' : ''), (f.before !== f.body ? compare(f.before, f.body) : '<pre>' + h(f.body) + '</pre>') + (!b.committed && isOwner() ? btn('modify/' + id + '/' + i, '编辑副本', 'secondary') : ''))).join('')}
 ${proposed.length ? sub('Agent 提交的文件建议') + proposed.map((x) => details(x.path, compare(b.files.find((f) => f.path === x.path).body, x.body), true)).join('') + (isOwner() ? btn('repoAccept/' + id + '/' + r.id, '采纳到副本', 'secondary') : '') : ''}
 ${changed.length && !b.committed && isOwner() ? btn('commit/' + id, ico('git-commit-horizontal') + ' 创建评审分支', 'primary') : ''}
 ${(t.deliveries || []).map((x) => `<div class="mini">${tag(x.branch)}${isOwner() ? btn('patch/' + id + '/' + x.commit, '导出补丁') + (d.github && project(t.project)?.repo?.github ? btn('publishPR/' + id + '/' + x.commit, '创建 GitHub 草稿 PR') : '') : ''}</div>`).join('')}</div>`
}
function commentsBlock(t) {
  return [...t.comments]
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned))
    .map((m) => {
      if (m.deleted) return '<p>评论已删除</p>'
      const parent = by(t.comments, m.replyTo),
        key = t.id + '/' + m.id
      return `<div class="comment">${iconsRow(av(m.uid || 'me'), '<b>' + h(m.who) + '</b>', time(m.time), m.pinned ? tag('置顶') : '', m.resolved ? tag('已解决', 'green') : '', m.file ? tag(m.file) : '', '<div class="sp"></div>', tool('commentMenu/' + key, 'ellipsis', '更多评论操作'))}${parent ? '<blockquote>' + h(parent.body.slice(0, 150)) + '</blockquote>' : ''}${textblock(m.body)}
 <div class="mini">${mutebtn('reaction/' + key, String(m.thumbs?.length || '赞'), 'thumbs-up')}${mutebtn('quoteReply/' + key, '回复', 'reply')}${mutebtn('resolve/' + key, m.resolved ? '重新打开' : '解决', 'circle-check')}${m.run ? link('run/' + m.run, '查看回复 ↗', 'accent') : ''}</div></div>`
    })
    .join('')
}
const flowStep = (s = {}) =>
  `<div class="flowstep">${cols(inp('label', '步骤名称', s.name, '', 'required'), selectPeople('owner', '执行者', s.who))}${cols(select('status', '状态', { open: '待处理', working: '进行中', review: '待评审', blocked: '受阻' }, s.status), inp('instruction', '步骤指令', s.instruction))}${btn('dropStep', '移除此步', 'muted')}</div>`
function timerForm(t) {
  dialog(
    t ? '编辑自动化' : '新建自动化',
    inp('title', '任务标题', t?.title, '', 'required') +
      area('intent', '执行说明', t?.intent, '目标、约束和检查步骤', 4, 'required') +
      cols(
        select('project', '项目', dict(d.projects, '无项目'), t?.project),
        select('assignee', '执行者', dict(runnable(), '仅创建任务'), t?.assignee),
      ) +
      cols(
        select(
          'schedule',
          '触发条件',
          { interval: '固定间隔', daily: '每天', weekly: '每周', hook: '仅 Webhook' },
          t?.schedule,
        ),
        inp('minutes', '间隔分钟', t?.minutes || 1440, '', 'type="number" min=1 max=525600'),
      ) +
      cols(
        inp('clock', '时间（本机时区）', t?.clock || '09:00', '', 'type="time"'),
        select(
          'day',
          '星期',
          Object.fromEntries([1, 2, 3, 4, 5, 6, 0].map((i) => [i, '星期' + '日一二三四五六'[i]])),
          String(t?.day ?? 1),
        ),
      ) +
      check('runOnly', '仅运行，不在任务看板中建单', t?.runOnly) +
      select(
        'engine',
        '执行器',
        Object.fromEntries(d.engines.map((k) => [k, engines[k]])),
        t?.engine || 'local',
      ) +
      '<div class="consent" ' +
      (!t?.engine || t.engine === 'local' ? 'hidden' : '') +
      '>' +
      check('approve', '允许每次触发时将任务、触发内容、项目说明和角色指令发送到模型并产生费用') +
      '</div>',
    'timer/' + (t?.id || ''),
    t ? '保存计划' : '启用计划',
    true,
  )
}
const accountOps = ['enable', 'join', 'signin', 'passwd', 'space', 'invite', 'role', 'key']
const extraOps = [
  ...accountOps,
  'kbSnapshot',
  'channel',
  'resources',
  'fromNote',
  'prices',
  'archiveSpace',
  'restoreSpace',
  'revoke',
  'flow',
  'options',
  'doc',
  'docReply',
  'wake',
  'custom',
  'advance',
  'relation',
  'snooze',
  'hook',
  'repo',
  'repoFiles',
  'modify',
  'commit',
  'pr',
  'publishPR',
  'docAttach',
  'quoteReply',
  'commentText',
  'deleteComment',
]
async function moreAction(cmd, x) {
  const [op, v, k] = cmd.split('/')
  const t = d ? task(v) : null
  const pr = d ? by(d.projectInfo, v) : null
  switch (op) {
    case 'prices':
      return dialog(
        '模型费用估算',
        select('currency', '货币', { CNY: '人民币', USD: '美元' }, d.prices?.currency) +
          cols(
            ...['input', 'output'].map((key) =>
              inp(
                key,
                key === 'input' ? '每百万输入 Token' : '每百万输出 Token',
                d.prices?.[key] ?? '',
                '',
                'type="number" step="any" min="0" required',
              ),
            ),
          ) +
          '<p>按当前单价统一估算已上报的用量。折扣、缓存和模型差价以供应商账单为准。</p>',
        'prices',
      )
    case 'channel':
      return dialog(
        '添加消息渠道',
        inp('name', '渠道名称', '', '如 产品反馈', 'required maxlength="40"') +
          select('provider', '输入格式', channelTypes, 'generic') +
          select('project', '项目', dict(d.projects, '无项目')) +
          select('assignee', '收到消息时', dict(runnable(), '只记录，不派工')) +
          '<p>由可信网关验证平台签名、去除非必要字段后投递。若指定执行者，触发本机规则。</p>',
        cmd,
        '创建并生成密钥',
      )
    case 'channelToggle':
    case 'channelDelete':
    case 'channelRotate': {
      const opName = { channelToggle: 'toggle', channelDelete: 'delete', channelRotate: 'rotate' }[op]
      if (
        opName !== 'toggle' &&
        !confirm(
          opName === 'delete' ? '删除此渠道？已创建的任务仍然保留。' : '轮换后旧密钥立即失效，继续？',
        )
      )
        return
      const value = await act('channel', { op: opName, id: v })
      if (value.secret) channelSecret(value)
      return
    }
    case 'resources':
      return resourceForm(pr)
    case 'fromNote':
      return deriveFlow(note(v))
    case 'trackPage':
    case 'kbDiff': {
      const n = note(v)
      const page = n ? await api('kb', { op: 'compare', note: v, revision: n.revision }) : kbPage
      if (!page) throw Error('请重新读取共享页')
      const label = page.retired
        ? '共享页已退役，请核对此处引用并决定是否撤回。'
        : n && n.remote.version === page.version
          ? '共享版本未变。'
          : '版本跟踪会保留当前已发布内容，新版进入人工审核。'
      const preview = n ? compare(n.body, page.body || '') : textblock(page.body)
      const ready =
        !page.retired && (!n || n.remote.version !== page.version) && page.body?.length <= 16000
      return dialog(
        '核对共享版本 · ' + page.title,
        iconsRow(tag('共享 v' + page.version), n ? tag('上次导入 v' + n.remote.version) : '') +
          '<p>' +
          label +
          '</p>' +
          preview +
          (ready
            ? `<input type="hidden" name="name" value="${h(page.title)}"><input type="hidden" name="type" value="${h(page.type)}">` +
              check(
                'confirm',
                '确认将共享页完整正文保存到当前工作区，供成员查看和审核。',
                false,
                '1',
                'required',
              )
            : ''),
        ready ? 'kbSnapshot/' + (v || '') + '/' + page.version : '',
        '提交本机审核',
        true,
      )
    }
    case 'switch':
      return switchTo(v)
    case 'copylink':
      await navigator.clipboard.writeText(location.href)
      return say('链接已复制')
    case 'copysecret':
      await navigator.clipboard.writeText($('#once').value)
      $('#once').select()
      return
    case 'logout':
      await accountRequest('logout')
      return switchTo('main')
    case 'join':
    case 'enable':
    case 'signin':
    case 'passwd':
      return dialog(
        { enable: '设置所有者账号', join: '加入工作区', signin: '账号登录', passwd: '修改密码' }[op],
        (op === 'join' ? inp('code', '一次性邀请码', '', '', 'required') : '') +
          (op === 'passwd'
            ? inp(
                'current',
                '当前密码',
                '',
                '',
                'type="password" required autocomplete="current-password"',
              )
            : inp(
                'login',
                '用户名',
                '',
                '字母、数字、点、短横线或下划线',
                'required autocomplete="username"',
              )) +
          inp(
            'password',
            op === 'passwd' ? '新密码' : '密码',
            '',
            '至少 8 个字符',
            'minlength=8 type="password" required',
          ),
        cmd,
        op === 'signin' ? '登录' : '确认',
      )
    case 'space':
      return dialog('创建工作区', inp('name', '名称', '', '', 'required maxlength=28'), cmd, '创建并切换')
    case 'invite':
    case 'role':
      return dialog(
        op === 'role' ? '授予工作区权限' : '邀请成员',
        (op === 'invite' ? inp('name', '显示名称', '', '', 'required') : '') +
          select(
            'role',
            '权限',
            {
              member: '成员 · 处理任务与文档',
              guest: '访客 · 只读',
              ...(isOwner() ? { admin: '管理员 · 团队、流程与审核' } : {}),
              ...(op === 'role' ? { remove: '移除访问权限' } : {}),
            },
            by(acct().members, v)?.role,
          ),
        cmd,
      )
    case 'key':
      return dialog(
        '生成令牌',
        inp('name', '用途', '', '', 'required') +
          select('scope', '访问范围', {
            read: '只读',
            tasks: '任务与文档读写',
            ...(isOwner() ? { worker: '仅领取分配的任务' } : {}),
          }),
        cmd,
      )
    case 'archiveSpace':
    case 'restoreSpace':
    case 'revoke':
      return dialog(
        op === 'revoke' ? '撤销凭据' : op === 'archiveSpace' ? '归档工作区' : '恢复工作区',
        textblock(
          op === 'archiveSpace'
            ? '归档会暂停计划，撤销该工作区的令牌和未使用的邀请。记录将保留。'
            : '确认执行本次操作。',
        ),
        cmd,
        '确认',
      )
    case 'flow': {
      const f = by(d.workflows, v)
      return dialog(
        '项目工作流',
        (f?.origin
          ? sub('复核来源知识') +
            textblock(note(f.origin.id)?.body || '来源不可用') +
            (isOwner() ? check('detach', '已独立复核步骤并解除知识版本绑定') : '')
          : '') +
          inp('name', '名称', f?.name || '研发交付', '', 'required') +
          '<div id="flowSteps">' +
          (
            f?.steps || [
              { name: '开发', who: 'build', status: 'working', instruction: '按需求实现，列出变更。' },
              { name: '审查', who: 'qa', status: 'review', instruction: '核对变更和验收场景。' },
              { name: '验收', who: 'me', status: 'review' },
            ]
          )
            .map(flowStep)
            .join('') +
          '</div>' +
          btn('addStep', '添加步骤', 'secondary'),
        cmd,
        '保存工作流',
        true,
      )
    }
    case 'addStep':
      $('#flowSteps').insertAdjacentHTML('beforeend', flowStep())
      return
    case 'dropStep':
      x.closest('.flowstep').remove()
      return
    case 'options':
      return dialog(
        '项目设置 · ' + pr.name,
        cols(
          selectPeople('owner', '负责人', pr.owner),
          select('workflow', '工作流', dict(d.workflows, '默认'), pr.workflow),
        ) +
          inp('folder', '项目文件夹', pr.folder) +
          check('pinned', '固定到项目顶部', pr.pinned) +
          check('archived', '归档项目（可从全部项目恢复）', pr.archived) +
          check('private', '私有项目，仅所有者和下方成员可见', pr.private) +
          '<div class="choices">' +
          d.people
            .filter((m) => m.account && m.role !== 'removed')
            .map((m) => check('members', h(m.name), pr.members?.includes(m.id), m.id))
            .join('') +
          '</div>' +
          link('flows', '管理工作流 ↗', 'muted'),
        cmd,
      )
    case 'advance': {
      const f = by(d.workflows, project(t.project).workflow)
      return dialog(
        '移交任务',
        select(
          'step',
          '工作步骤',
          Object.fromEntries(f.steps.map((s, i) => [i, s.name + ' · ' + who(s.who)])),
          String(Math.min((t.step || 0) + 1, f.steps.length - 1)),
        ) + check('start', '交接后让目标 Agent 或小队使用本机规则运行', true),
        cmd,
        '移交',
      )
    }
    case 'custom': {
      const a = t.attributes?.[k]
      return dialog(
        '自定义属性',
        inp('key', '属性名', a?.key, '', a ? 'readonly' : 'required') +
          inp('value', '内容', a?.value) +
          (a ? check('remove', '移除此属性') : ''),
        cmd,
      )
    }
    case 'relation':
    case 'wake': {
      const options = Object.fromEntries(
        issues()
          .filter((y) => y.project === t.project && y.id !== t.id)
          .map((y) => [y.id, y.id + ' · ' + y.title]),
      )
      if (op === 'relation')
        return dialog(
          '添加任务关系',
          select('kind', '关系', { depends: '前置任务 · 完成前不可关闭', related: '双向关联' }) +
            select('other', '同项目任务', options),
          cmd,
        )
      return dialog(
        '任务唤醒',
        select('kind', '条件', {
          at: '指定时间',
          reply: '收到下一条评论',
          children: '全部子任务完成',
          status: '其他任务进入指定状态',
        }) +
          inp('when', '时间', '', '', 'type="datetime-local"') +
          cols(
            select('waitFor', '等待哪个任务', { '': '无', ...options }),
            select('status', '目标状态', statuses, 'done'),
          ) +
          select('agent', '唤醒后执行', dict(runnable(), '仅通知')) +
          inp('text', '补充说明'),
        cmd,
        '保存唤醒',
      )
    }
    case 'wakeToggle':
    case 'cancelWake':
    case 'subscribe':
      return act(op, { id: v })
    case 'unlink':
      return act('relation', { id, kind: k, other: v, remove: true })
    case 'inbox':
      return act('inbox', { id: v, op: k })
    case 'snooze':
      return dialog('稍后提醒', inp('until', '提醒时间', '', '', 'type="datetime-local" required'), cmd)
    case 'docProject':
    case 'doc': {
      const a = by(d.docs, v)
      return dialog(
        a ? '编辑文档' : '新建文档',
        inp('title', '标题', a?.title, '', 'required maxlength=100') +
          cols(
            select('project', '项目', dict(d.projects, '工作区'), a?.project || pr?.name),
            inp('folder', '文件夹', a?.folder),
          ) +
          (!a && !pr ? check('personal', '仅自己可见，不附到团队任务', id === 'personal') : '') +
          area('body', '正文 · Markdown', a?.body, '', 11, 'maxlength=50000'),
        'doc/' + (a?.id || '') + '/' + (a?.revision || 0),
        '保存文档',
        true,
      )
    }
    case 'docIssue': {
      const a = by(d.docs, v)
      return editIssue({
        title: a.title,
        intent: a.body.slice(0, 16000),
        project: a.project,
        documents: [a.id],
      })
    }
    case 'docNote': {
      const a = by(d.docs, v)
      return knowledgeForm(
        null,
        { title: a.title, detail: a.body.slice(0, 16000), doc: a },
        '工作区文档 · ' + a.title + ' v' + a.revision,
      )
    }
    case 'docReply':
      return dialog('评论文档', area('body', '评论', '', '', 4, 'required'), cmd)
    case 'docResolve':
      return act('docReply', { id: v, reply: k })
    case 'docTrash':
    case 'docUntrash':
    case 'docRestore':
      return act('doc', {
        id: v,
        op: { docTrash: 'trash', docUntrash: 'restore', docRestore: 'recover' }[op],
        revision: by(d.docs, v).revision,
        version: Number(k),
      })
    case 'docAttach':
      return dialog('关联文档 · 最多 3 份', docChoices(t), cmd)
    case 'commentMenu':
      return dialog(
        '评论操作',
        menu(
          ['pinReply/' + v + '/' + k, 'pin', '切换置顶'],
          ['childReply/' + v + '/' + k, 'list-plus', '转为子任务'],
          ['commentText/' + v + '/' + k, 'pencil', '编辑'],
          ['deleteComment/' + v + '/' + k, 'trash-2', '删除评论'],
        ),
      )
    case 'pinReply':
    case 'resolve':
    case 'reaction':
      modal.close()
      return act(op === 'reaction' ? op : 'commentEdit', {
        id: v,
        comment: k,
        op: op === 'resolve' ? op : 'pin',
      })
    case 'quoteReply':
    case 'commentText':
    case 'childReply': {
      const m = by(t.comments, k)
      if (op === 'childReply') return editIssue({ parent: v, title: m.body.slice(0, 42), intent: m.body })
      return dialog(
        op === 'quoteReply' ? '回复评论' : '编辑评论',
        area('body', m.who, op === 'quoteReply' ? '' : m.body, '', 4, 'required'),
        cmd,
      )
    }
    case 'deleteComment':
      return dialog('删除评论', '历史版本仍保留，原文将退出后续运行。', cmd, '确认删除')
    case 'timer':
      return timerForm(by(d.timers, v))
    case 'hook':
      return dialog(
        'Webhook 触发器',
        '<p>使用 POST /api/hook，请求头 X-Starling 为 1，X-Workspace 为 ' +
          acct().space +
          '。重新生成后旧密钥失效。</p>' +
          check('disable', '停用触发器'),
        cmd,
        '更新密钥',
      )
    default:
      return gitMenu(cmd)
  }
}

const exportText = (name, data) => {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([data], { type: 'text/plain' }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1200)
}
async function gitMenu(cmd) {
  const [op, v, k] = cmd.split('/'),
    t = task(v),
    b = t?.bundle,
    pr = by(d.projectInfo, v)
  switch (op) {
    case 'repo':
      return dialog(
        '项目仓库 · ' + pr.name,
        inp('path', '本机 Git 根目录', pr.repo?.dir, '可信仓库的绝对路径') +
          cols(
            inp('github', 'GitHub（可选）', pr.repo?.github, 'owner/repo'),
            inp('branch', '目标分支', pr.repo?.branch, '默认当前分支'),
          ) +
          '<p>仅从 HEAD 载入勾选的文本。独立评审分支不会切换当前检出。</p>' +
          (pr.repo ? check('unbind', '解除绑定，已有任务副本仍保留') : ''),
        cmd,
        '保存仓库',
      )
    case 'repoFiles': {
      const res = await api('git', { op: 'files', id: v })
      return dialog(
        '载入项目文件',
        textblock('读取已提交版本 ' + res.base.slice(0, 8) + '，最多选 8 份 UTF-8 文本。') +
          inp('pathFilter', '', '', '筛选文件路径') +
          '<div class="choices files">' +
          res.paths.map((n) => check('paths', h(n), false, n)).join('') +
          '</div>' +
          (b && !b.committed ? check('replace', '确认替换当前任务副本', false, '1', 'required') : ''),
        cmd + '/' + res.base,
        '载入',
        true,
      )
    }
    case 'modify':
      return dialog(
        '编辑副本 · ' + b.files[k].path,
        area('body', '内容', b.files[k].body, '', 15, 'maxlength=24000'),
        cmd + '/' + b.version,
        '保存副本',
        true,
      )
    case 'repoAccept':
      await api('git', { op: 'accept', run: k, id: v, version: b.version })
      return refresh(true)
    case 'commit':
      return dialog(
        '创建本地评审分支',
        textblock('仅将以下文件提交到本地新分支。基线 ' + b.base.slice(0, 8) + '，不会推送远端。') +
          b.files
            .filter((f) => f.body !== f.before)
            .map((f) => details(f.path, compare(f.before, f.body), true))
            .join('') +
          check('confirm', '已审阅全部变更', false, '1', 'required'),
        cmd + '/' + b.version,
        '创建分支',
        true,
      )
    case 'patch':
      return exportText(t.id + '.patch', (await api('git', { id: v, op: 'patch', commit: k })).patch)
    case 'pr':
      return dialog(
        '关联 GitHub PR',
        inp('number', 'PR 编号', k || '', '', 'type=number min=1 required') +
          check('finish', '所有已关联 PR 均合并时完成此任务'),
        cmd,
        '读取并关联',
      )
    case 'publishPR':
      return dialog(
        '发布 GitHub 草稿 PR',
        textblock(
          '将标题和已提交文件发送至 ' +
            project(t.project).repo.github +
            '，在远端新建分支并创建草稿。失败时请先检查远端分支。',
        ) + check('confirm', '确认发布到上述仓库', false, '1', 'required'),
        cmd,
        '发布草稿',
      )
    default:
      throw Error('未找到此操作')
  }
}
async function moreSubmit(form, op, v, k, p, list) {
  const i = form.dataset.form.split('/')[3]
  let dest, secret
  if (accountOps.includes(op) || ['archiveSpace', 'restoreSpace', 'revoke'].includes(op)) {
    const result = await accountRequest(
      {
        signin: 'login',
        passwd: 'password',
        space: 'create',
        archiveSpace: 'archive',
        restoreSpace: 'restore',
      }[op] || op,
      { ...p, id: v },
    )
    if (result.space || op === 'space')
      return switchTo(op === 'enable' || op === 'passwd' ? acct().space : result.space || result.id)
    if (result.code)
      secret = [
        op === 'invite' ? '一次性邀请码' : '个人令牌',
        result.code,
        op === 'invite'
          ? '邀请码 24 小时内有效。请自行通过可信渠道交付，新成员在登录页选择「使用邀请码加入」。'
          : '仅展示一次。请妥善保存。',
      ]
  } else if (op === 'kbSnapshot') {
    const value = await api('kb', {
      op: 'snapshot',
      name: p.name,
      type: p.type,
      version: Number(k),
      note: v,
      revision: note(v)?.revision,
      confirm: !!p.confirm,
    })
    dest = 'note/' + value.id
    if (value.existing) say('已存在相同的共享版本')
  } else if (op === 'resources') {
    await act('resources', {
      id: v,
      documents: list('documents'),
      library: list('library'),
      links: p.links,
    })
  } else if (op === 'channel') {
    const result = await act('channel', { ...p, op: 'create' })
    modal.close()
    channelSecret(result)
    return
  } else if (op === 'flow' || op === 'fromNote') {
    const steps = $$('.flowstep', form).map((el) =>
      Object.fromEntries(
        $$('[name]', el).map((x) => [
          x.name === 'label' ? 'name' : x.name === 'owner' ? 'who' : x.name,
          x.value,
        ]),
      ),
    )
    const source = op === 'fromNote' ? v : by(d.workflows, v)?.origin?.id
    if (
      source &&
      op === 'flow' &&
      !p.detach &&
      !confirm('已核对当前生效的知识正文和步骤，更新来源版本？')
    )
      return
    await act('workflow', {
      id: op === 'flow' ? v : undefined,
      name: p.name,
      steps,
      detach: !!p.detach,
      origin: source,
      revision: op === 'fromNote' ? Number(k) : note(source)?.revision,
    })
    if (op === 'fromNote') dest = 'flows'
  } else if (op === 'options')
    await act('projectOptions', {
      ...p,
      id: v,
      private: !!p.private,
      pinned: !!p.pinned,
      archived: !!p.archived,
      members: list('members'),
    })
  else if (op === 'doc') dest = 'doc/' + (await act('doc', { ...p, id: v, revision: Number(k) }))
  else if (op === 'docAttach') await act('change', { id: v, fields: { documents: list('documents') } })
  else if (op === 'quoteReply') await act('reply', { id: v, replyTo: k, body: p.body })
  else if (op === 'commentText' || op === 'deleteComment')
    await act('commentEdit', {
      id: v,
      comment: k,
      body: p.body,
      op: op === 'commentText' ? 'edit' : 'delete',
    })
  else if (op === 'snooze') await act('inbox', { id: v, op: 'snooze', until: p.until })
  else if (op === 'hook') {
    const token = await act('hook', { id: v, disable: !!p.disable })
    if (token)
      secret = [
        'Webhook 请求体',
        JSON.stringify({ id: v, secret: token, event: 'unique-event-id', text: '事件说明' }),
        '密钥仅展示一次。每次投递使用不同的 event，重复 ID 不会重复建单。',
      ]
  } else if (['repo', 'repoFiles', 'modify', 'commit'].includes(op)) {
    if (op === 'repo') await api('git', { ...p, op: p.unbind ? 'unbind' : 'bind', project: v })
    if (op === 'repoFiles')
      await api('git', { op: 'load', base: k, paths: list('paths'), replace: !!p.replace, id: v })
    if (op === 'modify')
      await api('git', {
        op: 'modify',
        id: v,
        path: task(v).bundle.files[k].path,
        version: Number(i),
        body: p.body,
      })
    if (op === 'commit')
      await api('git', { op: 'commit', id: v, version: Number(k), confirm: !!p.confirm })
  } else if (['pr', 'publishPR'].includes(op)) {
    await api('github', {
      id: v,
      op: op === 'pr' ? 'read' : 'publish',
      number: Number(p.number),
      finish: !!p.finish,
      confirm: !!p.confirm,
      commit: k,
    })
  } else
    await act(op, {
      ...p,
      id: v,
      step: Number(p.step),
      start: !!p.start,
      when: p.when ? new Date(p.when).toISOString() : '',
    })
  modal.close()
  await refresh(true)
  if (dest) go(dest)
  if (secret) setSecret(...secret)
}
document.addEventListener('input', (e) => {
  if (e.target.name === 'pathFilter')
    for (const x of $$('.files label', modal))
      x.hidden = !x.textContent.toLowerCase().includes(e.target.value.toLowerCase())
})

function usagePanel(records = d.runs, detail = false) {
  const calls = records.flatMap((r) =>
    (r.result?.usage || []).map((u) => ({
      ...u,
      person: r.roster?.find((a) => a.id === u.agent)?.name || '协调器',
    })),
  )
  const heading = detail
    ? ''
    : sub('模型用量', isOwner() ? mutebtn('prices', '设置单价', 'calculator') : '')
  if (!calls.length)
    return detail ? '' : heading + '<p>暂无模型上报的用量。未上报的请求不计入费用估算。</p>'
  const sum = (xs, k) => xs.reduce((s, u) => s + u[k], 0)
  const input = sum(calls, 'input'),
    output = sum(calls, 'output')
  const price = d.prices
  const cost = price
    ? ' · 预计 ' +
      price.currency +
      ' ' +
      ((input * price.input + output * price.output) / 1000000).toFixed(5)
    : ''
  const title =
    calls.length +
    ' 次上报 · 输入 ' +
    input.toLocaleString() +
    ' / 输出 ' +
    output.toLocaleString() +
    ' Token' +
    cost
  const groups = new Map()
  for (const u of calls) {
    const k = u.model + ' · ' + u.person
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k).push(u)
  }
  return (
    heading +
    details(
      title,
      renderRows(
        [...groups].map(([label, xs]) =>
          blockLine(
            'cpu',
            label,
            xs.length + ' 次 · 输入 ' + sum(xs, 'input') + ' / 输出 ' + sum(xs, 'output'),
          ),
        ),
      ),
      !detail,
    )
  )
}

const channelTypes = {
  generic: '标准 JSON',
  slack: 'Slack',
  telegram: 'Telegram',
  lark: '飞书 / Lark',
  dingtalk: '钉钉',
  wechat: '微信 · 解码后 JSON',
}
function channelPage() {
  return sectionPage(
    '消息渠道',
    '由网关将已验证的消息转给本机。同一话题的追问记入原任务，重复事件只处理一次。当前只接收，不自动回复外部平台。',
    details(
      '网关投递说明',
      textblock(
        'POST /api/channel · application/json\nX-Starling: 1\nX-Workspace: ' +
          acct().space +
          '\n' +
          JSON.stringify(
            {
              id: '渠道 ID',
              secret: '渠道密钥',
              payload: {
                event: '事件编号',
                room: '群组',
                thread: '话题编号',
                author: '发件人',
                body: '消息正文',
              },
            },
            null,
            2,
          ),
      ) +
        '<p>标准 JSON 使用上面的 payload。选择平台格式时，将 payload 换成已验证的消息对象。不要公开工作台端口。</p>',
    ) +
      ((d.channels || [])
        .map(
          (c) =>
            `<div class="result">${iconsRow(ico('messages-square'), '<b>' + h(c.name) + '</b>', tag(channelTypes[c.provider]), tag(c.enabled ? '已启用' : '已暂停', c.enabled ? 'green' : ''))}<p>${h(c.project || '无项目')} · ${h(c.assignee ? who(c.assignee) : '只记录')} · ${c.events.length} 条近期消息</p>${iconsRow(btn('channelToggle/' + c.id, c.enabled ? '暂停' : '启用', 'secondary'), btn('channelRotate/' + c.id, '轮换密钥', 'secondary'), tool('channelDelete/' + c.id, 'trash-2', '删除渠道'))}${
              c.events.length
                ? details(
                    '近期投递',
                    c.events
                      .slice(0, 20)
                      .map((e) =>
                        link(
                          'issue/' + e.issue,
                          h(e.issue + ' · ' + task(e.issue)?.title) + time(e.at),
                          'line',
                        ),
                      )
                      .join(''),
                  )
                : ''
            }</div>`,
        )
        .join('') || blank('还没有消息渠道', '创建渠道后生成专用密钥。')),
    newBtn('channel', '添加渠道'),
  )
}
function channelSecret(x) {
  setSecret('渠道密钥', JSON.stringify(x), '仅展示一次。请在网关中保存，勿写入聊天消息或仓库。')
}
function resourceForm(p) {
  const r = p.resources || { docs: [], notes: [], links: [] }
  const list = d.docs.filter((x) => !x.deleted && !x.personal && (!x.project || x.project === p.name))
  const notes = approved().filter((x) => !x.scope || x.scope === 'project:' + p.id)
  const external = r.links
    .map(
      (x) =>
        `<a class="sideitem" href="${h(x)}" rel="noreferrer noopener" target="_blank">${ico('external-link')}${h(x)}</a>`,
    )
    .join('')
  if (!isOwner())
    return dialog(
      '项目资源',
      r.docs
        .map((k) => by(list, k))
        .filter(Boolean)
        .map(docLink)
        .join('') +
        r.notes
          .map((k) => by(notes, k))
          .filter(Boolean)
          .map(noteLink)
          .join('') +
        external || blank('暂无资源'),
    )
  return dialog(
    '项目资源 · ' + p.name,
    '<p>勾选的文档自动附到此后新建的任务。项目知识会成为执行时的参考。每类最多三项。链接仅供人查阅。</p>' +
      sub('默认文档') +
      '<div class="choices">' +
      (list
        .map((x) => check('documents', h(x.title) + ' · v' + x.revision, r.docs.includes(x.id), x.id))
        .join('') || '<p>暂无文档</p>') +
      '</div>' +
      sub('参考知识') +
      '<div class="choices">' +
      (notes
        .map((x) => check('library', h(x.title) + ' · v' + x.revision, r.notes.includes(x.id), x.id))
        .join('') || '<p>暂无知识</p>') +
      '</div>' +
      area('links', '资源链接 · 每行一条', r.links.join('\n'), 'https://…', 3) +
      external,
    'resources/' + p.id,
  )
}
function workflowSource(f) {
  if (!f.origin) return ''
  const src = note(f.origin.id),
    fresh = src?.state === 'active' && src.revision === f.origin.revision
  return link(
    'note/' + f.origin.id,
    tag('来源 v' + f.origin.revision + (fresh ? '' : ' · 待复核'), fresh ? 'green' : 'amber'),
  )
}
function deriveFlow(n) {
  const items = n.body
    .split(/\n|。|；/)
    .map((x) => x.replace(/^[\s\d\-*•.、)）]+/, '').trim())
    .filter(Boolean)
    .slice(0, 10)
  const steps = items.map((instruction, i) => ({
    name: instruction.slice(0, 28),
    instruction: instruction.slice(0, 1200),
    who: i ? '' : 'plan',
    status: 'working',
  }))
  if (!steps.length) steps.push({ name: '整理原始材料', who: 'plan', status: 'open' })
  steps.push({
    name: '核对依据与分歧',
    who: 'me',
    status: 'review',
    instruction: '确认关键假设，记录决策依据和例外。',
  })
  return dialog(
    '从知识整理工作流',
    details('来源 · ' + n.title + ' v' + n.revision, textblock(n.body), true) +
      '<p>按正文分句生成初稿。请调整顺序和执行者，保存后可在项目设置中启用。来源变更时须复核。</p>' +
      inp('name', '工作流名称', n.title.slice(0, 40), '', 'required maxlength="40"') +
      '<div id="flowSteps">' +
      steps.map(flowStep).join('') +
      '</div>' +
      btn('addStep', '添加步骤', 'secondary'),
    'fromNote/' + n.id + '/' + n.revision,
    '保存工作流',
    true,
  )
}

const ownerActions = new Set(
  'backup accept reject project remove timer tick toggle hook projectOptions options import connect disconnect health entries readpage propose repo repoFiles apply modify commit pr publishPR prices channel channelToggle channelDelete channelRotate space archiveSpace restoreSpace role'.split(
    ' ',
  ),
)
const managerActions = new Set(
  'agent member squad skill invite flow decide promote fromNote editnote knowledge feedback importSkill'.split(
    ' ',
  ),
)
const readingActions = new Set(
  'close nav back forward fold props expand layout displayOptions preferences search filter reset runs read inbox snooze switch logout passwd copylink copy export preview download resources'.split(
    ' ',
  ),
)
function canOperate(op) {
  if (isOwner()) return true
  if (acct().role === 'guest') return readingActions.has(op)
  return !ownerActions.has(op) && (isAdmin() || !managerActions.has(op))
}
function applyRole() {
  if (isOwner()) return
  for (const el of $$('#root [data-do]')) if (!canOperate(el.dataset.do.split('/')[0])) el.hidden = true
  if (acct().role === 'guest') {
    for (const x of $$('#root .composer,#root .selectall')) x.hidden = true
    for (const x of $$('#root [data-field]')) x.disabled = true
    for (const x of $$('#root [draggable=true]')) x.draggable = false
  }
  for (const x of $$('#root .settings input')) x.disabled = true
}
