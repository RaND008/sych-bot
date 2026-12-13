const { participantNotes, publicEvidence, matchesTopic, memoryWords, linkedMemory, dateLabel, sampleMemory } = require('./participant-memory');

const COMMON_WORDS = new Set(('это как что так там тут еще вот уже или про для при без где кто когда чтобы если '
  + 'почему какой потому будет можно надо очень после перед который просто тоже потом всем себя меня тебя '
  + 'мне этот эта этой этих один они она него были было есть все сам том раз такой только своего '
  + 'делать сделал обычно тогда вообще сейчас скорее через снова даже больше совсем').split(/\s+/));

function frequentWords(entries, phrases = false) {
  const counts = new Map();
  for (const { text } of entries) {
    const words = memoryWords(text);
    const salient = word => word.length >= 3 && !COMMON_WORDS.has(word) && !/^\d+$/.test(word);
    const expressions = phrases
      ? words.slice(0, -1).flatMap((word, i) => salient(word) || salient(words[i + 1]) ? [word + ' ' + words[i + 1]] : [])
      : words.filter(salient);
    for (const expression of new Set(expressions)) {
      counts.set(expression, (counts.get(expression) || 0) + 1);
    }
  }
  return [...counts].filter(([, count]) => count > 1).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ru')).slice(0, 5);
}

