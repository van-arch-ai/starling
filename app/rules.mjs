// Offline triage. Preserve the input text instead of completing uncertain details.
const dates =
  /(?:[上下这本]?周[一二三四五六日天]|(?:\d+月)?\d+[号日]|今天|明天|后天|本月|月底|下月|今晚|明早)(?:\s*(?:上午|下午|晚上)?\s*\d{1,2}\s*(?:点|[:：]\d\d))?前?/
const subject =
  /[\u4e00-\u9fa5a-zA-Z0-9]{1,16}?(?:字段对照表初稿|对照表初稿|对照表|清单初稿|清单|文档|初稿|方案|样稿|报价单|报告|合同|图纸|样品|原型|代码|演示|表格|数据|版本)/
const split = (text) =>
  text
    .split(/(?<=[。！？!?；;])\s*/)
    .map((s) => s.trim())
    .filter(Boolean)
export function messages(text, offset = 0) {
  return text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((line, i) => {
      const m = line.match(/^(.{1,100}?)(?:：|:(?!\d))\s*(.+)$/)
      const head = m?.[1]?.trim() || ''
      const parts = head.split(/\s*[·|｜]\s*/)
      return {
        id: 'M' + (offset + i + 1),
        line,
        who: parts.at(-1) || '材料',
        channel: parts.at(-2) || '',
        time: parts.slice(0, -2).join(' '),
        body: m?.[2]?.trim() || line,
      }
    })
}
function topic(text) {
  if (text.includes('完整方案') || text.includes('完整迁移方案')) return '完整迁移方案'
  if (text.includes('对照表'))
    return (text.includes('字段') ? '字段' : '') + (text.includes('初稿') ? '对照表初稿' : '对照表')
  const tidy = text.replace(dates, '').replace(/^(我会|我们|我|请|确认|把|给|完整|客户|方案要等)+/, '')
  const cand = tidy
    .split(/(?:发给|提交|交付|提供|把|完成|交给|发送|收到|需要|给|要等|已经|，|。|：|到|交|发)/)
    .map((s) => s.trim())
    .filter(Boolean)
  return (
    cand.map((t) => t.match(subject)?.[0]).find(Boolean) ||
    cand.find((t) => t.length > 1 && t.length < 14) ||
    text.slice(0, 23)
  )
}
export function observations(sources, agent = 'all') {
  const out = []
  for (const msg of sources) {
    for (const text of split(msg.body)) {
      const tentative =
        /争取|尽量|计划|希望|能否|能不能|[?？]|考虑|想要|建议|预期|可能|力争|如果|预计|看情况|也许|打算/.test(
          text,
        )
      const negative =
        /没(?:有)?答应|不承诺|取消|不再|没有承诺|不保证|不能保证|尚未|没收到|未收到|还没|没发|没有发|不会|未承诺|未交付|没有收到|没能|并未/.test(
          text,
        )
      const uncertain =
        /记得|好像|听说|据说|转述|不确定|待定|再定|另定|暂缓|延期|没说好|矛盾|待确认|有分歧|更正|旧版|改到|改为|依赖|取决于/.test(
          text,
        )
      const received = /收到|收到了|已收|已签收|验收通过/.test(text)
      const shared = /发在|发到|发过|放在|放到|发了|发群|已发|已交|放内部|分享|发给.+了/.test(text)
      const deadline = text.match(dates)?.[0]
      const agreed = /承诺|答应|保证|我来|负责|我会|确认交|定于|约定|我负责/.test(text)
      const action =
        /发送|发给|给你|给客户|完成|提交|交付|交给|提供|上线|交稿|出具|搞定|整理|发出|交|发|给|安排|到场|寄出|更新/.test(
          text,
        )
      let kind =
        tentative && !uncertain
          ? 'wish'
          : negative || uncertain
            ? 'risk'
            : received
              ? 'received'
              : shared
                ? 'shared'
                : agreed || (deadline && action)
                  ? 'promise'
                  : 'context'
      const relevant = {
        scope: ['promise', 'wish'],
        doubt: ['risk', 'wish'],
        proof: ['received', 'shared', 'promise'],
        method: ['shared', 'risk', 'received', 'context'],
        plan: ['context', 'wish', 'promise'],
      }
      if (agent !== 'all' && !relevant[agent]?.includes(kind)) continue
      out.push({
        kind,
        text,
        ref: msg.id,
        who: msg.who,
        channel: msg.channel,
        deadline,
        topic: topic(text),
      })
    }
  }
  return out
}
const strip = (s) => s.replace(/完整|迁移|字段|初稿|客户|我们|对照表格/g, '')
function related(a, b) {
  const t = strip(a.topic)
  if (t.length < 2) return false
  return [t, t.slice(-2)].some((k) => k.length > 1 && b.text.includes(k))
}
export function compose(objs) {
  const cards = []
  function card(type, title, detail, rows, question = '') {
    cards.push({ type, title, detail, refs: [...new Set(rows.map((x) => x.ref))], question })
  }
  const risks = objs.filter((x) => x.kind === 'risk'),
    promises = objs.filter((x) => x.kind === 'promise')
  const used = new Set()
  for (const p of promises) {
    const pair = promises.filter(
      (o) => o !== p && related(p, o) && o.deadline && p.deadline && o.deadline !== p.deadline,
    )
    if (pair.length) {
      if (!used.has(p))
        card(
          'review',
          p.topic + '的时间说法不同',
          '材料给出了不同交期，先核实哪个约定有效。',
          [p, ...pair],
          '请确认最新交期，并补充相关依据。',
        )
      ;[p, ...pair].forEach((o) => used.add(o))
      continue
    }
    const proof = objs.filter((o) => ['shared', 'received'].includes(o.kind) && related(p, o))
    const received = proof.find(
      (o) => o.kind === 'received' && (/客户|对方/.test(o.channel + o.who) || /客户已收到/.test(o.text)),
    )
    const shared = proof.find((o) => o.kind === 'shared' && /内部|团队/.test(o.channel + o.text))
    const blockers = risks.filter((o) => related(p, o) || (received && /旧版|收错|更正/.test(o.text)))
    const caution = blockers.length > 0
    const detail =
      received && !caution
        ? '已找到客户确认收件的记录，是否通过验收仍需另行确认。'
        : shared
          ? '目前只有内部分享记录，尚无明确的客户收件证据。'
          : '当前材料不足以确认对方是否收件。'
    card(
      caution ? 'review' : received ? 'received' : 'commit',
      p.topic,
      `${p.who} · ${p.deadline || '时间待补充'}。${caution ? '存在补充或更正，原结论需要复核。' : detail}`,
      [p, ...proof, ...blockers],
      caution ? '请核实这项承诺是否仍然有效。' : '',
    )
    blockers.forEach((o) => used.add(o))
    proof.forEach((o) => used.add(o))
  }
  for (const r of risks) {
    if (used.has(r)) continue
    const matches = objs.filter((o) => o !== r && related(r, o) && ['risk', 'wish'].includes(o.kind))
    const peer = matches.find((o) => o.kind === 'risk' && o.who !== r.who)
    const recall = [r, ...matches].find((o) => /记得|电话|听说/.test(o.text))
    const title = peer ? r.topic + '的交付时间有分歧' : '需要核实 · ' + r.topic
    const what = peer ? `${r.who}说“${r.text}” ${peer.who}说“${peer.text}”` : r.text
    const ask = recall
      ? `请${recall.who}核实，是否已明确承诺${recall.deadline || '具体'}交付？`
      : '需要补充哪条依据才能确定？'
    card('review', title, what, [r, ...matches], ask)
    ;[r, ...matches].forEach((o) => used.add(o))
  }
  for (const o of objs.filter((x) => !used.has(x) && x.kind === 'wish'))
    card('expect', '意向或期望', o.text, [o])
  for (const o of objs.filter(
    (x) => !used.has(x) && ['shared', 'received', 'context'].includes(x.kind),
  )) {
    if (cards.length < 18) card('fact', o.who + '的记录', o.text, [o])
  }
  if (!cards.length && objs.length) card('fact', '原文摘录', objs[0].text, [objs[0]])
  return cards
}
