const memory = require('../services/long-term-memory');
const { cookTitle } = require('./feeding');
const NOTE_TYPES = Object.freeze({
  исправление: 'Исправление', интерес: 'Интерес', проект: 'Проект', мнение: 'Мнение', событие: 'Событие', роль: 'Роль в чате',
  легенда: 'Легенда', навык: 'Навык', помощь: 'Полезный ответ',
});
const DOSSIER_GENRES = new Map([
  ['прожарь меня', 'дружеская прожарка'], ['составь моё резюме', 'шуточное резюме'],
  ['сделай на меня ориентировку', 'пародийная ориентировка'], ['опиши меня как npc', 'персонаж NPC'],
  ['напиши мою легенду', 'эпическая биография'], ['продай меня', 'абсурдное шуточное объявление'],
  ['мой антирейтинг', 'дружеский антирейтинг цитат'],
]);
const MAX_NOTES = 48;
const MAX_CHANGES = 80;
const MAX_NOTE_LENGTH = 400;

function parseMemoryCommand(text) {
  const command = text.trim().match(/^(?:сыч|sych)[,\s]+([\s\S]+)$/iu)?.[1].trim();
  if (!command) return null;
  const control = memory.parse(command);
  if (control) return control;
  const note = command.match(/^запомни\s+(интерес|проект|мнение|событие|роль|навык)(?=\s|:|$)\s*:?\s*([\s\S]*)$/iu);
  if (note) return { action: 'save', kind: note[1].toLowerCase(), text: note[2].trim() };
  const update = command.match(/^обнови\s+запись\s+#?([1-9]\d{0,15})\s*:\s*([\s\S]*)$/iu);
  if (update) return { action: 'update', previousId: Number(update[1]), text: update[2].trim() };
  const remove = command.match(/^забудь\s+запись\s*#?([1-9]\d{0,15})[.!?]?$/iu);
  if (remove) return { action: 'remove', messageId: Number(remove[1]) };
  const history = command.match(/^(?:моя память|что ты обо мне помнишь)(?:\s+([1-9]\d{0,2}))?[.!?]?$/iu);
  if (history) return { action: 'history', page: Number(history[1] || 1) };
  const request = command.toLowerCase().replace(/[.!?]+$/u, '').trim();
  if (request === 'это в легенды') return { action: 'nominate', kind: 'легенда' };
  const helpful = command.match(/^полезный ответ\s*:\s*(.{2,80})$/iu);
  if (helpful) return { action: 'nominate', kind: 'помощь', topic: helpful[1].trim() };
  const experts = command.match(/^кто у нас (?:шарит в|разбирается в|знает)\s+(.{2,80}?)\s*[?!.]*$/iu);
  if (experts) return { action: 'experts', topic: experts[1].trim() };
  const legends = command.match(/^(?:мои легенды|легенды(?:\s+(@[a-z0-9_]{5,32}|[1-9]\d{0,15}))?)[.!?]?$/iu);
  if (legends) return { action: 'legends', target: legends[1], byReply: request === 'легенды' };
  const opinions = command.match(/^(?:археология мнений|в ч[её]м я переобулся)(?:\s*:\s*(.{2,80}?))?[.!?]*$/iu);
  if (opinions) return { action: 'opinions', topic: opinions[1] };
  if (['моя репутация', 'история репутации', 'почему ты ко мне так относишься'].includes(request)) return { action: 'reputation' };
  if (['как я изменился', 'моя эволюция'].includes(request)) return { action: 'evolution' };
  if (['как я разговариваю', 'мой словесный почерк'].includes(request)) return { action: 'style' };
  if (['мой rpg персонаж', 'мой rpg-персонаж', 'мой персонаж'].includes(request)) return { action: 'rpg' };
  const genre = DOSSIER_GENRES.get(request === 'составь мое резюме' ? 'составь моё резюме' : request);
  if (genre) return { action: 'genre', genre };
  const passport = command.match(/^(?:мой\s+паспорт|паспорт(?:\s+(@[a-z0-9_]{5,32}|[1-9]\d{0,15}))?)[.!?]?$/iu);
  return passport ? { action: 'passport', target: passport[1], byReply: /^паспорт[.!?]?$/iu.test(command) } : null;
}

function validId(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function validNote(entry) {
  return entry && validId(entry.messageId) && Object.hasOwn(NOTE_TYPES, entry.kind)
    && typeof entry.text === 'string' && entry.text.trim() && entry.text.length <= MAX_NOTE_LENGTH;
}

function participantNotes(profile) {
  return (Array.isArray(profile?.participantNotes) ? profile.participantNotes : []).filter(validNote);
}

function appendMemory(entries, entry, limit) {
  const list = Array.isArray(entries) ? entries : [];
  if (list.some(item => item?.messageId === entry.messageId)) return list;
  return [...list, entry].sort((a, b) => a.messageId - b.messageId).slice(-limit);
}

function memoryEntryForgotten(profile, messageId) {
  return Array.isArray(profile?.forgottenMemoryIds) && profile.forgottenMemoryIds.includes(Number(messageId));
}

function removeMemoryEntry(profile, messageId) {
  const matches = item => Number(item?.messageId) === messageId || Number(item?.sourceMessageId) === messageId;
  let removed = false;
  const state = profile.longTermMemory;
  if (state?.version === 1 && Array.isArray(state.items)) {
    const kept = state.items.filter(item => !memory.hasSource(item, messageId));
    if (kept.length !== state.items.length) {
      state.items = kept;
      removed = true;
    }
  }
  const sources = new Set(Array.isArray(profile.forgottenMemorySources) ? profile.forgottenMemorySources : []);
  for (const key of ['participantNotes', 'relationshipHistory', 'factEvidence']) {
    if (!Array.isArray(profile[key]) || !profile[key].some(matches)) continue;
    for (const entry of profile[key].filter(matches)) {
      if (entry.sourceMessageId) sources.add(`${entry.kind}:${entry.sourceMessageId}`);
    }
    profile[key] = profile[key].filter(item => !matches(item));
    removed = true;
  }
  if (removed) {
    const previous = Array.isArray(profile.forgottenMemoryIds) ? profile.forgottenMemoryIds : [];
    profile.forgottenMemoryIds = [...new Set([...previous, messageId])];
    if (sources.size) profile.forgottenMemorySources = [...sources];
  }
  return removed;
}

function dateLabel(value) {
  const date = new Date(typeof value === 'number' && value > 0 && value < 1e12 ? value * 1000 : value);
  return value && Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : '';
}

function sourceLabel(chat, messageId) {
  const id = Number(messageId);
  if (!validId(id)) return '';
  const host = /^[a-z0-9_]{5,32}$/i.test(chat.username || '') ? chat.username
    : /^-100[1-9]\d*$/.test(String(chat.id)) ? 'c/' + String(chat.id).slice(4) : '';
  return host ? `<a href="https://t.me/${host}/${id}">#${id}</a>` : `#${id}`;
}

function memoryWords(text) {
  return String(text || '').toLowerCase().replace(/ё/g, 'е').match(/[\p{L}\p{N}]+(?:[.+#-][\p{L}\p{N}]+|[+#]+)*/gu) || [];
}

function matchesTopic(text, topic) {
  const words = new Set(memoryWords(text));
  const query = memoryWords(topic);
  return query.length > 0 && query.every(word => words.has(word));
}

function publicEvidence(profile, expectedUserId) {
  const seen = new Set();
  return (Array.isArray(profile.factEvidence) ? profile.factEvidence : []).filter(entry => {
    if (entry?.publicGroup !== true || !validId(Number(entry.messageId)) || typeof entry.quote !== 'string'
        || (expectedUserId != null && entry.userId != null && String(entry.userId) !== String(expectedUserId))
        || !entry.quote.trim() || seen.has(Number(entry.messageId))) return false;
    seen.add(Number(entry.messageId));
    return true;
  }).map(entry => ({ messageId: Number(entry.messageId), date: entry.date, text: entry.quote }));
}

function linkedMemory(entry, chat, escapeHtml) {
  const id = sourceLabel(chat, entry.sourceMessageId || entry.messageId);
  const metadata = [dateLabel(entry.date), id].filter(Boolean).join(' · ');
  const recordId = entry.sourceMessageId && entry.sourceMessageId !== entry.messageId ? ` · запись #${entry.messageId}` : '';
  return `${escapeHtml(entry.text.slice(0, 320))}${metadata ? ` (${metadata}${recordId})` : ''}`;
}

// Cycle through real sources without shuffling the chronological report or changing storage.
function sampleMemory(entries, turn, limit) {
  if (!entries.length) return [];
  const start = turn % entries.length;
  return entries.slice(start).concat(entries.slice(0, start)).slice(0, limit);
}

function formatMemory(snapshot, chat, { page, own, escapeHtml, turn = 0, recent = [] }) {
  const history = Boolean(page);
  const { name, nickname, stats, profile, relationship, relationshipLabel } = snapshot;
  const notes = participantNotes(profile);
  const header = history ? '🦉 Моя память' : '🦉 Паспорт участника';
  const lines = [`<h3>${header} — ${escapeHtml(name)}</h3>`];
  if (!history) {
    const fields = [`Отношение Сыча — ${relationshipLabel} (${relationship}/100)`];
    if (nickname) fields.unshift('Прозвище — ' + escapeHtml(nickname));
    if (dateLabel(stats?.firstSeen)) fields.push('Впервые замечен — ' + dateLabel(stats.firstSeen));
    if (Number.isSafeInteger(stats?.messages)) fields.push('Замечено сообщений — ' + stats.messages);
    if (stats?.voiceBadge) fields.push('🏅 Свой голос на ветке · 100 сообщений');
    if (Number.isSafeInteger(stats?.cook?.feathers)) {
      fields.push(`🪶 ${cookTitle(stats.cook.feathers)} · перьев ${stats.cook.feathers}`);
    }
    lines.push(`<p>${fields.join('<br/>')}</p>`);
  }
  const evidence = own && Array.isArray(profile.factEvidence) ? profile.factEvidence
    .filter(entry => entry?.publicGroup === true && typeof entry.quote === 'string')
    .map(entry => ({ ...entry, label: 'Реплика', text: entry.quote })) : [];
  const changes = history && Array.isArray(profile.relationshipHistory) ? profile.relationshipHistory
    .filter(entry => Number.isInteger(entry?.delta) && Number.isFinite(entry.after))
    .map(entry => ({ ...entry, label: 'Отношение Сыча', text: `${entry.delta > 0 ? '+' : ''}${entry.delta} → ${entry.after}/100` })) : [];
  const automatic = history && own ? memory.active(profile).map(entry => ({
    ...entry, label: memory.categories[entry.kind][0] + ' · авто ' + Math.round(entry.confidence * 100) + '%',
  })) : [];
  if (history && own) lines.push('<p>Автозапоминание ' + (profile.longTermMemory?.enabled ? 'включено' : 'выключено') + '.</p>');
  const entries = [...notes.filter(entry => history || (!entry.superseded && (own || !entry.sourceMessageId))).map(entry => ({
    ...entry, label: NOTE_TYPES[entry.kind] + (entry.superseded ? ' (прежняя запись)' : ''),
  })),
    ...(history ? [...automatic, ...evidence, ...changes] : [])]
    .sort((a, b) => b.messageId - a.messageId);
  const pages = Math.ceil(entries.length / 10);
  const rows = history ? entries.slice((page - 1) * 10, page * 10) : entries.slice(0, 6);
  if (rows.length) {
    lines.push('<ul>' + rows.map(entry => {
      return `<li><b>${entry.label}</b> — ${linkedMemory(entry, chat, escapeHtml)}</li>`;
    }).join('') + '</ul>');
  } else if (history || (!evidence.length && !recent.length)) {
    lines.push(history && pages ? '<p>Такой страницы нет.</p>' : '<p>Здесь пока нет записей.</p>');
  }
  if (history && pages > 1) {
    const navigation = page < pages ? `«Сыч, моя память ${page + 1}»` : '«Сыч, моя память»';
    const position = page <= pages ? `Страница ${page} из ${pages}` : `Всего страниц — ${pages}`;
    lines.push(`<p>${position}. ${navigation}</p>`);
  }
  if (history) return { html: lines.join(''), sources: rows };
  const quotes = own ? sampleMemory(publicEvidence(profile).sort((a, b) => b.messageId - a.messageId), turn, 5) : [];
  if (quotes.length) {
    const quote = quotes[0];
    lines.push(`<p><b>Запомнившаяся реплика</b> — «${escapeHtml(quote.text.slice(0, 220))}» ${sourceLabel(chat, quote.messageId)}</p>`);
  }
  return {
    html: lines.join(''),
    sources: [...quotes, ...sampleMemory(rows, turn, 4), ...(own ? recent : [])],
    details: { own, tone: relationshipLabel },
  };
}

module.exports = {
  MAX_NOTES, MAX_CHANGES, MAX_NOTE_LENGTH, validNote, participantNotes, appendMemory,
  memoryEntryForgotten, removeMemoryEntry, parseMemoryCommand, formatMemory,
  matchesTopic, memoryWords, publicEvidence, linkedMemory, dateLabel, sampleMemory, sourceLabel,
};