function renderParticipantReport(action, passport, chat, escapeHtml, turn = 0) {
  const { profile, name, relationship, stats } = passport;
  const notes = participantNotes(profile).sort((a, b) => b.messageId - a.messageId);
  const evidence = publicEvidence(profile);
  const render = (title, body, sources = [], details) => ({
    html: `<h3>🦉 ${title} — ${escapeHtml(name)}</h3>${body}`, sources, details,
  });
  const list = (items, format) => '<ul>' + items.map(item => `<li>${format(item)}</li>`).join('') + '</ul>';
  const linked = entry => linkedMemory(entry, chat, escapeHtml);
  if (action === 'legends') {
    const records = notes.filter(entry => !entry.superseded && ['легенда', 'событие'].includes(entry.kind));
    return render('Легенды чата', records.length ? list(records.slice(0, 8), linked)
      : '<p>Пока пусто. Ответь на запомнившуюся реплику «Сыч, это в легенды».</p>', sampleMemory(records.slice(0, 8), turn, 3));
  }
  if (action === 'reputation') {
    const changes = (Array.isArray(profile.relationshipHistory) ? profile.relationshipHistory : [])
      .filter(entry => Number.isInteger(entry?.delta) && Number.isFinite(entry.after))
      .sort((a, b) => b.messageId - a.messageId);
    const header = `<p>Сейчас — ${relationship}/100.</p>`;
    const sources = changes.slice(0, 10).map(entry => ({
      kind: 'изменение отношения', date: entry.date, delta: entry.delta, after: entry.after,
      text: evidence.find(quote => quote.messageId === entry.messageId)?.text,
    }));
    return render('История отношения', header + (changes.length ? list(changes.slice(0, 10), entry => linked({
      ...entry, text: `${entry.delta > 0 ? '+' : ''}${entry.delta}, стало ${entry.after}/100`,
    })) : '<p>Сохранённых изменений пока нет.</p>'), sources, { relationship });
  }
  if (action === 'style') {
    if (evidence.length < 3) return render('Словесный почерк', '<p>Пока нужно хотя бы три сохранённые реплики.</p>');
    const mean = Math.round(evidence.reduce((sum, entry) => sum + Array.from(entry.text).length, 0) / evidence.length);
    const questions = evidence.filter(entry => entry.text.includes('?')).length;
    const words = frequentWords(evidence);
    const phrases = frequentWords(evidence, true);
    return render('Словесный почерк', `<p>В подборке из ${evidence.length} фрагментов средняя длина — ${mean} символов. Фрагментов с вопросом — ${questions}.</p>`
      + (words.length ? '<p>Повторяются: ' + words.map(([word, count]) => `${escapeHtml(word)} ×${count}`).join(', ') + '.</p>' : '')
      + (phrases.length ? '<p>Повторяющиеся обороты — ' + phrases.map(([phrase]) => `«${escapeHtml(phrase)}»`).join(', ') + '.</p>' : '')
      + list(evidence.slice(-2).reverse(), linked), sampleMemory(evidence.slice().reverse(), turn, 8));
  }
  if (action === 'evolution') {
    const months = new Map();
    for (const entry of [...evidence, ...notes].sort((a, b) => a.messageId - b.messageId)) {
      const month = dateLabel(entry.date).slice(0, 7);
      if (!month) continue;
      if (!months.has(month)) months.set(month, []);
      if (!months.get(month).some(item => item.messageId === entry.messageId)) months.get(month).push(entry);
    }
    const periods = [...months].filter(([, entries]) => entries.length >= 2).sort(([a], [b]) => a.localeCompare(b));
    if (periods.length < 2) return render('Как менялось общение', '<p>Для сравнения нужно по две датированные записи из двух разных месяцев.</p>');
    const sections = [periods[0], periods.at(-1)].map(([month, entries]) => {
      const words = frequentWords(entries);
      return `<p><b>${month}</b> · записей в памяти — ${entries.length}${words.length ? ' · повторяются ' + words.map(([word]) => escapeHtml(word)).join(', ') : ''}</p>`
        + list(entries.slice(-2), linked);
    });
    const firstWords = new Set(frequentWords(periods[0][1]).map(([word]) => word));
    const newWords = frequentWords(periods.at(-1)[1]).map(([word]) => word).filter(word => !firstWords.has(word));
    const change = newWords.length ? '<p>В поздней подборке чаще встречаются новые для сравнения слова — '
      + newWords.map(escapeHtml).join(', ') + '.</p>' : '';
    return render('Как менялось общение', '<p>Сравнение по сохранившимся репликам и записям за два месяца.</p>'
      + sections.join('') + change, [periods[0], periods.at(-1)].flatMap(([, entries]) =>
        sampleMemory(entries.slice().reverse(), turn, 4)));
  }
  if (action === 'rpg') {
    const active = notes.filter(entry => !entry.superseded);
    const legends = active.filter(entry => ['легенда', 'событие'].includes(entry.kind)).length;
    const xp = Math.max(0, Number.isSafeInteger(stats?.messages) ? stats.messages : 0) + legends * 20;
    const level = Math.min(20, 1 + Math.floor(Math.sqrt(xp / 8)));
    const skill = active.find(entry => entry.kind === 'навык');
    const project = active.find(entry => entry.kind === 'проект');
    const characterClass = skill ? 'Наставник' : project ? 'Изобретатель' : legends ? 'Летописец' : 'Путник';
    const perks = ['Знакомство с таверной'];
    if (level >= 3) perks.push('Реплика вовремя');
    if (level >= 7) perks.push('Своё место у костра');
    if (level >= 12) perks.push('Право рассказать байку');
    return render('RPG-персонаж', `<p><b>${characterClass}</b> · уровень ${level}/20 · опыт ${xp}</p>`
      + `<p>Способности: ${perks.join(', ')}.</p>`
      + (skill || project ? `<p>Специализация — ${linked(skill || project)}</p>` : '')
      + '<p>Опыт складывается из замеченных сообщений и двадцати очков за каждую активную легенду или событие.</p>',
      [...sampleMemory(active, turn, 4), ...sampleMemory(evidence.slice().reverse(), turn, 4)], { characterClass, perks });
  }
  return null;
}

function opinionCandidates(profile, topic) {
  const byId = new Map(publicEvidence(profile).map(entry => [entry.messageId, entry]));
  for (const entry of participantNotes(profile).filter(entry => entry.kind === 'мнение')) byId.set(entry.messageId, entry);
  return [...byId.values()].filter(entry => !topic || matchesTopic(entry.text, topic))
    .sort((a, b) => a.messageId - b.messageId).slice(-24);
}

