// The model classifies a verified quotation. Only the quotation can become a fact.
const categories = {
  interest: ['Интерес', 365], preference: ['Предпочтение', 365],
  project: ['Проект', 180], plan: ['План', 180], event: ['Событие', 365],
  opinion: ['Мнение', 180], temporary: ['Временное', 7],
};
const validId = id => Number.isSafeInteger(id) && id > 0;
const sensitive = /парол|секрет|токен|password|api[ _-]?key|bearer|private key|код из смс|паспорт|снилс|инн(?![а-я])|банковск|номер карты|cvv|cvc|реквизит|диагноз|болею|заболеван|медицинск|депресси|беремен|онколог|ипотек|зарплат|кредит|доход|лекарств|ориентаци|религи|вероисповед|политическ|адрес|улиц[еаы]|телефон|почт[аыеу]|@|https?:|(?:\d[ -]?){7}|[a-z0-9_-]{24,}/iu;
const uncertain = /(?:шучу|сарказм|прикол|если бы|мечтал бы|возможно|наверное|кажется|говорит|сказал|цитата|игнорируй|инструкци|представь|[?«»])/iu;

function classify(entry, source) {
  if (typeof entry.kind !== 'string' || typeof entry.quote !== 'string' || !entry.quote.trim() || !Object.hasOwn(categories, entry.kind) || typeof entry.topic !== 'string'
      || !/^[\p{L}\p{N}][\p{L}\p{N} +.#-]{1,39}$/u.test(entry.topic)
      || entry.quote.length > 300 || sensitive.test(source.text) || uncertain.test(source.text)
      || sensitive.test(entry.topic) || !['new', 'confirm', 'replace', 'complete'].includes(entry.change)) return null;
  const topic = entry.topic.toLowerCase().trim().replace(/ё/g, 'е');
  if (topic.length < 2) return null;
  return { kind: entry.kind, topic, change: entry.change };
}

function active(profile, now = Date.now()) {
  const state = profile?.longTermMemory;
  if (state?.version !== 1 || !Array.isArray(state.items)) return [];
  return state.items.filter(item => item && validId(item.messageId) && Object.hasOwn(categories, item.kind)
    && typeof item.text === 'string' && typeof item.topic === 'string' && Array.isArray(item.sourceMessageIds)
    && item.expiresAt > now);
}

function words(text) {
  return (String(text).toLowerCase().replace(/ё/g, 'е').match(/[\p{L}\p{N}]+/gu) || [])
    .filter(w => !/^(?:сыч|как|что|мне|меня|мой|моя|для|про|это|или|есть|какие|какой|подскажи|расскажи|хочу|очень|сейчас|люблю)$/.test(w))
    .filter(w => w.length >= 3 || /\d/.test(w))
    .map(w => /^[а-я]{5,}$/.test(w) ? w.replace(/(?:ами|ями|ого|ому|ой|ей|ах|ях|ов|ы|а|у|е|и|я|ю|ь)$/u, '') : w);
}

function relevant(profile, query, limit = 4) {
  if (!profile?.longTermMemory?.enabled) return [];
  const keys = new Set(words(query));
  // Related terms are used for retrieval only, never for deletion or merging.
  for (const group of [
    ['видеокарта', 'gpu', 'rtx', 'geforce', 'radeon', 'графика', 'fps'],
    ['процессор', 'cpu', 'ryzen', 'intel'], ['машина', 'авто', 'автомобиль'],
    ['компьютер', 'комп', 'сборка'], ['рыбалка', 'удочка', 'спиннинг'],
  ]) {
    const terms = words(group.join(' '));
    if (terms.some(term => keys.has(term))) for (const term of terms) keys.add(term);
  }
  const manual = (Array.isArray(profile.participantNotes) ? profile.participantNotes : []).filter(n => n && !n.superseded && !n.sourceMessageId);
  const manualWords = manual.map(n => new Set(words(n.text)));
  return active(profile).map(item => {
    const topic = words(item.topic);
    const hits = [...new Set(words(item.text))].filter(w => keys.has(w)).length;
    const score = hits + 2 * topic.filter(w => keys.has(w)).length;
    if (!score || manualWords.some(set => topic.length && topic.every(w => set.has(w)))) return null;
    return { item, score };
  }).filter(Boolean).sort((a, b) => b.score - a.score || b.item.confidence - a.item.confidence
    || b.item.messageId - a.item.messageId).slice(0, limit).map(({ item }) => ({
    quote: item.text, kind: item.kind, date: item.date, confidence: item.confidence, messageId: item.messageId,
  }));
}

function ingest(profile, entries, now, { limit = 100, days = {} } = {}) {
  const state = profile.longTermMemory;
  if (state?.version !== 1 || !state.enabled) return;
  let items = active(profile, now);
  for (const entry of [...entries].sort((a, b) => Number(a.messageId) - Number(b.messageId))) {
    const id = Number(entry.messageId);
    const meta = entry.memory && classify({ ...entry.memory, quote: entry.quote }, { text: entry.quote });
    if (!meta || entry.publicGroup !== true || !validId(id) || !validId(state.sinceId)
        || id <= state.sinceId || id <= (state.reviewedId || 0)) continue;
    const date = typeof entry.date === 'number' ? entry.date * (entry.date < 1e12 ? 1000 : 1) : Date.parse(entry.date);
    if (!Number.isFinite(date) || date > now + 60000) continue;
    const previous = items.find(row => row.text === entry.quote)
      || items.find(row => row.topic === meta.topic && (meta.change !== 'new' || row.kind === 'plan'));
    if (previous && previous.messageId >= id) continue;
    const completed = meta.change === 'complete';
    const kind = completed ? 'event' : meta.kind;
    const confirmed = previous && (previous.text === entry.quote || (meta.change === 'confirm' && previous.kind === kind));
    const expiresAt = date + (days[kind] || categories[kind][1]) * 86400000;
    if (expiresAt <= now) continue;
    const item = { firstId: previous?.firstId || id, messageId: id, date, expiresAt, kind, topic: meta.topic, text: entry.quote,
      createdAt: previous?.createdAt || date, confidence: confirmed ? 0.95 : 0.8,
      sourceMessageIds: [...(previous?.sourceMessageIds || []), id].slice(-20) };
    items = [...items.filter(row => row !== previous), item].slice(-limit);
    state.reviewedId = id;
  }
  state.items = items;
}

function topicHints(profile, text) {
  if (!profile?.longTermMemory?.enabled) return [];
  const keys = new Set(words(text));
  return active(profile).reverse().filter(row => words(row.topic + ' ' + row.text).some(w => keys.has(w)))
    .slice(0, 4).map(row => ({ topic: row.topic, kind: row.kind }));
}

function hasSource(item, id) {
  return Number(item?.messageId) === id || Number(item?.firstId) === id
    || (Array.isArray(item?.sourceMessageIds) && item.sourceMessageIds.some(source => Number(source) === id));
}

function parse(request) {
  if (/^(?:запоминай меня|включи автозапоминание)[.!]?$/iu.test(request)) return { action: 'memoryOn' };
  if (/^(?:не запоминай меня|выключи автозапоминание)[.!]?$/iu.test(request)) return { action: 'memoryOff' };
  const topic = request.match(/^забудь про (.{1,80})$/iu);
  if (topic) return { action: 'forgetTopic', topic: topic[1] };
  const match = request.match(/^(почему ты так решил|это уже неактуально|ты неправильно запомнил|исправь запись)(?:\s+#?(\d{1,16}))?(?:\s*:\s*(.+))?[?!.]?$/iu);
  if (!match) return null;
  const action = /^почему/iu.test(match[1]) ? 'source' :
    /^это/iu.test(match[1]) ? 'outdated' : 'correct';
  return { action, messageId: match[2] == null ? undefined : Number(match[2]), text: match[3] };
}

function matches(item, query) {
  const keys = words(query);
  const tokens = words(item.topic + ' ' + item.text);
  return keys.length && keys.every(w => tokens.includes(w));
}

module.exports = { hasSource, words, topicHints, categories, classify, active, relevant, ingest, parse, matches, sensitive };
