const { parseMemoryCommand, formatMemory, MAX_NOTE_LENGTH, participantNotes, publicEvidence } = require('./participant-memory');
const { renderParticipantReport, opinionCandidates, opinionPairs, renderOpinions, renderExperts } = require('./participant-reports');

function isExplicitTelegramIdentity(value) {
  const target = String(value || '').trim();
  return /^@[A-Za-z0-9_]{5,32}$/.test(target)
    || /^\d{5,15}$/.test(target);
}

function shouldHandleProfileQuery(value, matchedProfile) {
  return Boolean(matchedProfile) || isExplicitTelegramIdentity(value);
}

module.exports = {
  isExplicitTelegramIdentity,
  shouldHandleProfileQuery,
  parseMemoryCommand, formatMemory, MAX_NOTE_LENGTH,
  participantNotes, publicEvidence, renderParticipantReport, opinionCandidates, opinionPairs, renderOpinions, renderExperts,
};
