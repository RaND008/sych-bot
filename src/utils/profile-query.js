const memory = require('../services/long-term-memory');
const { parseMemoryCommand, formatMemory, MAX_NOTE_LENGTH, participantNotes, publicEvidence, dateLabel,
  memoryEntryForgotten, sampleMemory } = require('./participant-memory');
const { renderParticipantReport, opinionCandidates, opinionPairs, renderOpinions, renderExperts } = require('./participant-reports');
const { profileSourceData } = require('./profile-evidence');

function resumeMaterial(profile, userId) {
  const clean = text => !memory.sensitive.test(text);
  const notes = participantNotes(profile).filter(n => !n.superseded && !n.sourceMessageId && clean(n.text))
    .reverse().slice(0, 8).map(({ kind, text }) => ({ kind, text }));
  const automatic = profile.longTermMemory?.enabled ? memory.active(profile).reverse()
    .filter(row => ['project', 'interest', 'event'].includes(row.kind)).map(row => row.text) : [];
  const legacy = profile.longTermMemory?.enabled === false ? [] : publicEvidence(profile, userId).reverse().map(e => e.text);
  const quotes = [...new Set([...automatic, ...legacy].filter(clean))].slice(0, 8);
  return { notes, quotes };
}

function localResume({ notes, quotes }, escapeHtml) {
  const sections = [
    ['Навыки', ['навык']], ['Проекты', ['проект']], ['Интересы', ['интерес']],
    ['Роль в чате', ['роль']], ['Другие записи', ['мнение', 'событие', 'исправление', 'помощь', 'легенда']],
  ];
  const blocks = ['<h3>🦉 Резюме по записям группы</h3>'];
  const line = text => '<li>' + escapeHtml(text.replace(/\s+/gu, ' ').trim()) + '</li>';
  for (const [label, kinds] of sections) {
    const rows = notes.filter(note => kinds.includes(note.kind)).map(note => line(note.text));
    if (rows.length) blocks.push('<p><b>' + label + '</b></p><ul>' + rows.join('') + '</ul>');
  }
  if (quotes.length) {
    blocks.push('<p><b>Своими словами</b></p><ul>' + quotes.slice(0, notes.length ? 2 : 4)
      .map(quote => line('«' + quote + '»')).join('') + '</ul>');
  }
  blocks.push('<p>Чтобы дополнить резюме, напиши «Сыч, запомни навык: …» или «Сыч, запомни проект: …».</p>');
  return blocks.join('');
}

function isExplicitTelegramIdentity(value) {
  const target = String(value || '').trim();
  return /^@[A-Za-z0-9_]{5,32}$/.test(target)
    || /^\d{5,15}$/.test(target);
}

function shouldHandleProfileQuery(value, matchedProfile) {
  return Boolean(matchedProfile) || isExplicitTelegramIdentity(value);
}

function parseNicknameCommand(text) {
  const command = text.trim().match(/^(?:сыч|sych)[,\s]+(.+)$/iu)?.[1]
    .toLowerCase().replace(/ё/g, 'е').replace(/[.!?]+$/u, '').trim().replace(/\s+/gu, ' ');
  if (!command) return null;
  if (command === 'мое прозвище') return { action: 'show' };
  if (command === 'смени мое прозвище') return { action: 'change' };
  if (command === 'убери мое прозвище') return { action: 'remove' };
  const match = command.match(/^(?:дай|придумай) (?:(\S+) прозвище|прозвище(?: (\S+))?)$/u);
  if (!match) return null;
  const target = match[1] || match[2];
  if (!target) return { action: 'assign', byReply: 'optional' };
  if (target === 'мне') return { action: 'assign' };
  if (target === 'ему' || target === 'ей') return { action: 'assign', byReply: 'required' };
  return /^(@[a-z0-9_]{1,32}|[1-9]\d{0,15})$/u.test(target) ? { action: 'assign', target } : null;
}

function forgottenSources(profile) {
  const sources = Array.isArray(profile.forgottenMemorySources) ? profile.forgottenMemorySources : [];
  return new Set(sources.map(key => Number(String(key).split(':')[1])));
}

