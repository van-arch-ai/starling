let kbCollection = '',
  kbProject = ''
const noteProject = (n) => task(n.caseId)?.project || n.project || ''
const conflicts = (n) =>
  n.kind === 'quote'
    ? []
    : d.notes.filter(
        (x) =>
          x.id !== n.id &&
          x.kind !== 'quote' &&
          x.state === 'active' &&
          n.scope === x.scope &&
          x.title.toLowerCase() === n.title.toLowerCase(),
      )
const compareNotes = (n, others) =>
  `<div class="conflict">${tag('同名冲突', 'amber')}<p>请核对内容和适用范围。如需保留两条，请先修改新条目的标题。</p>${others.map((x) => sub('生效中 · v' + x.revision + ' · ' + (noteProject(x) || '工作区')) + link('note/' + x.id, h(x.title), 'ref') + textblock(x.body)).join('')}${sub('本条 · v' + n.revision + ' · ' + (noteProject(n) || '工作区'))}${textblock(n.body)}</div>`
document.addEventListener('change', (e) => {
  if (e.target.name === 'kbCollection') {
    kbCollection = e.target.value
    paint()
  }
  if (e.target.name === 'kbProject') {
    kbProject = e.target.value
    paint()
  }
})
const stateLabel = { active: '已发布', pending: '待审核', revoked: '已撤回' }
const noteKind = { decision: '决策', method: '方法', quote: '原文' }
const noteLink = (n) =>
  n
    ? link(
        'note/' + n.id,
        ico('book-open', 15) +
          '<span class="cut">' +
          h(n.title) +
          '</span>' +
          tag(n.state === 'active' ? 'v' + n.revision : stateLabel[n.state]),
        'sideitem',
      )
    : ''
const byState = (state) => knowledge().filter((n) => n.state === state && n.kind !== 'quote')
const quotes = () => knowledge().filter((n) => n.kind === 'quote' && n.state === 'active')
function kbSide() {
  return (
    panel('知识库', tool('note', 'plus', '新建知识')) +
    sub('工作区') +
    row('kb', '团队知识', 'library', approved().length) +
    row('review', '待审核', 'list-checks', byState('pending').length) +
    row('sources', '原文引用', 'quote', quotes().length) +
    row('trash', '已撤回', 'archive-restore', knowledge().filter((n) => n.state === 'revoked').length) +
    sub('共享知识库') +
    row('shared', '浏览与检索', 'book-open', d.shared ? tag('已连接', 'green') : '') +
    row('connections', '连接管理', 'cable') +
    sub('最近发布') +
    approved().slice(0, 8).map(noteLink).join('')
  )
}
const searchbox = (name, ph) =>
  `<form class="searchbar" data-form="${name}">${ico('search', 17)}<input name="q" placeholder="${ph}" value="${h(kbQuery)}">${save('搜索')}</form>`
