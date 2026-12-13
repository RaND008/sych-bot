const { parseMemoryCommand, formatMemory, MAX_NOTE_LENGTH, participantNotes, publicEvidence, dateLabel,
  memoryEntryForgotten, sampleMemory } = require('./participant-memory');
const { renderParticipantReport, opinionCandidates, opinionPairs, renderOpinions, renderExperts } = require('./participant-reports');

function isExplicitTelegramIdentity(value) {
  const target = String(value || '').trim();
  return /^@[A-Za-z0-9_]{5,32}$/.test(target)
    || /^\d{5,15}$/.test(target);
}

function shouldHandleProfileQuery(value, matchedProfile) {
  return Boolean(matchedProfile) || isExplicitTelegramIdentity(value);
}

function recentPassportSources(history, profile, userId, scope, turn) {
  const saved = new Set(publicEvidence(profile).map(entry => entry.messageId));
  const removed = new Set((profile.forgottenMemorySources || []).map(key => Number(key.split(':')[1])));
  const recent = history.filter(entry => entry.userId === String(userId) && entry.socialScope === scope
    && entry.passportEligible && entry.text?.trim() && !entry.forwarded && !saved.has(entry.messageId) && !removed.has(entry.messageId)
    && !memoryEntryForgotten(profile, entry.messageId));
  return sampleMemory(recent.reverse(), turn, 3).map(entry => ({ label: 'Недавняя реплика', text: entry.text.slice(0, 320) }));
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
  isExplicitTelegramIdentity,
  shouldHandleProfileQuery,
  recentPassportSources, insightMaterial, sampleMemory,
  parseMemoryCommand, formatMemory, MAX_NOTE_LENGTH,
  participantNotes, publicEvidence, renderParticipantReport, opinionCandidates, opinionPairs, renderOpinions, renderExperts,
};