// Older group profiles predate publicGroup. Use the same author-checked selfReports
// as "кто такой", without making the old excerpts visible in public quote lists.
function dossierQuotes(profile, userId) {
  const { selfReports } = profileSourceData({ ...profile, userId });
  const removed = forgottenSources(profile);
  const seen = new Set();
  const quotes = [];
  for (const entry of selfReports) {
    const messageId = Number(entry.messageId);
    if (entry.userId !== String(userId) || entry.publicGroup !== undefined
        || !Number.isSafeInteger(messageId) || seen.has(messageId) || removed.has(messageId)
        || memoryEntryForgotten(profile, messageId)) continue;
    seen.add(messageId);
    quotes.push({ messageId, text: entry.quote, date: entry.date, label: 'Реплика из досье' });
  }
  return quotes.sort((a, b) => b.messageId - a.messageId);
}

// Use persisted group memory only. An endorsed message can also be a saved quote.
function nicknameContext(profile, chat, userId) {
  const removed = forgottenSources(profile);
  const available = entry => !memoryEntryForgotten(profile, entry.messageId)
    && !removed.has(entry.sourceMessageId || entry.messageId)
    && (!entry.sourceMessageId || !memoryEntryForgotten(profile, entry.sourceMessageId));
  const newest = (a, b) => b.messageId - a.messageId;
  const marked = new Set();
  const notes = [];
  for (const entry of participantNotes(profile).sort(newest)) {
    const source = entry.sourceMessageId || entry.messageId;
    if (entry.superseded || !available(entry) || marked.has(source)) continue;
    marked.add(source);
    notes.push(entry);
    if (notes.length === 8) break;
  }
  const visible = publicEvidence(profile, userId).filter(available);
  const quotes = (visible.length ? visible : dossierQuotes(profile, userId))
    .filter(entry => !marked.has(entry.messageId)).sort(newest).slice(0, 12);
  if (!notes.length && !quotes.length) return null;
  return {
    sourceMessageId: Math.max(notes[0]?.messageId || 0, quotes[0]?.messageId || 0),
    reasonSourceIds: [...new Set([...notes, ...quotes].flatMap(entry =>
      entry.sourceMessageId ? [entry.messageId, entry.sourceMessageId] : [entry.messageId]))],
    material: {
      chat: { topic: String(chat?.topic || '').slice(0, 200), style: String(chat?.style || '').slice(0, 80) },
      notes: notes.map(({ kind, text }) => ({ kind, text: text.slice(0, 320) })),
      quotes: quotes.map(entry => entry.text.slice(0, 320)),
    },
  };
}

function passportInsightSources(history, profile, userId, scope, turn) {
  const saved = new Set(publicEvidence(profile).map(entry => entry.messageId));
  const older = saved.size ? [] : dossierQuotes(profile, userId);
  for (const entry of older) saved.add(entry.messageId);
  const removed = forgottenSources(profile);
  const recent = history.filter(entry => entry.userId === String(userId) && entry.socialScope === scope
    && entry.passportEligible && entry.text?.trim() && !entry.forwarded && !saved.has(entry.messageId) && !removed.has(entry.messageId)
    && !memoryEntryForgotten(profile, entry.messageId));
  return [...sampleMemory(older, turn, 5), ...sampleMemory(recent.reverse(), turn, 3)
    .map(entry => ({ label: 'Недавняя реплика', text: entry.text.slice(0, 320) }))];
}

// Only project the visible report's material. No raw profiles, author IDs or Telegram metadata.
function insightMaterial({ sources, details }) {
  return { details, sources: sources.map(entry => ({
    kind: entry.label || entry.kind || 'Реплика',
    date: dateLabel(entry.date) || undefined,
    text: entry.text?.slice(0, 320),
    delta: entry.delta,
    after: entry.after,
    previous: entry.superseded || undefined,
  })) };
}

module.exports = {
  resumeMaterial, localResume,
  isExplicitTelegramIdentity,
  shouldHandleProfileQuery,
  parseNicknameCommand, nicknameContext,
  passportInsightSources, insightMaterial, sampleMemory,
  parseMemoryCommand, formatMemory, MAX_NOTE_LENGTH,
  participantNotes, publicEvidence, renderParticipantReport, opinionCandidates, opinionPairs, renderOpinions, renderExperts,
};