function kbView() {
  if (route === 'connections')
    return pages(
      '连接管理',
      `<h1>知识服务</h1><div class="result"><div class="inline"><b>KBServer · 本机索引</b> ${tag('已加载', 'green')}</div><p>KBClient 通过回环地址检索已发布的条目。审核中、撤回的知识和原文不参与召回。</p>${btn('health', '检查服务', 'secondary')} ${h(health)}</div><div class="result"><div class="inline"><b>KBClient · 共享库</b> ${tag(d.shared ? '已连接' : '未连接')}</div>
 ${d.shared ? `<p>${h(d.kb.host)} · ${h(d.kb.workspace || '默认工作区')} · ${d.kb.write ? '可提交提案，权限由服务端确认' : '只读'}</p><div class="inline">${link('shared', '浏览知识库', 'primary')}${btn('disconnect', '断开连接', 'secondary')}</div>` : `<p>使用同级 KBClient 的配置文件和环境变量 KB_URL、KB_TOKEN、KB_WORKSPACE。密钥只在服务进程内使用。连接时读取条目以检查权限，之后由你主动检索或提交。</p>${btn('connect', '连接现有 KBClient', 'primary')}`}</div>`,
    )
  if (route === 'shared') {
    if (!d.shared)
      return pages(
        '共享知识库',
        blank(
          '尚未连接共享库',
          '使用现有 KBClient 配置，浏览条目、读取页面并将结果提交到本机审核。',
          link('connections', '管理连接', 'primary'),
          'cable',
        ),
      )
    return pages(
      '共享知识库',
      `<h1>${h(d.kb.workspace || d.kb.host)}</h1>${searchbox('remote', '在共享库检索原文')}<div class="inline">${btn('entries', '浏览条目', 'secondary')}${btn('readpage', '读取指定页', 'secondary')}</div>
 ${kbPage ? `<div class="result"><div class="inline"><b>${h(kbPage.title)}</b>${tag('v' + kbPage.version)}${kbPage.retired ? tag('已退役') : btn('trackPage', '跟踪此页并送审', 'primary') + btn('import/page', '编辑后送审', 'secondary')}</div>${textblock(kbPage.body)}</div>` : ''}
 ${kbMode ? sub(kbMode + ' · ' + kbResults.length) + kbResults.map((r, i) => `<div class="result"><div class="inline"><b>${h(r.title || r.key)}</b>${tag(r.status || '原文')}${r.incomplete ? tag('节选', 'amber') : ''}</div>${textblock(r.body || r.text)}${r.status === 'retired' ? '' : btn('import/' + i, '提交本机审核', 'secondary')}</div>`).join('') : ''}`,
      link('connections', '管理连接', 'secondary'),
    )
  }
  if (route === 'note') {
    const n = note(id)
    if (!n) return blank('条目不存在')
    const t = task(n.caseId)
    const linked = d.runs.filter((r) => r.related.some((k) => k.id === n.id))
    const op = (k, title, cls = 'secondary') =>
      btn('knowledge/' + k + '/' + n.id + '/' + n.revision, title, cls)
    return pages(
      '知识库 / ' + noteKind[n.kind],
      `<div class="inline">${tag(stateLabel[n.state], n.state === 'active' ? 'green' : 'amber')}${tag('v' + n.revision)}${n.scope ? tag(n.scope.startsWith('room:') ? '仅会话' : '私有项目', 'amber') : ''}${n.collection ? tag(n.collection) : ''}${noteProject(n) ? tag(noteProject(n)) : ''}${time(n.created)}${n.sample ? tag('示例') : ''}</div><h1>${h(n.title)}</h1>${conflicts(n).length ? compareNotes(n, conflicts(n)) : textblock(n.body)}
 <div class="mini">${n.state !== 'revoked' ? op('revoke', '撤回') : ''}${n.log.length ? op('undo', '恢复上一版') : ''}
 ${n.kind !== 'quote' && n.state === 'active' ? (n.scope?.startsWith('room:') ? '' : btn('use/' + id, '用于新任务', 'secondary')) + (n.scope ? '' : btn('promote/' + id, '整理成技能', 'secondary') + (isAdmin() ? btn('fromNote/' + id, '整理成工作流', 'secondary') : '') + (d.kb?.write ? btn('propose/' + id, '提交共享库提案', 'secondary') : '')) : ''}</div>
 ${n.origin ? sub('来源') + textblock(n.origin) : ''}${n.remote && isOwner() ? btn('kbDiff/' + id, ico('refresh-cw') + ' 核对共享版本', 'secondary') : ''}${n.document ? link('doc/' + n.document.id, '打开来源文档 · v' + n.document.revision, 'ref') : ''}
 ${t ? sub('来源任务') + link((t.room ? 'chat/' : 'issue/') + t.id, t.id + ' · ' + h(t.title), 'ref') + n.refs.map((v) => textblock(v + '　' + by(t.sources, v)?.line)).join('') : ''}
 ${linked.length ? sub('复用记录') + linked.map((r) => `<div class="line">${link('run/' + r.id, r.caseId + ' · ' + h(task(r.caseId).title), 'cut')}${tag('v' + r.related.find((x) => x.id === id).revision)}<div class="sp"></div>${n.state === 'active' ? btn('feedback/' + id + '/' + r.caseId, '反馈', 'secondary') : ''}</div>`).join('') : ''}
 ${n.feedback.map((f) => textblock(f.caseId + ' · ' + f.value + ' · ' + fmt(f.time))).join('')}
 ${sub('版本记录')}${n.log.map((x, i) => details('v' + (n.revision - i - 1) + ' · ' + stateLabel[x.state] + ' · ' + x.person + ' · ' + fmt(x.at), textblock(x.title + '\n' + x.body))).join('') || '<p>首次创建</p>'}
 ${(n.exports || []).map((x) => details(x.name + ' · v' + x.revision + ' · ' + fmt(x.at), textblock(JSON.stringify(x.result, null, 2)))).join('')}`,
      (n.kind !== 'quote' ? btn('editnote/' + id, ico('pencil', 14) + ' 编辑', 'secondary') : '') +
        (n.state !== 'active'
          ? op('publish', n.state === 'pending' ? '审核并发布' : '重新发布', 'primary')
          : ''),
    )
  }
  const allItems =
    route === 'review'
      ? byState('pending')
      : route === 'sources'
        ? quotes()
        : route === 'trash'
          ? knowledge().filter((n) => n.state === 'revoked')
          : approved()
  const collections = [
    ...new Set(
      knowledge()
        .map((n) => n.collection)
        .filter(Boolean),
    ),
  ]
  if (!collections.includes(kbCollection)) kbCollection = ''
  if (!d.projects.includes(kbProject)) kbProject = ''
  const items = allItems.filter(
    (n) =>
      (!kbCollection || n.collection === kbCollection) && (!kbProject || noteProject(n) === kbProject),
  )
  const matches = kbQuery
    ? items.filter(
        (n) =>
          (n.title + n.body).toLowerCase().includes(kbQuery.toLowerCase()) ||
          kbResults.some((x) => x.note === n.id),
      )
    : items
  const title = { review: '待审核', kb: '团队知识', sources: '原文引用', trash: '已撤回' }[route]
  return pages(
    '知识库',
    `<h1>${title} <small>${matches.length}</small></h1>${searchbox('kbsearch', '搜索标题或正文')}${cols(select('kbCollection', '分类', dict(collections, '所有分类'), kbCollection), select('kbProject', '项目', dict(d.projects, '所有项目'), kbProject))}<p>${{ review: '检查依据、冲突和关键假设。审核发布后 Agent 才能引用。', kb: '本机 KBServer 索引已发布知识。可在任务中指定版本，并在运行记录中追溯。', sources: '自动保留任务引用的原文，可撤回，不跨任务检索。', trash: '撤回的内容已从检索中移除，历史版本仍可恢复。' }[route]}</p><div class="rows">${matches.map((n) => link('note/' + n.id, `${ico(n.kind === 'quote' ? 'quote' : 'file-text', 18)}<div class="grow"><b>${h(n.title)}</b><p class="cut">${h(n.body)}</p></div>${conflicts(n).length ? tag('同名冲突', 'amber') : ''}${n.collection ? tag(n.collection) : ''}${n.scope ? tag('受限') : ''}${tag(noteKind[n.kind])}${tag('v' + n.revision)}${time(n.created)}`, 'line tall')).join('') || blank('暂无条目')}</div>`,
    newBtn('note', '新建知识'),
  )
}
