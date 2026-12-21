function error(e) {
  if (modal.open && $('.error', modal)) $('.error', modal).textContent = e.message
  else say(e.message)
}
async function submit(form) {
  if (liveSession && modal.contains(form)) return liveSession.choose('leaveLive')
  const f = new FormData(form),
    p = Object.fromEntries(f)
  const [op, v, k] = form.dataset.form.split('/')
  const list = (key) => f.getAll(key)
  if (studioForms.has(op)) return studioSubmit(op, v, k, p, list)
  if (extraOps.includes(op)) return moreSubmit(form, op, v, k, p, list)
  const selected = () => list('links').map((id) => ({ id, revision: note(id)?.revision }))
  const flags = { dispatch: !!p.dispatch, approve: !!p.approve }
  const allow = () => {
    if (p.engine !== 'local' && p.engine && !p.approve) throw Error('请确认模型使用范围')
  }
  let dest
  switch (op) {
    case 'upload': {
      const file = f.get('workfile')
      if (file.size > 96000) throw Error('文件过大')
      await act(
        'file',
        { id: v, name: file.name, base: Number(k), body: await file.text() },
        '已保存工作文件',
      )
      break
    }
    case 'issue':
    case 'newchat': {
      if (flags.dispatch || op === 'newchat') allow()
      const room = op === 'newchat'
      const a = await act('issue', {
        ...p,
        ...flags,
        links: list('links'),
        documents: form.querySelector('[name=documents]') ? list('documents') : undefined,
        knowledge: p.engine === 'local' ? undefined : selected(),
        parent: room ? undefined : v,
        ...(room
          ? { title: p.intent.trim().slice(0, 40), assignee: p.target, dispatch: true, room: true }
          : {}),
      })
      dest = (room ? 'chat/' : 'issue/') + a
      break
    }
    case 'edit':
      await act('change', { id: v, fields: p, updated: k }, '任务已保存')
      break
    case 'assign':
      await act(
        'change',
        { id: v, fields: { assignee: p.assignee }, dispatch: flags.dispatch },
        '已更新负责人',
      )
      break
    case 'filter':
      filters = p
      chosen.clear()
      paint()
      break
    case 'view':
      dest = 'view/' + (await act('view', p))
      break
    case 'bulk': {
      const fields = Object.fromEntries(Object.entries(p).filter(([, v]) => v))
      if (!Object.keys(fields).length) throw Error('请至少修改一个属性')
      await act('bulk', { ids: [...chosen], fields }, '已批量更新')
      chosen.clear()
      paint()
      break
    }
    case 'dispatch':
      if (p.worker && !p.allowWorker) throw Error('请确认允许执行端接收任务')
      allow()
      await act(
        'dispatch',
        {
          id: v,
          engine: p.engine,
          worker: p.worker,
          approve: flags.approve || !!p.allowWorker,
          target: p.target,
          knowledge: selected(),
        },
        '已加入执行队列',
      )
      if (!['issue', 'chat'].includes(route)) dest = 'issue/' + v
      break
    case 'attach':
      await act('change', { id: v, fields: { links: list('links') } }, '已更新知识引用')
      break
    case 'append':
      await act('append', { id: v, text: p.text, mode: 'squad' })
      break
    case 'decide':
      await act('decide', { id: k, card: v, answer: p.answer, publish: !!p.publish })
      break
    case 'reply': {
      const t = task(v)
      if (t.room && activeRun(t)) {
        await act('roomQueue', { id: v, body: p.body }, '消息已加入队列，将使用本机规则继续')
        $('#root .composer textarea').value = ''
        break
      }
      const target = p.target || (!t.room && runnable().find((a) => p.body.includes('@' + a.name))?.id)
      const linked = (t.links || []).map(note).filter((n) => n?.state === 'active')
      const approve =
        p.engine && p.engine !== 'local'
          ? confirm(
              '确认将对话、上次回复、成员指令和以下已关联知识发送至模型？可能产生费用。\n' +
                (linked.map((n) => n.title + ' v' + n.revision).join('\n') || '无关联知识'),
            )
          : false
      if (p.engine && p.engine !== 'local' && !approve) return
      await act(
        'reply',
        {
          ...p,
          target,
          id: v,
          approve,
          knowledge: approve ? linked.map((n) => ({ id: n.id, revision: n.revision })) : undefined,
        },
        target ? '已提交协作请求' : '已发送',
      )
      const el = $('#root .composer')
      if (el) {
        el.reset()
        $('textarea', el).value = ''
        $('[name=file]', el).value = ''
        if ($('[name=target]', el)) $('[name=target]', el).value = ''
        el.parentNode.scrollTop = el.parentNode.scrollHeight
      }
      break
    }
    case 'settings':
      localStorage.starTheme = p.theme
      theme()
      if (!isOwner()) return say('外观已更新')
      await act('settings', { ...p, hideExamples: !!p.hideExamples }, '已保存')
      break
    case 'project':
      dest = 'project/' + (await act('manageProject', { ...p, id: v }))
      break
    case 'agent':
      dest =
        'agent/' + (await act('saveAgent', { ...p, id: v, tools: list('tools'), library: list('links') }))
      break
    case 'squad':
      dest =
        'squad/' + (await act('squad', { ...p, id: v, members: list('members'), library: list('links') }))
      break
    case 'promote':
      await act('skill', { ...p, origin: v, revision: Number(k) }, '技能已创建')
      dest = 'skills'
      break
    case 'member':
    case 'skill':
      await act(op, { ...p, id: v }, '已保存')
      break
    case 'timer':
      dest = 'auto/' + (await act('timer', { ...p, id: v, approve: !!p.approve, runOnly: !!p.runOnly }))
      break
    case 'remove':
      await act('remove', { kind: v, id: k }, '已移除')
      dest = {
        workflow: 'flows',
        view: 'issues',
        agent: 'team',
        member: 'members',
        project: 'projects',
        skill: 'skills',
        timer: 'auto',
        squad: 'squads',
      }[v]
      break
    case 'note':
      dest =
        'note/' +
        (await act(
          'note',
          { ...p, id: v, refs: list('refs'), draft: !!p.draft },
          p.draft ? '已提交审核' : '已保存，请核对发布状态',
        ))
      break
    case 'resolveKnowledge':
      await act(
        'knowledge',
        { op: 'publish', note: v, revision: Number(k), replace: !!p.replace, ids: list('prior') },
        '已替换生效版本',
      )
      break
    case 'editnote':
      await act('knowledge', { ...p, op: 'edit', note: v, revision: Number(k) }, '已保存版本')
      break
    case 'feedback':
      await act('knowledge', { ...p, id: k, op: 'feedback', note: v, revision: note(v).revision })
      break
    case 'kbsearch':
    case 'remote': {
      const result = p.q.trim() ? await api('search', { q: p.q, remote: op === 'remote' }) : []
      kbQuery = p.q
      kbResults = result
      kbMode = '检索结果'
      kbPage = null
      paint()
      break
    }
    case 'readpage':
      kbPage = await api('kb', { op: 'page', ...p })
      kbMode = ''
      kbResults = []
      paint()
      break
    case 'propose': {
      const r = await api('kb', {
        ...p,
        op: 'propose',
        confirm: true,
        base: Number(p.base),
        note: v,
        revision: Number(k),
      })
      await refresh(true)
      dialog(
        '提案返回',
        textblock(
          '已变更 ' +
            r.pages.filter((x) => x.changed).length +
            ' 页，问题 ' +
            r.issues +
            ' 项。' +
            (r.recovered ? '存在回滚，请检查共享库。' : '') +
            JSON.stringify(r.pages, null, 2),
        ),
      )
      return
    }
    default:
      return
  }
  if (modal.open) modal.close()
  if (dest) go(dest)
}
document.addEventListener('submit', async (e) => {
  e.preventDefault()
  const form = e.target
  if (form.dataset.sending) return
  const b = $('button[type=submit]', form)
  form.dataset.sending = '1'
  if (b) b.disabled = true
  try {
    await submit(form)
  } catch (e) {
    error(e)
  } finally {
    delete form.dataset.sending
    if (b) b.disabled = false
  }
})
document.addEventListener('click', (e) => {
  const a = e.target.closest('a')
  if (a) {
    modal.close()
    if (nav) {
      nav = false
      root.classList.remove('mobileopen')
    }
    return
  }
  const x = e.target.closest('[data-do]')
  if (x) {
    action(x.dataset.do, x).catch(error)
    return
  }
  const card = e.target.closest('[data-card]')
  if (card) go('issue/' + card.dataset.card)
})
document.addEventListener('input', (e) => {
  if (e.target.name === 'search') matches(e.target.value)
})
document.addEventListener('change', async (e) => {
  const x = e.target
  try {
    if (x.dataset.field) {
      const t = task(id)
      await act(
        'change',
        { id, fields: { [x.dataset.field]: x.value }, updated: t.updated },
        '任务已更新',
      )
    }
    if (x.name === 'engine' && x.closest('dialog') && $('.consent', modal))
      $('.consent', modal).hidden = x.value === 'local'
    if (x.name === 'target' && $('#suggested', modal))
      $('#suggested', modal).innerHTML = linksField(
        recommended(task(x.form.dataset.form.split('/')[1]), x.value),
      )
    if (x.type === 'file' && x.name !== 'skillfile' && x.name !== 'workfile' && x.files[0]) {
      const file = x.files[0]
      if (file.size > 48000) throw Error('请选择不超过 12000 字的文本文件')
      const text = await file.text(),
        el = $('textarea', x.form)
      if (text.includes('\0') || el.value.length + text.length + file.name.length + 3 > 12000)
        throw Error('仅支持总计 12000 字以内的文本内容')
      $('[name=file]', x.form).value = file.name
      el.value += '\n' + file.name + '\n' + text
    }
  } catch (err) {
    error(err)
    if (x.dataset.field) paint()
  }
})
document.addEventListener('dragstart', (e) => {
  const x = e.target.closest('[data-card]')
  if (x) {
    e.dataTransfer.setData('text/plain', x.dataset.card)
    e.dataTransfer.effectAllowed = 'move'
    x.classList.add('dragging')
  }
})
document.addEventListener('dragover', (e) => {
  const x = e.target.closest('[data-stage]')
  if (x && $('.dragging')) {
    e.preventDefault()
    $$('.drop').forEach((d) => d.classList.remove('drop'))
    x.classList.add('drop')
  }
})
document.addEventListener('drop', (e) => {
  e.preventDefault()
  const s = e.target.closest('[data-stage]'),
    x = $('.dragging')
  if (s && x)
    act(
      'change',
      { id: x.dataset.card, fields: { [s.dataset.group || 'status']: s.dataset.stage } },
      '状态已更新',
    ).catch(error)
})
document.addEventListener('dragend', () =>
  $$('.drop,.dragging').forEach((x) => x.classList.remove('drop', 'dragging')),
)
document.addEventListener('keydown', (e) => {
  const el = e.target
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && el.form) {
    e.preventDefault()
    el.form.requestSubmit()
    return
  }
  if (modal.open) {
    if (el.name === 'search' && e.key === 'Enter') {
      e.preventDefault()
      $('#matches a')?.click()
    }
    return
  }
  if (e.key === 'Escape') {
    drawer = nav = false
    root.classList.remove('showprops', 'mobileopen')
    return
  }
  if (!d) return
  const keys = { ...defaultKeys, ...preferences().keys }
  if (e.altKey && e.key.toLowerCase() === keys.chat) {
    e.preventDefault()
    toggleFloating()
    return
  }
  if (
    (e.ctrlKey || e.metaKey) &&
    !e.shiftKey &&
    !el.closest('input,textarea,select') &&
    !e.altKey &&
    e.key.toLowerCase() === keys.undo &&
    d.undo?.expires > Date.now()
  ) {
    e.preventDefault()
    action('undoChange/' + d.undo.id).catch(error)
    return
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === keys.find) {
    e.preventDefault()
    quickSearch()
    return
  }
  if (
    !e.ctrlKey &&
    !e.altKey &&
    !e.metaKey &&
    !el.closest('input,textarea,select') &&
    !isGuest() &&
    e.key.toLowerCase() === keys.create
  ) {
    e.preventDefault()
    editIssue()
  }
})
window.addEventListener('hashchange', locate)
locate()
let failed = false
async function poll() {
  try {
    if (
      !authPaused &&
      !document.hidden &&
      !$('.dragging') &&
      !modal.open &&
      !$('#root form[data-sending]') &&
      !document.activeElement?.closest('#root input,#root textarea,#root select')
    )
      await refresh()
    if (failed && d) {
      failed = false
      say('已恢复连接')
    }
  } catch (e) {
    if (!failed && d) {
      failed = true
      say('服务连接中断，正在重连…')
    }
  }
  setTimeout(poll, 1250)
}
poll()