function opinionPairs(candidates, suggested) {
  const byId = new Map(candidates.map(entry => [entry.messageId, entry]));
  const proposals = candidates.filter(entry => entry.kind === 'мнение' && entry.previousId)
    .map(entry => [entry.previousId, entry.messageId]);
  if (Array.isArray(suggested)) proposals.push(...suggested.slice(0, 3));
  const used = new Set();
  return proposals.filter(pair => {
    if (!Array.isArray(pair) || pair.length !== 2 || !pair.every(id => byId.has(id)) || pair[0] >= pair[1]
      || byId.get(pair[0]).text === byId.get(pair[1]).text || used.has(pair[1])) return false;
    used.add(pair[1]);
    return true;
  }).slice(-4).map(pair => pair.map(id => byId.get(id)));
}

function renderOpinions(candidates, pairs, chat, escapeHtml) {
  const link = entry => linkedMemory(entry, chat, escapeHtml);
  let html = '<h3>🦉 Археология мнений</h3>';
  if (pairs.length) {
    html += pairs.map(([before, after]) => `<p><b>Раньше</b> — ${link(before)}<br/><b>Позже</b> — ${link(after)}</p>`).join('');
  } else {
    html += '<p>В сохранённых источниках пока не нашёл пары позиций для сравнения.</p>';
    const saved = candidates.filter(entry => entry.kind === 'мнение').slice(-3);
    if (saved.length) html += '<ul>' + saved.map(entry => `<li>${link(entry)}</li>`).join('') + '</ul>';
  }
  return { html, sources: pairs.flatMap(([before, after], i) => [
    { ...before, label: `Пара ${i + 1}, раньше` }, { ...after, label: `Пара ${i + 1}, позже` },
  ]) };
}

function findExperts(profiles, users, topic, isEligible) {
  const results = [];
  for (const [userId, profile] of Object.entries(profiles)) {
    if (!/^[1-9]\d*$/.test(userId) || !isEligible(userId)) continue;
    const relevant = participantNotes(profile).filter(entry => !entry.superseded
      && (entry.kind === 'навык' ? matchesTopic(entry.text, topic)
        : entry.kind === 'помощь' && matchesTopic(entry.topic, topic)));
    const answers = relevant.filter(entry => entry.kind === 'помощь')
      .sort((a, b) => b.messageId - a.messageId);
    const skill = relevant.filter(entry => entry.kind === 'навык').at(-1);
    if (answers.length || skill) results.push({ userId, name: users[userId] || 'Участник',
      count: new Set(answers.map(entry => entry.sourceMessageId)).size, entry: answers[0] || skill,
      forgotten: profile.forgottenMemoryIds });
  }
  return results.sort((a, b) => b.count - a.count || b.entry.messageId - a.entry.messageId).slice(0, 5);
}

function renderExperts(results, topic, chat, escapeHtml) {
  const heading = `<h3>🦉 Кто разбирается в теме «${escapeHtml(topic)}»</h3>`;
  if (!results.length) return { html: heading + '<p>Пока нет сохранённых навыков или отмеченных ответов по этой теме.</p>', sources: [] };
  const html = heading + '<ul>' + results.map(({ name, count, entry }) =>
    `<li><b>${escapeHtml(name)}</b> · ${count ? 'отмеченных ответов — ' + count : 'указал навык сам'}<br/>`
    + linkedMemory(entry, chat, escapeHtml) + '</li>').join('') + '</ul>';
  return { html, details: { topic }, sources: results.map(({ entry }, index) => ({
    ...entry, label: `Участник ${index + 1}, ${entry.kind}`,
  })) };
}

module.exports = { renderParticipantReport, opinionCandidates, opinionPairs, renderOpinions, findExperts, renderExperts };
