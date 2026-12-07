// Curated product-help questions. Showing suggestions never calls the model or search.
const QUESTIONS = {
  overview: { text: 'SceneSearch giúp tôi làm gì?', topic: 'overview' },
  query: { text: 'Tôi nên viết câu tìm kiếm thế nào?', topic: 'query' },
  modes: { text: 'Qwen khác SigLIP thế nào?', topic: 'modes' },
  example: { text: 'Giúp tôi viết query tìm xe đỏ qua ngã tư.', topic: 'query' },
  empty: { text: 'Vì sao tìm kiếm không có kết quả?', topic: 'empty' },
  score: { text: 'Điểm trên card có phải xác suất đúng không?', topic: 'search' },
  draft: { text: 'Làm sao lưu scene thành dataset?', topic: 'datasets', roles: ['engineer'] },
  export: { text: 'Tải manifest JSONL của dataset ở đâu?', topic: 'datasets', roles: ['engineer'] },
  storage: { text: 'Dataset có đồng bộ sang máy khác không?', topic: 'datasets', roles: ['engineer'] },
  ingest: { text: 'Admin nạp video mới như thế nào?', topic: 'ingestion', roles: ['admin'] },
  progress: { text: 'Admin xem tiến độ xử lý video ở đâu?', topic: 'ingestion', roles: ['admin'] },
  reprocess: { text: 'Xử lý lại video có cần upload lại không?', topic: 'ingestion', roles: ['admin'] },
  register: { text: 'Tôi đăng ký tài khoản như thế nào?', topic: 'account', roles: ['guest'] },
  session: { text: 'Phiên đăng nhập hết hạn thì làm gì?', topic: 'account' },
  embedding: { text: 'Embedding sẵn sàng chưa?', topic: 'overview', roles: ['engineer', 'admin'] },
  tasks: { text: 'Có bao nhiêu tác vụ đang chờ?', topic: 'ingestion', roles: ['admin'] },
  data: { text: 'Chatbox có gửi video cho model bên ngoài không?', topic: 'overview' }
}

const RELATED = {
  overview: ['query', 'modes', 'draft', 'ingest', 'register'],
  search: ['query', 'modes', 'score'],
  modes: ['query', 'score', 'empty'],
  query: ['example', 'modes', 'empty'],
  empty: ['query', 'modes', 'embedding'],
  datasets: ['draft', 'export', 'storage'],
  ingestion: ['progress', 'reprocess', 'tasks'],
  account: ['session', 'draft', 'ingest', 'register'],
  latency: ['embedding', 'query', 'modes'],
  'assistant.scope': ['data', 'overview', 'query'],
  'assistant.data': ['overview', 'query'],
  'assistant.api': ['data', 'overview'],
  'query.draft': ['empty', 'modes'],
  'clarify.topic': ['query', 'modes', 'draft', 'ingest', 'register'],
  'clarify.scene': ['example', 'query', 'modes'],
  'clarify.query_edit': ['example', 'query', 'modes'],
  'clarify.query_context': ['example', 'query', 'modes'],
  'datasets.title': ['draft', 'export'],
  'datasets.steps': ['export', 'storage'],
  'status.scope': ['embedding', 'tasks'],
  runtime: ['embedding', 'tasks', 'empty']
}

const normalise = text => text.toLowerCase().normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, ' ').trim()
const roleKey = role => ['engineer', 'admin'].includes(role) ? role : 'guest'

function selectQuestions(ids, role, asked = [], limit = 3) {
  const previous = new Set(asked.map(normalise))
  return [...new Set(ids)].map(id => QUESTIONS[id])
    .filter(question => question && (!question.roles || question.roles.includes(roleKey(role))))
    .filter(question => !previous.has(normalise(question.text)))
    .slice(0, limit).map(question => question.text)
}

export function initialQuestions(role) {
  return selectQuestions(['overview', 'query', 'modes', 'draft', 'ingest', 'register'], role, [], 4)
}

export function followupQuestions(response, role, asked = []) {
  if (!response || response.intent === 'out_of_scope') return null
  const ids = response.reply_source === 'runtime' ? RELATED.runtime : (
    response.answer_ids?.length
      ? response.answer_ids.flatMap(id => RELATED[id] || RELATED[id.split('.')[0]] || [])
      : (response.references || []).flatMap(reference => RELATED[reference.id] || [])
  )
  // Unknown answers must not be used to infer a topic from arbitrary model text.
  if (!ids.length) return null
  const questions = selectQuestions(ids, role, asked)
  if (questions.length) return { kind: 'related', questions }

  const topics = new Set([
    ...(response.references || []).map(reference => reference.id),
    ...(response.answer_ids || []).map(id => {
      if (id === 'clarify.scene' || id.startsWith('clarify.query_')) return 'query'
      if (/^(assistant|clarify|status)\./.test(id)) return 'overview'
      return id.split('.')[0]
    }),
    ...(response.reply_source === 'runtime' ? ['overview'] : [])
  ])
  const alternatives = Object.keys(QUESTIONS)
    .filter(id => !ids.includes(id) && !topics.has(QUESTIONS[id].topic))
  const otherQuestions = selectQuestions(alternatives, role, asked)
  return { kind: otherQuestions.length ? 'other' : 'exhausted', questions: otherQuestions }
}
