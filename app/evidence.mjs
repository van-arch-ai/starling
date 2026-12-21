// Score paragraphs only within the documents and knowledge the run may use.
function words(text) {
  const result = []
  for (const [token] of text.toLowerCase().matchAll(/[\p{Script=Han}]+|[a-z0-9_-]+/gu)) {
    if (!/^\p{Script=Han}/u.test(token)) result.push(token)
    else for (let i = 1; i < token.length; i++) result.push(token.slice(i - 1, i + 1))
  }
  return result
}
function paragraphs(input, kind) {
  const result = []
  for (const item of input) {
    let line = 0
    for (const raw of item.body.split(/\r?\n/)) {
      line++
      const text = raw.trim()
      if (!text) continue
      for (let start = 0; start < text.length; start += 600) {
        const quote = text.slice(start, start + 600)
        result.push({ kind, id: item.id, title: item.title, revision: item.revision, line, quote })
      }
    }
  }
  return result
}
export function rankEvidence(task, documents, notes) {
  const parts = [...paragraphs(documents, 'doc'), ...paragraphs(notes, 'note')]
  if (!parts.length) return []
  const query = new Set(
    words(
      [
        task.title,
        task.intent,
        ...task.sources
          .filter((s) => !s.superseded)
          .slice(-6)
          .map((x) => x.line),
      ].join(' '),
    ),
  )
  const df = new Map()
  let total = 0
  const records = parts.map((part) => {
    const terms = words(part.quote)
    total += terms.length
    const tf = new Map()
    for (const term of terms) if (query.has(term)) tf.set(term, (tf.get(term) || 0) + 1)
    for (const term of tf.keys()) df.set(term, (df.get(term) || 0) + 1)
    return { tf, length: terms.length, part }
  })
  const average = total / records.length || 1
  for (const record of records) {
    let score = 0
    for (const [term, f] of record.tf) {
      const idf = Math.log((parts.length + 1) / (df.get(term) + 0.5))
      score += (idf * f * 2.2) / (f + 1.2 * (0.25 + (0.75 * record.length) / average))
    }
    record.score = score
  }
  const best = new Map()
  for (const { part, score } of records.sort((a, b) => b.score - a.score)) {
    if (score > 0 && !best.has(part.kind + part.id)) best.set(part.kind + part.id, part)
  }
  return [...best.values()]
}

// Explicit, comparable field values only. A mismatch creates a question, never a conclusion.
function fields(text) {
  const values = new Map()
  for (const [_, key, value] of text.matchAll(
    /(上线日期|交付日期|截止日期|截止时间|验收日期|交付时间|预算上限|预算|报价|负责人|审批人|验收人|最低通过率|通过率)\s*(?:[:：=]|为|是|定为|定在)\s*([^，。；;！？!?\s、]{1,32})/gu,
  )) {
    if (!/^(暂无|未定|无|待定|暂定|待确认)/.test(value)) values.set(key, value)
  }
  return values
}
export function crosscheck(task, documents, notes) {
  const evidence = rankEvidence(task, documents, notes)
  const reviews = []
  const seen = new Map(),
    pending = new Map()
  const compare = (key, first, second) => {
    const a = first.value,
      b = second.value
    if (a === b || pending.has(key)) return
    const source = second.part
    const from = source
      ? source.title + ' · v' + source.revision + ' 第 ' + source.line + ' 行'
      : second.id
    pending.set(key, {
      type: 'review',
      title: '核对' + key,
      refs: [first.id, ...(source ? [] : [second.id])],
      detail: first.id + ' 中的' + key + '为「' + a + '」，' + from + ' 中为「' + b + '」。',
      question: '请确认是否适用同一范围，并记录采用的依据。',
      evidence: source,
    })
  }
  for (const s of task.sources.filter((x) => !x.superseded)) {
    if (/关键假设|前提尚未|假设.+(?:决定|承诺|批准|上线|交付)/.test(s.line))
      reviews.push({
        type: 'review',
        title: '关键假设 · ' + s.id,
        refs: [s.id],
        detail: s.line,
        question: '请确认假设成立的证据、适用范围与决定。',
      })
    for (const [key, value] of fields(s.line)) {
      const item = { value, id: s.id }
      if (seen.has(key)) compare(key, seen.get(key), item)
      else seen.set(key, item)
    }
  }
  if (seen.size)
    for (const part of [...paragraphs(documents, 'doc'), ...paragraphs(notes, 'note')])
      for (const [key, value] of fields(part.quote))
        if (seen.has(key)) compare(key, seen.get(key), { part, value })
  return { evidence, reviews: [...reviews, ...pending.values()] }
}
