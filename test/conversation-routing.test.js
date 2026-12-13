const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

let chatProfileMethods;
function useRealChatProfiles(h) {
  if (!chatProfileMethods) {
    const os = require('node:os');
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sych-init-regression-'));
    const original = process.env.SYCH_DATA_DIR;
    try {
      process.env.SYCH_DATA_DIR = directory;
      chatProfileMethods = require('../src/services/storage').StorageService.prototype;
    } finally {
      if (original === undefined) delete process.env.SYCH_DATA_DIR;
      else process.env.SYCH_DATA_DIR = original;
      assert.ok(path.resolve(directory).startsWith(path.resolve(os.tmpdir()) + path.sep));
      fs.rmSync(directory, { recursive: true, force: true });
    }
  }
  h.storage.chatProfiles = {};
  h.storage.chatProfilesBlockedUntil = new Map();
  h.storage.saveChatProfiles = () => {};
  h.storage.getChatProfile = chatProfileMethods.getChatProfile;
  h.storage.updateChatProfile = chatProfileMethods.updateChatProfile;
}

function harness({ manualProfileTimer = true } = {}) {
  const profileTimers = [];
  const timerSet = (fn, ms, ...args) => {
    if (manualProfileTimer && ms === 10000) {
      const timer = { fn, cancelled: false, unref() {} }; profileTimers.push(timer); return timer;
    }
    return setTimeout(fn, ms, ...args);
  };
  const timerClear = timer => profileTimers.includes(timer) ? timer.cancelled = true : clearTimeout(timer);
  const state = { sent: [], reminders: [], answers: [], summaries: [], tldrSummaries: [], parses: [], immediate: [], profileDescriptions: [], download: Buffer.from('audio'), transcript: 'Обычное сообщение.', muted: false, plan: { kind: 'answer' } };
  const storage = { isBanned: () => Boolean(state.banned), hasChat: () => true, updateChatName() {}, trackUser() {},
    isTopicMuted: () => state.muted, getProfile: () => ({}), getChatProfile: () => ({ topic: 'test' }),
    getUserInstruction: () => '', addReminder: (...args) => state.reminders.push(args),
    getProfilesForUsers: () => ({}), bulkUpdateProfiles: (...args) => (state.profileWrites ||= []).push(args),
    updateChatProfile: (...args) => (state.chatProfileWrites ||= []).push(args) };
  storage.forgetUser = async () => {
    if (state.forgetResponder) await state.forgetResponder();
    return { profilesRemoved: 1, chatReferencesRemoved: 0, remindersRemoved: 0,
      instructionsRemoved: 0, chatProfilesReset: 0, backupsScrubbed: 0 };
  };
  storage.findProfileByQuery = () => state.targetProfile || null;
  const ai = {
    generateUniverse: async input => {
      (state.universes ||= []).push(input);
      return state.universeResponder ? state.universeResponder(input)
        : input.move ? 'Шлюз открывается. Внутри кто-то варит борщ.' : 'Трактир на Марсе остался без кислорода.';
    },
    generateStartup: async input => {
      (state.startups ||= []).push(input);
      return state.startupResponder ? state.startupResponder(input)
        : input.pitch ? 'Первым покупателям покажем демонстрацию.' : 'Скрепка, валенок и чайник образуют подписку на сухие ноги.';
    },
    generateNickname: async (material, previous) => {
      (state.nicknameInputs ||= []).push({ material, previous });
      return previous ? { name: 'Сервант', reason: 'Сервер в шкафу напомнил мне сервант.' }
        : { name: 'Аптаймыч', reason: 'Я уже спать хочу, а сервер всё бодрствует.' };
    },
    generateScene: async (scene, photo) => {
      (state.scenes ||= []).push({ scene, photo });
      return state.sceneResponder ? state.sceneResponder() : 'Сова приподняла бровь: «А пропуск где?»';
    },
    summarizeLongMessage: async text => { state.tldrSummaries.push(text); return state.tldrResponder
      ? state.tldrResponder(text) : 'Автор объясняет устройство нового инструмента. Оригинал полезен тем, кто планирует его подключать.'; },
    transcribeAudio: async () => state.transcriptionResponder ? state.transcriptionResponder() : ({ text: state.transcript }),
    summarizeVoiceTranscript: async text => { state.summaries.push(text); return 'Краткий текст'; },
    getResponse: async (history, input, media, mimeType, instruction, profile, spontaneous, chatProfile, externalContext, policy) => {
      state.answers.push({ input, history: [...history], media, mimeType, externalContext });
      return state.answerResponder ? state.answerResponder(policy) : '4';
    },
    analyzeUserImmediate: async (input, profile, context) => { state.immediate.push(input); (state.relationshipContexts ||= []).push(context); return null; },
    analyzeBatch: async messages => { (state.batches ||= []).push(messages); return {}; }, analyzeChatProfile: async () => ({}),
    describeImage: async () => null,
    generateProfileDescription: async (profile, targetName) => {
      state.profileDescriptions.push({ profile, targetName });
      return state.profileResponder ? state.profileResponder(profile) : 'Проверенное досье';
    },
    parseReminder: async (...args) => { state.parses.push(args); return state.plan; },
  };
  const nicknames = new Map();
  storage.getNickname = (chat, user) => nicknames.get(`${chat}:${user}`);
  storage.setNickname = (chat, user, nickname) => nicknames.set(`${chat}:${user}`, nickname);
  let messageId = 100;
  const sendRich = async (bot, chatId, content, opts) => {
    const sent = { messageId: ++messageId, chatId, content, opts };
    if (state.sendResponder) {
      const result = await state.sendResponder(content, chatId, opts);
      if (result !== undefined) { state.sent.push(sent); return result; }
    }
    state.sent.push(sent); return sent;
  };
  const dependencies = {
    './ephemeral': require('../src/core/ephemeral'),
    '../services/publication': require('../src/services/publication'),
    '../services/storage': storage, '../services/ai': ai,
    '../config': { adminId: 999, botId: 888, contextSize: 30, triggerRegex: /(?<![а-яёa-z])(сыч|sych)(?![а-яёa-z])/i },
    axios: { get: async () => ({ data: state.download }) }, child_process: {},
    '../utils/rich': { sendRich, escapeHtml: x => String(x), htmlToPlain: x => x.replace(/<[^>]+>/g, ''), normalizeMd: x => x,
      quoteFallback: () => null, formatVoiceMessage: x => ({ html: `VOICE CARD: ${x.text}` }) },
    '../utils/privacy': require('../src/utils/privacy'), '../utils/profile-query': require('../src/utils/profile-query'),
    '../utils/help': require('../src/utils/help'), '../utils/commands': require('../src/utils/commands'), '../services/documents': require('../src/services/documents'), '../utils/reminders': require('../src/utils/reminders'),
    '../utils/feeding': require('../src/utils/feeding'),
    '../utils/conversation-followups': require('../src/utils/conversation-followups'),
    '../utils/auto-tldr': require('../src/utils/auto-tldr'),
  };
  const box = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/core/logic.js'), 'utf8'), {
    module: box, require: n => { assert.ok(Object.hasOwn(dependencies, n), n); return dependencies[n]; },
    Buffer, console: { log() {}, error() {}, warn() {} }, setTimeout: timerSet, clearTimeout: timerClear, setInterval, clearInterval,
    Math: { random: () => 1 },
  });
  const bot = { getFileLink: async () => 'mock://voice', sendChatAction: async () => {},
    getMe: async () => ({ username: 'Siitch_bot' }),
    sendMessage: async (...args) => {
      (state.legacySends ||= []).push(args);
      return state.legacyResponder ? state.legacyResponder(...args) : { message_id: ++messageId };
    } };
  return { state, ai, storage, bot, async flushProfiles() {
    for (const timer of profileTimers.splice(0)) if (!timer.cancelled) timer.fn();
    await new Promise(setImmediate);
  }, async message(overrides) {
    const msg = { message_id: ++messageId, from: { id: 999, first_name: 'Тест' },
      chat: { id: -100, type: 'supergroup' }, is_topic_message: true, message_thread_id: 184, ...overrides };
    await box.exports.processMessage(bot, msg); return msg;
  } };
}

test('passport and memory commands route group records without calling the ordinary writer', async () => {
  const { storage, state, message } = harness();
  const notes = [];
  storage.rememberParticipantNote = (chat, user, note) => { notes.push(note); return true; };
  storage.getParticipantPassport = () => ({
    name: '@tester', nickname: 'Хранитель', stats: { firstSeen: 1790000000000, messages: 14 },
    relationship: 67, relationshipLabel: 'симпатия',
    profile: { participantNotes: notes, factEvidence: [
      { publicGroup: true, quote: 'Автоматическая цитата', messageId: '51' },
      { quote: 'Непроверенный тип чата', messageId: '50' },
    ] },
  });
  const chat = { id: -10012345, type: 'supergroup' };
  const note = await message({ chat, text: 'Сыч, запомни проект: Собираю сервер', date: 1790000000 });
  await message({ chat, text: 'Сыч, мой паспорт' });
  assert.match(state.sent.at(-1).content.html, /Хранитель.*67\/100|67\/100.*Хранитель/);
  assert.match(state.sent.at(-1).content.html, new RegExp(`https://t.me/c/12345/${note.message_id}`));
  assert.match(state.sent.at(-1).content.html, /Автоматическая цитата/);
  storage.findProfileByQuery = () => ({ userId: '999', username: '@tester' });
  await message({ chat, from: { id: 45 }, text: 'Сыч, паспорт @tester' });
  assert.match(state.sent.at(-1).content.html, /Собираю сервер/);
  assert.doesNotMatch(state.sent.at(-1).content.html, /Автоматическая цитата|Непроверенный тип чата/);
  await message({ chat, text: 'Сыч, моя память' });
  assert.match(state.sent.at(-1).content.html, /Автоматическая цитата/);
  assert.doesNotMatch(state.sent.at(-1).content.html, /Непроверенный тип чата/);
  assert.equal(state.answers.length, 0);
});

test('passport rotates real sources and combines only own matching public history with visible notes', async () => {
  const { storage, ai, state, message } = harness();
  const calls = [];
  const profile = {
    facts: 'Скрытый старый профиль', attitude: 'Скрытое впечатление',
    participantNotes: [
      { kind: 'проект', text: 'Проект с совами', messageId: 7 },
      { kind: 'легенда', text: 'Чужая отметка', messageId: 8, sourceMessageId: 2 },
      { kind: 'проект', text: 'Скрытая старая версия', messageId: 6, superseded: true },
    ],
    factEvidence: [
      { messageId: 10, publicGroup: true, quote: 'Пробую сыр', userId: '999' },
      { messageId: 12, publicGroup: true, quote: 'Тестирую творог', userId: '999' },
      { messageId: 13, publicGroup: 'false', quote: 'Скрытая реплика' },
    ],
  };
  storage.getParticipantPassport = () => ({ name: '@tester', stats: { messages: 88 }, relationship: 62, profile });
  storage.findProfileByQuery = () => ({ userId: '999', username: '@tester' });
  ai.generateMemoryInsight = async (action, data, turn) => {
    calls.push({ action, data, turn });
    return 'Наблюдение ' + turn;
  };
  await message({ text: 'Обсуждаю сыры' });
  await message({ text: 'Скрыто в другой теме', message_thread_id: 185 });
  await message({ text: 'Скрыто в пересылке', forward_origin: {} });
  await message({ text: 'Скрыто в другой группе', chat: { id: -200, type: 'group' } });
  await message({ text: 'Скрыто от другого автора', from: { id: 45 } });
  const deleted = await message({ text: 'Скрыто после удаления' });
  profile.forgottenMemoryIds = [deleted.message_id];
  for (const [turn, quote] of ['Тестирую творог', 'Пробую сыр'].entries()) {
    await message({ text: 'Сыч, мой паспорт' });
    const html = state.sent.at(-1).content.html;
    assert.match(html, /62\/100.*Замечено сообщений — 88/);
    assert.ok(html.includes('Наблюдение ' + turn) && html.includes('«' + quote + '»'));
    assert.equal(calls[turn].action, 'passport');
    assert.equal(calls[turn].data.sources[0].text, quote);
    assert.match(JSON.stringify(calls[turn]), /Обсуждаю сыры/);
    assert.doesNotMatch(JSON.stringify(calls[turn]), /Скрыт|messageId|userId|@tester/);
  }
  await message({ from: { id: 45 }, text: 'Сыч, паспорт @tester' });
  assert.equal(calls[2].data.details.own, false);
  assert.deepEqual(calls[2].data.sources.map(entry => entry.text), ['Проект с совами']);
  await message({ text: 'Сыч, моя память' });
  assert.equal(calls[3].action, 'history');
  assert.doesNotMatch(JSON.stringify(calls[3]), /Обсуждаю сыры|Скрытая реплика/);
  await message({ text: 'Сыч, моя память 8' });
  assert.equal(calls.length, 4);
});

test('passport stays local on empty memory or AI failure and cancels stale drafts', async () => {
  const { storage, ai, state, message } = harness();
  const profile = {};
  storage.getParticipantPassport = () => ({ name: 'Тест', relationship: 52, profile });
  let calls = 0;
  ai.generateMemoryInsight = async () => { calls++; throw Error('offline'); };
  const request = () => message({ text: 'Сыч, мой паспорт' });
  await request();
  assert.equal(calls, 0);
  profile.participantNotes = [{ kind: 'интерес', messageId: 33, text: 'Гравюры' }];
  await request();
  assert.equal(calls, 1);
  assert.match(state.sent.at(-1).content.html, /52\/100.*Гравюры/);
  assert.doesNotMatch(state.sent.at(-1).content.html, /Заметка Сыча/);
  const gate = deferred();
  ai.generateMemoryInsight = () => gate.promise;
  const pending = request();
  await new Promise(setImmediate);
  profile.forgottenMemoryIds = [33];
  gate.resolve('Нельзя доставлять');
  await pending;
  assert.equal(state.sent.length, 2);
});

test('memory reports handle legends, opinion changes, reputation, evolution, genres, style, experts and RPG', async () => {
  const { storage, state, message, ai } = harness();
  const profile = {
    participantNotes: [
      { kind: 'мнение', messageId: 20, text: 'Docker лишний', date: '2026-09-10', superseded: true },
      { kind: 'мнение', messageId: 21, previousId: 20, text: 'Docker помогает', date: '2026-11-17' },
      { kind: 'навык', messageId: 23, text: 'Docker Compose', date: '2026-11-17' },
    ],
    relationshipHistory: [{ messageId: 30, delta: 3, after: 67, date: '2026-11-17' }],
    factEvidence: [
      { messageId: '4', quote: 'Пробую запускать сервис', publicGroup: true, date: '2026-09-07' },
      { messageId: '24', quote: 'Docker запускает сервис', publicGroup: true, date: '2026-11-17' },
      { messageId: '25', quote: 'Сервис уже работает?', publicGroup: true, date: '2026-11-18' },
      { messageId: '26', quote: 'Личные данные другого чата', date: '2026-11-18' },
    ],
  };
  storage.getParticipantPassport = () => ({ name: '@tester', nickname: 'Совёнок', stats: { messages: 200 }, profile, relationship: 67 });
  storage.getProfile = () => profile;
  const insights = new Map();
  ai.generateMemoryInsight = async (action, data) => {
    insights.set(action, data);
    return 'Заметил кое-что.';
  };
  const { findExperts } = require('../src/utils/participant-reports');
  storage.findChatExperts = (chat, topic, eligible) => findExperts({ 999: profile }, { 999: '@tester' }, topic, eligible);
  storage.rememberParticipantNote = (chat, userId, entry) => {
    assert.equal(String(userId), '999');
    profile.participantNotes.push(entry);
    return true;
  };
  ai.generateDossierGenre = async (genre, material) => {
    assert.equal(genre, 'дружеская прожарка');
    assert.ok(material.quotes.every(quote => !quote.includes('Личные данные')));
    return 'Его контейнеры сами просят отпуск.';
  };
  const original = await message({ text: 'В Compose укажи зависимость от базы.', date: 1790000000 });
  await message({ from: { id: 45 }, text: 'Сыч, полезный ответ: Docker', reply_to_message: original });
  await message({ from: { id: 45 }, text: 'Сыч, это в легенды', reply_to_message: original });
  assert.equal(profile.participantNotes.at(-1).sourceMessageId, original.message_id);
  for (const [command, expected] of [
    ['мои легенды', /Compose укажи зависимость/],
    ['в чём я переобулся?', /Docker лишний.*Docker помогает/],
    ['моя репутация', /\+3, стало 67\/100/],
    ['как я изменился?', /2026-09.*2026-11/],
    ['прожарь меня', /контейнеры сами просят отпуск/],
    ['как я разговариваю?', /из 3 фрагментов/],
    ['кто у нас шарит в Docker?', /отмеченных ответов — 1/],
    ['мой RPG-персонаж', /Наставник.*уровень 6\/20/],
  ]) {
    await message({ text: `Сыч, ${command}` });
    assert.match(state.sent.at(-1).content.html, expected, command);
    if (command !== 'прожарь меня') assert.match(state.sent.at(-1).content.html, /Заметил кое-что/);
  }
  assert.equal(insights.size, 7);
  assert.doesNotMatch(JSON.stringify([...insights]), /Личные данные другого чата/);
  assert.equal(insights.get('reputation').sources[0].delta, 3);
  assert.equal(insights.get('rpg').details.characterClass, 'Наставник');
  assert.equal(insights.get('experts').sources.length, 1);
  assert.equal(insights.get('opinions').sources.length, 2);
  assert.ok(insights.get('style').sources.every(item => item.kind === 'Реплика'));
  assert.equal(state.answers.length, 0);
});

test('social discussion uses connected replies in the same topic and challenges a single claim', async () => {
  const { state, message } = harness();
  const a = await message({ text: 'Надо вынести сервис в отдельный контейнер.', from: { id: 41, first_name: 'Первый' } });
  const b = await message({ text: 'Мы потратим больше времени на поддержку.', from: { id: 42, first_name: 'Второй' }, reply_to_message: a });
  await message({ text: 'Несвязанная реплика.' });
  await message({ text: 'Ответ из соседней темы.', message_thread_id: 185, reply_to_message: a });
  await message({ text: 'Сыч, рассуди нас', reply_to_message: b });
  assert.equal(state.answers.length, 1);
  assert.match(state.answers[0].input.text, /позиции обеих сторон/);
  assert.deepEqual(JSON.parse(state.answers[0].input.replyText).map(item => item.реплика), [a.text, b.text]);
  await message({ text: 'Сыч, оспорь', reply_to_message: b });
  assert.match(state.answers[1].input.text, /контраргумент/);
  assert.deepEqual(JSON.parse(state.answers[1].input.replyText).map(item => item.реплика), [b.text]);
});

test('nickname for a username reads the same pre-passport profile as «кто такой»', async () => {
  const { state, message, storage } = harness();
  const profile = {
    userId: '45', username: '@Runner', facts: 'Старая биография', forgottenMemoryIds: [9],
    factEvidence: [
      { userId: '45', messageId: '7', quote: 'Бегаю по лесу с компасом.' },
      { userId: '45', messageId: '8', quote: 'Рисую карты маршрутов.' },
      { userId: '45', messageId: '9', quote: 'Удалённая запись' },
      { userId: '99', messageId: '10', quote: 'Чужая запись' },
      { userId: '45', messageId: '11', publicGroup: false, quote: 'Непубличная запись' },
      { messageId: '12', quote: 'Нет автора' },
    ],
  };
  storage.findProfileByQuery = (chat, query) => chat === -100 && query === '@runner' ? profile : null;
  await message({ text: 'Сыч, кто такой @Runner?' });
  assert.equal(state.profileDescriptions[0].profile.userId, '45');
  await message({ text: 'Сыч, дай прозвище @Runner' });
  assert.deepEqual(state.nicknameInputs[0].material.quotes, ['Рисую карты маршрутов.', 'Бегаю по лесу с компасом.']);
  assert.doesNotMatch(JSON.stringify(state.nicknameInputs), /биография|запись|Нет автора/);
  assert.equal(storage.getNickname(-100, 45).sourceMessageId, 8);
  assert.match(state.sent.at(-1).content.html, /Аптаймыч/);
});

test('old dossier quotes work for self and reply nicknames and only the owner’s passport insight', async () => {
  const { state, message, storage, ai } = harness();
  const profile = { factEvidence: [{ userId: '45', messageId: '17', quote: 'Люблю собирать радиоприёмники.' }] };
  const from = { id: 45, first_name: 'Другой' };
  storage.getProfile = (chat, id) => chat === -100 && String(id) === '45' ? profile : {};
  storage.getParticipantPassport = () => ({ name: 'Другой', relationship: 50, profile });
  storage.findProfileByQuery = () => ({ username: '@radio', userId: '45' });
  const insights = [];
  ai.generateMemoryInsight = async (action, data) => {
    insights.push(data);
    return 'Заметка о хобби';
  };
  await message({ text: 'Сыч, дай прозвище', reply_to_message: { from, text: 'Пельмени' } });
  await message({ from, text: 'Сыч, смени моё прозвище' });
  assert.equal(state.nicknameInputs.length, 2);
  for (const { material } of state.nicknameInputs) assert.deepEqual(material.quotes, [profile.factEvidence[0].quote]);
  await message({ from, text: 'Сыч, мой паспорт' });
  assert.equal(insights[0].sources[0].text, profile.factEvidence[0].quote);
  assert.match(state.sent.at(-1).content.html, /Заметка о хобби/);
  assert.doesNotMatch(state.sent.at(-1).content.html, /радиоприёмники/);
  await message({ text: 'Сыч, паспорт @radio' });
  assert.equal(insights.length, 1);
  assert.doesNotMatch(state.sent.at(-1).content.html, /радиоприёмники|Заметка о хобби/);
});

test('nicknames use persisted notes and public quotations even without recent messages', async () => {
  const { state, message, storage } = harness();
  const profile = { facts: 'Скрытый факт', attitude: 'Скрытая оценка', forgottenMemoryIds: [17],
    participantNotes: [
      { messageId: 13, kind: 'проект', text: 'Скрытая версия', superseded: true },
      { messageId: 14, kind: 'проект', text: 'Собираю домашний сервер' },
      { messageId: 15, sourceMessageId: 9, kind: 'легенда', text: 'Сервер из скрепок' },
    ],
    factEvidence: [
      { userId: '999', publicGroup: true, messageId: '9', quote: 'Сервер из скрепок' },
      { userId: '999', publicGroup: true, messageId: '12', quote: 'Поднял сервер ночью' },
      { userId: '999', publicGroup: true, messageId: '16', quote: 'Коллекционирую скрепки' },
      { userId: '999', publicGroup: true, messageId: '17', quote: 'Скрытая удалённая цитата' },
      { userId: '999', messageId: '18', quote: 'Скрытая личная цитата' },
      { userId: '45', publicGroup: true, messageId: '19', quote: 'Скрытая чужая цитата' },
    ] };
  storage.getProfile = (chat, id) => chat === -100 && String(id) === '999' ? profile : {};
  storage.getChatProfile = () => ({ topic: 'IT и юмор', style: 'informal', facts: 'Скрытая сводка' });
  await message({ text: 'Сыч, придумай мне прозвище' });
  const { material } = state.nicknameInputs[0];
  assert.deepEqual(material.chat, { topic: 'IT и юмор', style: 'informal' });
  assert.deepEqual(material.quotes, ['Коллекционирую скрепки', 'Поднял сервер ночью']);
  assert.deepEqual(material.notes.map(n => n.kind), ['легенда', 'проект']);
  assert.doesNotMatch(JSON.stringify(material), /Скрыт|messageId|userId/);
  const saved = storage.getNickname(-100, 999);
  assert.equal(saved.name, 'Аптаймыч');
  assert.equal(saved.sourceMessageId, 16);
  saved.updatedAt = 1;
  await message({ text: 'Я выращиваю орхидеи дома.' });
  await message({ text: 'Сыч, моё прозвище' });
  assert.equal(state.nicknameInputs.length, 1);
  profile.participantNotes.push({ messageId: 20, kind: 'навык', text: 'Настройка серверов' });
  await message({ text: 'Сыч, моё прозвище' });
  assert.equal(state.nicknameInputs[1].previous, 'Аптаймыч');
  assert.equal(state.nicknameInputs[1].material.notes[0].text, 'Настройка серверов');
  assert.equal(storage.getNickname(-100, 999).name, 'Сервант');
  await message({ text: 'Сыч, убери моё прозвище' });
  assert.equal(storage.getNickname(-100, 999), null);
});

test('nickname target can be selected by username, ID or reply without using the reply body', async () => {
  const { state, message, storage } = harness();
  const from = { id: 45, first_name: 'Другой' };
  const profile = { participantNotes: [{ messageId: 25, kind: 'интерес', text: 'Спортивное ориентирование' }] };
  storage.getProfile = (chat, id) => chat === -100 && String(id) === '45' ? profile : {};
  storage.findProfileByQuery = (chat, query) => ['@runner', '45'].includes(query)
    ? { userId: '45', username: '@Runner' } : null;
  await message({ text: 'Сыч, дай прозвище @Runner' });
  assert.equal(storage.getNickname(-100, 45).name, 'Аптаймыч');
  assert.match(state.sent.at(-1).content.html, /@Runner.*Аптаймыч.*Почему так\?.*сервер всё бодрствует/);
  const other = await message({ text: 'Я выращиваю орхидеи дома.', from });
  await message({ text: 'Сыч, дай прозвище', reply_to_message: other });
  assert.match(state.sent.at(-1).content.html, /Другой.*Сервант.*Почему так\?.*Сервер в шкафу/);
  const saved = storage.getNickname(-100, 45);
  assert.equal(saved.reason, 'Сервер в шкафу напомнил мне сервант.');
  await message({ text: 'Сыч, придумай ему прозвище', reply_to_message: { from, sticker: {} } });
  await message({ text: 'Сыч, придумай прозвище 45' });
  assert.equal(state.nicknameInputs.length, 4);
  for (const { material } of state.nicknameInputs) {
    assert.deepEqual(material.notes, [{ kind: 'интерес', text: 'Спортивное ориентирование' }]);
    assert.doesNotMatch(JSON.stringify(material), /орхидеи|Runner|Другой/);
  }
  assert.equal(storage.getNickname(-100, 999), undefined);
  await message({ text: 'Сыч, убери моё прозвище', from });
  assert.equal(storage.getNickname(-100, 45), null);
});

test('a saved explanation deleted while a lookup is being delivered cancels that delivery', async () => {
  const { state, message, storage } = harness();
  const saved = { name: 'Чаеплой', reason: 'Пока сервер обновлялся, заварился чай.', updatedAt: Date.now() };
  storage.setNickname(-100, 999, saved);
  const checks = [];
  state.sendResponder = (content, chat, opts) => {
    checks.push(opts.shouldSend());
    delete saved.reason;
    checks.push(opts.shouldSend());
  };
  await message({ text: 'Сыч, моё прозвище' });
  assert.deepEqual(checks, [true, false]);
});

test('nickname never falls back to reply text, recent messages or group topic alone', async () => {
  const { state, message, storage } = harness();
  const other = await message({ text: 'Завёл сервер скрепкой.', from: { id: 45, first_name: 'Другой' } });
  await message({ text: 'Сыч, дай прозвище', reply_to_message: other });
  assert.match(state.sent.at(-1).content.html, /мало сохранённых/);
  await message({ text: 'Сыч, дай прозвище', from: other.from });
  assert.match(state.sent.at(-1).content.html, /запомни интерес/);
  storage.getProfile = () => ({ participantNotes: [{ messageId: 2, kind: 'интерес', text: 'Чай' }] });
  await message({ text: 'Сыч, дай прозвище @unknown' });
  for (const fields of [{ forward_origin: {} }, { message_thread_id: 185 }, { chat: { id: -200 } }, { sender_chat: {} }]) {
    await message({ text: 'Сыч, дай прозвище', reply_to_message: { ...other, ...fields } });
  }
  await message({ text: 'Сыч, дай прозвище', forward_origin: {} });
  assert.equal(state.nicknameInputs, undefined);
  assert.equal(storage.getNickname(-100, 45), undefined);
});

test('an explicit request replaces a legacy multi-word name while lookup and subsequent requests preserve it', async () => {
  const { state, storage, message } = harness();
  storage.setNickname(-100, 999, { name: 'Хранитель аптайма', updatedAt: Date.now() });
  storage.getProfile = () => ({ participantNotes: [{ messageId: 12, kind: 'проект', text: 'Сервер' }] });
  await message({ text: 'Сыч, моё прозвище' });
  assert.match(state.sent.at(-1).content.html, /Хранитель аптайма/);
  assert.doesNotMatch(state.sent.at(-1).content.html, /Почему так/);
  assert.equal(state.nicknameInputs, undefined);
  await message({ text: 'Сыч, придумай мне прозвище' });
  assert.equal(storage.getNickname(-100, 999).name, 'Сервант');
  assert.match(state.sent.at(-1).content.html, /<b>Сервант<\/b>.*Почему так\?.*<br\/>Сервер в шкафу/);
  await message({ text: 'Сыч, моё прозвище' });
  assert.match(state.sent.at(-1).content.html, /Сервант.*Почему так\?.*Сервер в шкафу/);
  await message({ text: 'Сыч, придумай мне прозвище' });
  assert.equal(state.nicknameInputs.length, 1);
});

test('nickname failures give specific feedback and a failed refresh keeps the saved explanation', async () => {
  const { state, storage, ai, message } = harness();
  storage.getProfile = () => ({ participantNotes: [{ messageId: 12, kind: 'проект', text: 'Сервер' }] });
  const saved = { name: 'Ребутыч', reason: 'Лечит сервер перезагрузкой.', updatedAt: 1 };
  storage.setNickname(-100, 999, saved);
  for (const [error, pattern] of [
    ['INVALID_FORMAT', /с объяснением/], ['TIMEOUT', /не успел/], ['DUPLICATE', /прежнее прозвище/],
    ['NO_HOOK', /зацепку/], ['API_ERROR', /ответ от ИИ/],
  ]) {
    ai.generateNickname = async () => ({ error });
    await message({ text: 'Сыч, смени моё прозвище' });
    assert.match(state.sent.at(-1).content.html, pattern);
    assert.equal(storage.getNickname(-100, 999), saved);
  }
  await message({ text: 'Сыч, моё прозвище' });
  assert.match(state.sent.at(-1).content.html, /Ребутыч.*Почему так.*Лечит сервер/);
});

test('a late nickname cannot overwrite removal, deletion, mute or a previous name after AI failure', async () => {
  for (const change of ['remove', 'delete', 'mute', 'failure', 'forget']) {
    const { state, storage, ai, message } = harness();
    const profile = { participantNotes: [{ messageId: 42, kind: 'проект', text: 'Планетарий' }] };
    storage.getProfile = () => profile;
    storage.setNickname(-100, 999, { name: 'Старое', updatedAt: Date.now() });
    const gate = deferred();
    ai.generateNickname = () => gate.promise;
    const pending = message({ text: 'Сыч, смени моё прозвище' });
    await new Promise(setImmediate);
    if (change === 'remove') await message({ text: 'Сыч, убери моё прозвище' });
    if (change === 'delete') profile.forgottenMemoryIds = [42];
    if (change === 'mute') state.muted = true;
    if (change === 'forget') await message({ text: '/forget_me@Siitch_bot' });
    gate.resolve(change === 'failure' ? '' : { name: 'Новое', reason: 'Запоздалая заметка.' });
    await pending;
    assert.equal(storage.getNickname(-100, 999)?.name, change === 'remove' ? undefined : 'Старое');
    assert.ok(!state.sent.some(sent => sent.content.html?.includes('Запоздалая заметка')));
  }
});

test('absurd startup collects three objects from different players and defends the same pitch', async () => {
  const { state, message } = harness();
  const gameReply = () => ({ message_id: state.sent.at(-1).messageId, from: { id: 888 } });
  await message({ text: 'Сыч, абсурдный стартап' });
  assert.match(state.sent.at(-1).content.html, /Нужно ещё 3/);
  const firstQuestion = gameReply();
  await message({ text: 'скрепка', from: { id: 42, first_name: 'Первый' }, reply_to_message: firstQuestion });
  assert.match(state.sent.at(-1).content.html, /Нужно ещё 2/);
  const secondQuestion = gameReply();
  await message({ text: 'пылесос', reply_to_message: firstQuestion });
  assert.equal(state.sent.length, 2, 'older collection prompts are closed after a confirmed update');
  await message({ text: 'СКРЕПКА, валенок, чайник', from: { id: 43, first_name: 'Второй' }, reply_to_message: secondQuestion });
  assert.deepEqual([...state.startups[0].items], ['скрепка', 'валенок', 'чайник']);
  assert.match(state.sent.at(-1).content.html, /Инвесторы/);
  const pitch = gameReply();
  await message({ text: 'Как найдёте первых клиентов?', from: { id: 44, first_name: 'Инвестор' }, reply_to_message: pitch });
  assert.equal(state.startups[1].cue, 'Как найдёте первых клиентов?');
  assert.match(state.startups[1].pitch, /подписку на сухие ноги/);
  const defense = gameReply();
  await message({ text: 'А где демо?', from: { id: 45, first_name: 'Второй инвестор' }, reply_to_message: defense });
  assert.equal(state.startups[2].pitch, state.startups[1].pitch);
  assert.match(state.startups[2].turns[0].cue, /первых клиентов/);
  assert.equal(state.scenes, undefined);
  assert.equal(state.answers.length, 0);
});

test('absurd startup with three supplied objects pitches immediately in the same topic', async () => {
  const { state, message } = harness();
  await message({ text: 'Сыч, абсурдный стартап: скрепка, валенок, чайник' });
  assert.deepEqual([...state.startups[0].items], ['скрепка', 'валенок', 'чайник']);
  assert.equal(state.sent[0].opts.threadId, 184);
  const reply_to_message = { message_id: state.sent[0].messageId, from: { id: 888 } };
  await message({ text: 'Какой рынок?', message_thread_id: 185, reply_to_message });
  assert.equal(state.startups.length, 1);
  assert.equal(state.answers.length, 1);
});

test('the startup keeps the supplied objects and accepts investor replies when the model cannot pitch', async () => {
  const { state, message } = harness();
  state.startupResponder = input => input.pitch ? 'Наша аудитория — офисы с долгими встречами.' : '';
  await message({ text: 'Сыч, абсурдный стартап: Ложка, клавиатура, шляпа' });
  assert.match(state.sent[0].content.html, /Запасной питч.*Ложка.*клавиатура.*шляпа/);
  const reply_to_message = { message_id: state.sent[0].messageId, from: { id: 888 } };
  await message({ text: 'Кто ваши покупатели?', reply_to_message });
  assert.match(state.startups[1].pitch, /Совещание по подписке/);
  assert.match(state.sent[1].content.html, /офисы с долгими встречами/);
});

test('parallel universe casts recent speakers from the same topic and advances on another player’s move', async () => {
  const { state, message } = harness();
  await message({ from: { id: 41, first_name: 'Маша' }, text: 'Чиню кофемашину.' });
  await message({ from: { id: 42, first_name: 'Никита' }, text: 'Сигнал из другой темы.', message_thread_id: 185 });
  await message({ from: { id: 43, first_name: 'Оля' }, text: 'Чужой пост.', forward_origin: {} });
  await message({ text: 'Сыч, а если бы мы…' });
  assert.match(state.sent.at(-1).content.html, /Задай завязку/);
  assert.equal(state.universes, undefined);
  await message({ text: 'Сыч, а если бы мы открыли трактир на Марсе?' });
  const opening = state.universes[0];
  assert.match(opening.premise, /^открыли трактир/);
  assert.deepEqual(JSON.parse(JSON.stringify(opening.cast)), [
    { name: 'Тест', publicCues: [] }, { name: 'Маша', publicCues: ['Чиню кофемашину.'] },
  ]);
  const reply_to_message = { message_id: state.sent.at(-1).messageId, from: { id: 888 } };
  await message({ text: 'Чужая тема', message_thread_id: 185, reply_to_message });
  const move = { from: { id: 44, first_name: 'Паша' }, text: 'Открываем шлюз', reply_to_message };
  await Promise.all([message(move), message({ ...move, text: 'Идём через окно' })]);
  assert.equal(state.universes.length, 2);
  assert.match(state.universes[1].opening, /без кислорода/);
  assert.equal(state.universes[1].move.player, 'Паша');
  await message({ text: 'Сыч, продолжи сцену: в лесу', reply_to_message });
  assert.equal(state.scenes[0].scene.opening.cue, 'в лесу');
});

test('parallel universe retries a failed turn and cancels in-flight work when a cast member is forgotten', async () => {
  const { state, message } = harness();
  await message({ from: { id: 41, first_name: 'Маша' }, text: 'Чиню кофемашину.' });
  await message({ text: 'Сыч, а если бы мы открыли трактир на Марсе?' });
  const reply_to_message = { message_id: state.sent.at(-1).messageId, from: { id: 888 } };
  state.universeResponder = () => '';
  await message({ text: 'Открываем шлюз', reply_to_message });
  assert.match(state.sent.at(-1).content.html, /Ход сорвался/);

  let release, started;
  const generating = new Promise(resolve => { started = resolve; });
  state.universeResponder = () => new Promise(resolve => { release = resolve; started(); });
  const next = message({ text: 'Открываем шлюз', reply_to_message });
  await generating;
  await message({ from: { id: 41 }, text: 'Сыч, забудь меня' });
  const sentCount = state.sent.length;
  release('Шлюз открывается.');
  await next;
  assert.equal(state.sent.length, sentCount);
});

test('scene mode uses the replied photo and lets another participant continue the same fiction', async () => {
  const { state, message } = harness();
  await message({ text: 'Сыч, продолжи сцену: ты сова-охранник. Напомни пароль персонажу.',
    reply_to_message: { from: { id: 45 }, photo: [{ file_id: 'photo' }], caption: 'Дверь серверной.' } });
  assert.equal(state.scenes[0].scene.opening.source, 'Дверь серверной.');
  assert.match(state.scenes[0].scene.opening.cue, /сова-охранник/);
  assert.deepEqual(state.scenes[0].photo, state.download);
  assert.match(state.sent[0].content.html, /продолжить сцену реплаем/);
  assert.equal(state.sent[0].opts.threadId, 184);
  assert.equal(state.sent[0].opts.strictDelivery, true);

  const sceneReply = { message_id: state.sent[0].messageId, from: { id: 888 }, text: 'Ход совы' };
  state.transcript = 'Я спрашиваю: «Сыч, а пельмени можно?»';
  await message({ from: { id: 88 }, voice: { file_id: 'voice' }, reply_to_message: sceneReply });
  assert.equal(state.scenes[1].scene.opening.source, 'Дверь серверной.');
  assert.match(state.scenes[1].scene.turns[0].sych, /пропуск/);
  assert.equal(state.scenes[1].scene.cue, state.transcript);
  assert.equal(state.answers.length, 0);
  assert.equal(state.parses.length, 0);
  assert.equal(state.summaries.length, 0);

  await message({ text: 'Сыч, сколько будет два плюс два?', reply_to_message: sceneReply });
  await message({ message_thread_id: 185, text: 'Я вхожу в серверную', reply_to_message: sceneReply });
  assert.equal(state.scenes.length, 2);
  assert.equal(state.answers.length, 2);
});

test('scene replies are bound only after confirmed delivery and respect mute', async () => {
  const { state, message } = harness();
  state.sendResponder = async () => ({ ok: false });
  await message({ text: 'Сыч, продолжи сцену: мы под водой.' });
  const unconfirmed = { message_id: state.sent[0].messageId, from: { id: 888 } };
  state.sendResponder = null;
  await message({ text: 'Я нахожу ключ', reply_to_message: unconfirmed });
  state.muted = true;
  await message({ text: 'Сыч, продолжи сцену: сова в лифте.' });
  assert.equal(state.scenes.length, 1);
  assert.equal(state.answers.length, 1);
});

test('duplicate scene updates result in one generation and one reply', async () => {
  const { state, message } = harness();
  const update = { message_id: 50, text: 'Сыч, продолжи сцену: мы под водой.' };
  await Promise.all([message(update), message(update)]);
  await message(update);
  assert.equal(state.scenes.length, 1);
  assert.equal(state.sent.length, 1);
});

test('forgetting an earlier scene participant cancels a later in-flight turn', async () => {
  const { state, message } = harness();
  await message({ text: 'Сыч, продолжи сцену: мы на Марсе.', from: { id: 42 } });
  const sceneReply = { message_id: state.sent[0].messageId, from: { id: 888 } };
  let release, started;
  const generating = new Promise(resolve => { started = resolve; });
  state.sceneResponder = () => new Promise(resolve => { release = resolve; started(); });
  const next = message({ text: 'Я открываю шлюз', from: { id: 43 }, reply_to_message: sceneReply });
  await generating;
  await message({ text: 'Сыч, забудь меня', from: { id: 42 } });
  release('Сыч вошёл в шлюз.');
  await next;
  assert.equal(state.sent.length, 2);
  assert.match(state.sent[1].content.markdown, /Готово/);
});

test('an unconfirmed gallery recovery does not trigger a duplicate emergency message', async () => {
  const { state, message } = harness();
  let attempts = 0;
  state.sendResponder = async () => {
    attempts++;
    throw Object.assign(new Error('Gallery delivery unconfirmed'), { code: 'RICH_DELIVERY_UNCONFIRMED' });
  };
  await message({ text: 'Сыч, покажи как выглядит буханка' });
  assert.equal(attempts, 1);
  assert.equal(state.legacySends?.length || 0, 0);
});

test('ordinary unaddressed conversation gains and loses reputation through one background channel', async () => {
  const h = harness({ manualProfileTimer: true });
  h.ai.analyzeBatch = async messages => ({ 999: { relationshipEvents: messages.map(m => ({ messageId: m.messageId,
    delta: m.text.includes('полезный') ? 1 : -1 })) } });
  await h.message({ message_id: 1, text: 'Вот полезный разбор ошибки для всех.' });
  await h.message({ message_id: 2, text: 'бессмысленный повторный спам' });
  assert.equal(h.state.answers.length, 0);
  await h.flushProfiles();
  const events = h.state.profileWrites.flatMap(call => Object.values(call[1]).map(update => update.relationshipEvent).filter(Boolean));
  assert.deepEqual(JSON.parse(JSON.stringify(events)), [
    { messageId: 1, delta: 1, publicGroup: true }, { messageId: 2, delta: -1, publicGroup: true },
  ]);
  assert.equal(h.state.immediate.length, 0);
});

test('an answered request is scored once by the observer, never a second time after the answer', async () => {
  const h = harness({ manualProfileTimer: true });
  h.ai.analyzeBatch = async messages => ({ 999: { relationshipEvents: messages.map(m => ({ messageId: m.messageId, delta: 1 })) } });
  await h.message({ message_id: 10, text: 'Сыч, спасибо за полезный разговор' });
  await h.flushProfiles();
  assert.equal(h.state.answers.length, 1);
  assert.equal(h.state.immediate.length, 0);
  assert.equal(h.state.profileWrites.filter(call => call[1][999]?.relationshipEvent).length, 1);
});

test('a flush due during an active drain processes the small new backlog when the drain ends', async () => {
  const h = harness(), batches = [];
  h.ai.analyzeBatch = messages => new Promise(resolve => batches.push({ messages, resolve }));
  await h.message({ message_id: 1, text: 'Первая реплика' }); await h.flushProfiles();
  await h.message({ message_id: 2, text: 'Вторая реплика' }); await h.flushProfiles();
  assert.equal(batches.length, 1);
  batches[0].resolve({}); await new Promise(setImmediate);
  assert.equal(batches.length, 2);
  assert.deepEqual([...batches[1].messages.map(m => m.messageId)], [2]);
  batches[1].resolve({}); await new Promise(setImmediate);
});

test('a failed background batch waits for another input instead of retrying on a timer forever', async () => {
  const h = harness(), batches = [];
  h.ai.analyzeBatch = async messages => { batches.push(messages); return null; };
  await h.message({ message_id: 1, text: 'Реплика' }); await h.flushProfiles();
  await h.flushProfiles(); await h.flushProfiles();
  assert.equal(batches.length, 1);
  await h.message({ message_id: 2, text: 'Новая реплика' }); await h.flushProfiles();
  assert.equal(batches.length, 2);
  assert.deepEqual([...batches[1].map(m => m.messageId)], [1, 2]);
});

test('duplicate delivery during a failed active batch cannot poison the retry with ambiguous IDs', async () => {
  const h = harness(), batches = [];
  h.ai.analyzeBatch = messages => new Promise(resolve => batches.push({ messages, resolve }));
  await h.message({ message_id: 1, text: 'Реплика' }); await h.flushProfiles();
  await h.message({ message_id: 1, text: 'Реплика' });
  batches[0].resolve(null); await new Promise(setImmediate);
  await h.message({ message_id: 2, text: 'Новая реплика' }); await h.flushProfiles();
  assert.deepEqual([...batches[1].messages.map(m => m.messageId)], [1, 2]);
  batches[1].resolve({ 999: { relationshipEvents: [{ messageId: 1, delta: 1 }, { messageId: 2, delta: 1 }] } });
  await new Promise(setImmediate);
  assert.equal(h.state.profileWrites.filter(call => call[1][999]?.relationshipEvent).length, 2);
});

test('forgetting a context author invalidates nearby reputation but retains another authors own evidence', async () => {
  const h = harness(); let finish;
  h.ai.analyzeBatch = () => new Promise(resolve => { finish = resolve; });
  await h.message({ message_id: 1, from: { id: 42 }, text: 'Слова участника A' });
  await h.message({ message_id: 2, text: 'Я люблю шахматы.' }); await h.flushProfiles();
  await h.message({ from: { id: 42 }, text: 'Сыч, забудь меня' });
  finish({ 999: { factEvidence: [{ userId: '999', messageId: '2', quote: 'Я люблю шахматы.' }],
    relationshipEvents: [{ messageId: 2, delta: 1, attitude: 'Отношение из старого контекста' }] } });
  await new Promise(setImmediate);
  assert.equal(h.state.profileWrites.length, 1);
  assert.deepEqual(Object.keys(h.state.profileWrites[0][1][999]), ['factEvidence']);
});

test('context dependency is checked again inside the storage queue and stays scoped to its topic', async () => {
  const h = harness();
  h.ai.analyzeBatch = async () => ({ 999: { relationshipEvents: [{ messageId: 2, delta: 1 }, { messageId: 3, delta: 1 }] } });
  await h.message({ message_id: 1, from: { id: 42 }, text: 'Контекст' });
  await h.message({ message_id: 2, text: 'Участник B' });
  await h.message({ message_id: 3, text: 'Другой топик', message_thread_id: 185 }); await h.flushProfiles();
  const writes = h.state.profileWrites.filter(call => call[1][999]?.relationshipEvent);
  assert.equal(writes.length, 2);
  await h.message({ from: { id: 42 }, text: 'Сыч, забудь меня' });
  assert.equal(writes[0][2].isCurrent(999), false);
  assert.equal(writes[1][2].isCurrent(999), true);
});

test('a failed detached batch cannot requeue a forgotten replied authors words', async () => {
  const h = harness(), batches = [];
  h.ai.analyzeBatch = messages => new Promise(resolve => batches.push({ messages, resolve }));
  await h.message({ message_id: 2, text: 'Мой ответ', reply_to_message: {
    message_id: 1, from: { id: 42 }, text: 'FORGOTTEN_REPLY_CONTEXT',
  } }); await h.flushProfiles();
  await h.message({ from: { id: 42 }, text: 'Сыч, забудь меня' });
  batches[0].resolve(null); await new Promise(setImmediate);
  await h.message({ message_id: 3, text: 'Новая реплика' }); await h.flushProfiles();
  assert.doesNotMatch(JSON.stringify(batches[1].messages), /FORGOTTEN_REPLY_CONTEXT/);
  batches[1].resolve({}); await new Promise(setImmediate);
});

test('forgetting a reply author during group access lookup removes their context before the model request', async () => {
  const h = harness(), requests = []; let allow, checks = 0;
  h.bot.requireGroupAccess = () => ++checks === 1 ? new Promise(resolve => { allow = resolve; }) : Promise.resolve();
  h.ai.analyzeBatch = async messages => { requests.push(messages); return {}; };
  await h.message({ message_id: 2, text: 'Моя реплика', reply_to_message: {
    message_id: 1, from: { id: 42 }, text: 'FORGOTTEN_BEFORE_MODEL',
  } }); await h.flushProfiles();
  await h.message({ from: { id: 42 }, text: 'Сыч, забудь меня' });
  allow(); await new Promise(setImmediate);
  assert.equal(requests.length, 1);
  assert.doesNotMatch(JSON.stringify(requests), /FORGOTTEN_BEFORE_MODEL/);
});

test('only public human nonforwarded ordinary messages can receive background reputation', async () => {
  const h = harness();
  h.ai.analyzeBatch = async messages => Object.fromEntries(messages.map(m => [String(m.userId), {
    relationshipEvents: messages.filter(other => other.userId === m.userId).map(other => ({ messageId: other.messageId, delta: 1 })),
  }]));
  await h.message({ message_id: 1, text: 'Пересланное', forward_origin: { type: 'user' } });
  await h.message({ message_id: 2, text: 'Бот', from: { id: 77, is_bot: true } });
  await h.message({ message_id: 3, text: 'Анонимный канал', sender_chat: { id: -500 } });
  await h.message({ message_id: 4, text: ' /version@Siitch_bot' });
  h.state.muted = true;
  await h.message({ message_id: 5, text: 'Замьюченное' }); h.state.muted = false;
  await h.message({ message_id: 6, text: 'Сыч, личное', chat: { id: 999, type: 'private' } });
  await h.message({ message_id: 7, text: 'Обычный вклад' }); await h.flushProfiles();
  const events = (h.state.profileWrites || []).flatMap(call => Object.values(call[1]).map(u => u.relationshipEvent).filter(Boolean));
  assert.deepEqual(JSON.parse(JSON.stringify(events)), [{ messageId: 7, delta: 1, publicGroup: true }]);
});

test('long messages are split into bounded batches without silently dropping the first messages', async () => {
  const h = harness(), batches = [];
  h.ai.analyzeBatch = async messages => { batches.push(messages); return {}; };
  for (let id = 1; id <= 20; id++) await h.message({ message_id: id, text: 'А'.repeat(8100) });
  await new Promise(setImmediate);
  await h.flushProfiles();
  assert.deepEqual(batches.flatMap(batch => [...batch.map(m => m.messageId)]), Array.from({ length: 20 }, (_, i) => i + 1));
  assert.ok(batches.every(batch => batch.reduce((sum, m) => sum + m.text.length, 0) <= 32000));
});

test('forgetting during voice summary cannot enqueue the old transcript after deletion', async () => {
  const h = harness({ manualProfileTimer: true });
  const batches = [];
  h.ai.analyzeBatch = async messages => { batches.push(messages); return {}; };
  let finish;
  h.ai.summarizeVoiceTranscript = () => new Promise(resolve => { finish = resolve; });
  h.state.transcript = 'OLD_TRANSCRIPT_BEFORE_FORGET';
  const pending = h.message({ message_id: 1, voice: { file_id: 'voice' } });
  await new Promise(setImmediate);
  await h.message({ text: 'Сыч, забудь меня' });
  finish('Кратко'); await pending;
  for (let id = 2; id <= 20; id++) await h.message({ message_id: id, text: 'Новая реплика' });
  await h.flushProfiles();
  assert.ok(batches.every(batch => batch.every(message => !message.text.includes('OLD_TRANSCRIPT_BEFORE_FORGET'))));
});

test('group delivery does not cut off the last link in a long collected source list', async () => {
  const { state, message } = harness();
  const { renderFoundSources } = require('../src/services/research');
  const foundSources = Array.from({ length: 24 }, (_, index) => ({ title: `Source ${index}`, url: `https://example.org/${index}?q=${'a'.repeat(1500)}` }));
  const list = renderFoundSources({ foundSources });
  assert.ok(list.length > 30000);
  state.answerResponder = policy => { policy.onFoundSources(); return list; };
  await message({ text: 'Сыч, покажи ссылки' });
  assert.ok(state.sent.at(-1).content.markdown.includes(foundSources.at(-1).url));
});

test('observer detaches twenty messages once and retains message22 for the next nonoverlapping batch', async () => {
  const { message, ai, storage } = harness();
  storage.getProfilesForUsers = () => ({});
  storage.bulkUpdateProfiles = () => {};
  const batches = [];
  ai.analyzeBatch = messages => new Promise(resolve => batches.push({ ids: messages.map(m => m.messageId), resolve }));
  for (let id = 1; id <= 21; id++) await message({ message_id: id, text: 'Обычная реплика' });
  assert.equal(batches.length, 1);
  assert.equal(batches[0].ids.length, 20);
  await message({ message_id: 22, text: 'Новая реплика' });
  batches[0].resolve({}); await new Promise(setImmediate);
  for (let id = 23; id <= 40; id++) await message({ message_id: id, text: 'Обычная реплика' });
  assert.equal(batches.length, 2);
  assert.deepEqual([...batches[1].ids], Array.from({ length: 20 }, (_, i) => i + 21));
  batches[1].resolve({}); await new Promise(setImmediate);
});

test('observer drains accumulated batches sequentially and preserves new input after technical failure', async () => {
  for (const failed of [false, true]) {
    const { message, ai } = harness();
    const batches = [];
    ai.analyzeBatch = messages => new Promise(resolve => batches.push({ ids: messages.map(m => m.messageId), resolve }));
    for (let id = 1; id <= 41; id++) await message({ message_id: id, text: 'Реплика' });
    assert.equal(batches.length, 1);
    batches[0].resolve(failed ? null : {}); await new Promise(setImmediate);
    if (failed) {
      assert.equal(batches.length, 1, 'An unavailable batch is not retried in a loop');
      await message({ message_id: 42, text: 'Новая реплика' });
      assert.equal(batches.length, 2);
      assert.deepEqual([...batches[1].ids], Array.from({ length: 20 }, (_, i) => i + 1));
      batches[1].resolve({}); await new Promise(setImmediate);
    }
    const next = batches[failed ? 2 : 1];
    assert.ok(next, 'A full backlog drains without another incoming message');
    assert.deepEqual([...next.ids], Array.from({ length: 20 }, (_, i) => i + 21));
    next.resolve({}); await new Promise(setImmediate);
    for (let id = failed ? 43 : 42; id <= 60; id++) await message({ message_id: id, text: 'Реплика' });
    assert.deepEqual([...batches.at(-1).ids], Array.from({ length: 20 }, (_, i) => i + 41));
    batches.at(-1).resolve({}); await new Promise(setImmediate);
  }
});

test('one answered message collects facts and its sole relationship event from the observer', async () => {
  const { message, ai, state } = harness();
  let finishBatch;
  ai.analyzeBatch = () => new Promise(resolve => { finishBatch = resolve; });
  ai.analyzeUserImmediate = async input => ({ relationshipEvent: { messageId: input.messageId, delta: 1 } });
  for (let id = 1; id <= 19; id++) await message({ message_id: id, text: 'Реплика' });
  let finishAnswer;
  state.answerResponder = () => new Promise(resolve => { finishAnswer = resolve; });
  const answer = message({ message_id: 20, text: 'Сыч, спасибо' }); await new Promise(setImmediate);
  finishBatch({ 999: { relationship: 53, attitude: 'Недопустимое мнение batch', relationshipEvent: { messageId: 20, delta: 3 },
    relationshipEvents: [{ messageId: 20, delta: 1 }],
    factEvidence: [{ userId: '999', messageId: '20', quote: 'Сыч, спасибо' }] } });
  await new Promise(setImmediate);
  finishAnswer('Пожалуйста'); await answer; await new Promise(setImmediate);
  const updates = state.profileWrites.map(call => call[1]['999']);
  assert.equal(updates.length, 2);
  assert.deepEqual(Object.keys(updates[0]), ['factEvidence']);
  assert.equal(updates[0].factEvidence[0].publicGroup, true);
  assert.deepEqual(JSON.parse(JSON.stringify(updates[1])), { relationshipEvent: { messageId: 20, delta: 1, publicGroup: true } });
});

test('background inputs preserve authors, topic and business scope without inserting bot answers', async () => {
  const { message, state, flushProfiles } = harness();
  state.answerResponder = () => `BOT_${state.answers.at(-1).input.text}`;
  await message({ text: 'Сыч, OWN_OLD' });
  await message({ text: 'Сыч, FOREIGN_USER', from: { id: 77, first_name: 'Чужой' } });
  await message({ text: 'Сыч, FOREIGN_TOPIC', message_thread_id: 185 });
  await message({ text: 'Сыч, FOREIGN_BUSINESS', business_connection_id: 'another' });
  await message({ text: 'FORWARDED_TEXT', forward_origin: { type: 'user' } });
  let finish;
  state.answerResponder = () => new Promise(resolve => { finish = resolve; });
  const pending = message({ text: 'Сыч, TARGET_NOW' });
  await new Promise(setImmediate);
  await message({ text: 'FUTURE_MESSAGE' });
  finish('CURRENT_BOT_REPLY'); await pending;
  await flushProfiles();
  const batch = state.batches.at(-1);
  assert.equal(batch.find(m => m.text.includes('FOREIGN_USER')).userId, 77);
  const own = batch.find(m => m.text.includes('OWN_OLD'));
  assert.notEqual(batch.find(m => m.text.includes('FOREIGN_TOPIC')).scope, own.scope);
  assert.notEqual(batch.find(m => m.text.includes('FOREIGN_BUSINESS')).scope, own.scope);
  assert.equal(batch.find(m => m.text === 'FORWARDED_TEXT').isForwarded, true);
  assert.doesNotMatch(JSON.stringify(batch), /BOT_|CURRENT_BOT_REPLY/);
});

test('relationship context never attributes a generated image description to its sender', async () => {
  const { ai, message, state, flushProfiles } = harness();
  ai.describeImage = async () => 'FOREIGN_PHOTO_DESCRIPTION';
  await message({ text: 'Сыч, посмотри', reply_to_message: {
    message_id: 10, from: { id: 77 }, photo: [{ file_id: 'foreign-photo' }],
  } });
  await new Promise(setImmediate);
  await message({ text: 'Сыч, продолжаем' });
  assert.ok(state.answers.at(-1).history.some(entry => entry.text.includes('FOREIGN_PHOTO_DESCRIPTION')),
    'The image-memory enrichment must actually have occurred');
  await flushProfiles();
  const context = state.batches.at(-1);
  assert.equal(context[0].text, 'Сыч, посмотри');
  assert.doesNotMatch(JSON.stringify(context), /FOREIGN_PHOTO_DESCRIPTION/);
});

test('background batch restores message order after late voice recognition', async () => {
  const { message, state, flushProfiles } = harness();
  await message({ message_id: 10, text: 'Сыч, OLD_MESSAGE' });
  let finish;
  state.transcriptionResponder = () => new Promise(resolve => { finish = resolve; });
  const pending = message({ message_id: 30, voice: { file_id: 'voice' } });
  await new Promise(setImmediate);
  await message({ message_id: 31, text: 'Сыч, FUTURE_MESSAGE' });
  finish({ text: 'Сыч, VOICE_MESSAGE' }); await pending;
  await flushProfiles();
  assert.deepEqual([...state.batches.at(-1).map(m => m.messageId)], [10, 30, 31]);
});

test('forgetting during command address resolution invalidates its earlier relationship context', async () => {
  const { message, state, bot, flushProfiles } = harness();
  await message({ text: 'Сыч, FORGOTTEN_MESSAGE' });
  let finish;
  bot.getMe = () => new Promise(resolve => { finish = resolve; });
  const before = state.immediate.length;
  const pending = message({ text: '/comment@Siitch_bot Сыч, спасибо' });
  await new Promise(setImmediate);
  await message({ text: 'Сыч, забудь меня' });
  finish({ username: 'Siitch_bot' }); await pending;
  assert.equal(state.immediate.length, before, 'Stale address resolution must not resurrect forgotten context');
  assert.equal(state.answers.length, 1);
  await message({ text: 'Сыч, новый разговор' });
  await flushProfiles();
  assert.doesNotMatch(JSON.stringify(state.batches.at(-1)), /FORGOTTEN_MESSAGE|\/comment/);
});

test('forgotten in-flight batch results and failed-batch requeue cannot resurrect that user', async () => {
  for (const failed of [false, true]) {
    const { message, ai, state } = harness();
    const batches = [];
    ai.analyzeBatch = messages => new Promise(resolve => batches.push({ messages, resolve }));
    for (let id = 1; id <= 20; id++) await message({ message_id: id, from: { id: id <= 10 ? 42 : 999 }, text: 'Реплика' });
    await message({ text: 'Сыч, забудь меня', from: { id: 42 } });
    batches[0].resolve(failed ? null : {
      42: { factEvidence: [{ userId: '42', messageId: '1', quote: 'Удалённые слова' }] },
      999: { factEvidence: [{ userId: '999', messageId: '11', quote: 'Реплика' }] },
    });
    await new Promise(setImmediate);
    assert.ok(!(state.profileWrites || []).some(call => call[1]['42']));
    for (let id = 21; id <= (failed ? 30 : 40); id++) await message({ message_id: id, text: 'Новая реплика' });
    assert.equal(batches.length, 2);
    assert.ok(batches[1].messages.every(message => message.userId === 999));
    batches[1].resolve({}); await new Promise(setImmediate);
  }
});

test('forget/reset invalidates late background events and queued profile writes', async () => {
  for (const command of ['Сыч, забудь меня', '/reset@Siitch_bot']) {
    const h = harness();
    let finish;
    h.ai.analyzeBatch = () => new Promise(resolve => { finish = resolve; });
    await h.message({ message_id: 10, text: 'Сыч, привет' });
    await h.flushProfiles();
    await h.message({ text: command });
    finish({ 999: { relationshipEvents: [{ messageId: 10, delta: 3 }] } }); await new Promise(setImmediate);
    assert.equal(h.state.profileWrites?.length || 0, 0);

    h.ai.analyzeBatch = async () => ({ 999: { relationshipEvents: [{ messageId: 11, delta: 1 }] } });
    await h.message({ message_id: 11, text: 'Сыч, привет' }); await new Promise(setImmediate);
    await h.flushProfiles();
    const guard = h.state.profileWrites.at(-1)[2].isCurrent;
    assert.equal(guard(999), true);
    await h.message({ text: command });
    assert.equal(guard(999), false, 'The actual storage queue must be able to reject a write after a later reset');
  }
});

test('chat profile drain also detaches its batch and preserves message51; reset cancels in-flight output', async () => {
  const h = harness(), batches = [];
  h.ai.analyzeChatProfile = messages => new Promise(resolve => batches.push({ ids: messages.map(message => message.messageId), resolve }));
  for (let id = 1; id <= 51; id++) await h.message({ message_id: id, text: 'Реплика' });
  assert.equal(batches.length, 1);
  assert.equal(batches[0].ids.length, 50);
  batches[0].resolve({ topic: 'Синтетическая тема' }); await new Promise(setImmediate);
  for (let id = 52; id <= 100; id++) await h.message({ message_id: id, text: 'Реплика' });
  assert.equal(batches.length, 2);
  assert.deepEqual([...batches[1].ids], Array.from({ length: 50 }, (_, i) => i + 51));
  await h.message({ text: '/reset@Siitch_bot' });
  batches[1].resolve({ topic: 'Удалённая тема' }); await new Promise(setImmediate);
  assert.equal(h.state.chatProfileWrites.length, 1);
});

test('chat analysis timeout releases its drain for a later input without losing the detached batch', async () => {
  const h = harness(), batches = [];
  h.ai.analyzeChatProfile = messages => new Promise(resolve => batches.push({ ids: messages.map(message => message.messageId), resolve }));
  for (let id = 1; id <= 51; id++) await h.message({ message_id: id, text: 'Реплика' });
  batches[0].resolve(null); await new Promise(setImmediate);
  assert.equal(batches.length, 1, 'No autonomous retry loop after a technical failure');
  await h.message({ message_id: 52, text: 'Новая реплика' });
  assert.equal(batches.length, 2);
  assert.deepEqual([...batches[1].ids], Array.from({ length: 50 }, (_, i) => i + 1));
  batches[1].resolve({}); await new Promise(setImmediate);
  for (let id = 53; id <= 100; id++) await h.message({ message_id: id, text: 'Реплика' });
  assert.deepEqual([...batches[2].ids], Array.from({ length: 50 }, (_, i) => i + 51));
  batches[2].resolve({}); await new Promise(setImmediate);
});

test('pending deletion excludes newly buffered user messages and stale results while preserving other users', async () => {
  const h = harness(), batches = [];
  h.ai.analyzeBatch = messages => new Promise(resolve => batches.push({ messages, resolve }));
  for (let id = 1; id <= 20; id++) await h.message({ message_id: id, from: { id: id <= 10 ? 42 : 999 }, text: 'Реплика' });
  let finishDeletion;
  h.state.forgetResponder = () => new Promise(resolve => { finishDeletion = resolve; });
  const deletion = h.message({ text: 'Сыч, забудь меня', from: { id: 42 } }); await new Promise(setImmediate);
  await h.message({ message_id: 21, from: { id: 42 }, text: 'Сообщение во время удаления' });
  batches[0].resolve(null); await new Promise(setImmediate);
  for (let id = 22; id <= 31; id++) await h.message({ message_id: id, text: 'Реплика' });
  assert.equal(batches.length, 2);
  assert.ok(batches[1].messages.every(message => message.userId === 999));
  finishDeletion(); await deletion;
  batches[1].resolve({ 42: { factEvidence: [{ userId: '42', messageId: '21', quote: 'Сообщение во время удаления' }] } });
  await new Promise(setImmediate);
  assert.ok(!(h.state.profileWrites || []).some(call => call[1]['42']));
});

test('empty chat profile initialization cannot overlap another initialization or publish after reset', async () => {
  const h = harness(), calls = [];
  useRealChatProfiles(h);
  h.ai.analyzeChatProfile = messages => new Promise(resolve => calls.push({ messages, resolve }));
  for (let id = 1; id <= 9; id++) await h.message({ message_id: id, text: 'Реплика', is_topic_message: false });
  await h.message({ message_id: 10, text: 'Сыч, привет', is_topic_message: false });
  await h.message({ message_id: 11, text: 'Сыч, привет снова', is_topic_message: false });
  const count = calls.length;
  await h.message({ message_id: 12, text: '/reset@Siitch_bot', is_topic_message: false });
  for (const call of calls) call.resolve({ topic: 'OLD_TOPIC_BEFORE_RESET' });
  await new Promise(setImmediate);
  assert.equal(h.storage.getChatProfile(-100).topic, null, 'A reset invalidates initialization before the actual storage update');
  assert.equal(count, 1, 'Only one chat analysis may run at a time');
});

test('chat profile initialization releases its shared drain and starts a full accumulated batch after failure', async () => {
  for (const throws of [false, true]) {
    const h = harness(), calls = [];
    useRealChatProfiles(h);
    h.ai.analyzeChatProfile = messages => new Promise((resolve, reject) => calls.push({ messages, resolve, reject }));
    for (let id = 1; id <= 50; id++) await h.message({ message_id: id, text: id === 10 ? 'Сыч, привет' : 'Реплика', is_topic_message: false });
    const count = calls.length;
    if (throws) calls[0].reject(new Error('synthetic failure')); else calls[0].resolve(null);
    await new Promise(setImmediate);
    assert.equal(count, 1, 'An accumulated batch must wait for the active initialization');
    assert.equal(calls.length, 2, 'The ready batch starts when initialization releases the drain');
    assert.deepEqual([...calls[1].messages.map(message => message.messageId)], Array.from({ length: 50 }, (_, i) => i + 1));
    calls[1].resolve({}); await new Promise(setImmediate);
  }
});

test('initialization guards the forgotten author referenced only by a surviving bot reply', async () => {
  const h = harness(), calls = [];
  useRealChatProfiles(h);
  h.ai.analyzeChatProfile = messages => new Promise(resolve => calls.push({ messages, resolve }));
  await h.message({ message_id: 1, text: 'Сыч, привет', from: { id: 42 }, is_topic_message: false });
  for (let id = 2; id <= 29; id++) await h.message({ message_id: id, text: 'Реплика', is_topic_message: false });
  await h.message({ message_id: 30, text: 'Сыч, привет снова', is_topic_message: false });
  assert.equal(calls.length, 1);
  await h.message({ text: 'Сыч, забудь меня', from: { id: 42 }, is_topic_message: false });
  calls[0].resolve({ topic: 'TOPIC_FROM_FORGOTTEN_REPLY' }); await new Promise(setImmediate);
  assert.equal(h.storage.getChatProfile(-100).topic, null);
});

test('spoken Sych request gets one ordinary answer without a transcript card or summary', async () => {
  const { state, message } = harness();
  state.transcript = 'Сыч, сколько будет 2+2?';
  await message({ voice: { file_id: 'v' } });
  assert.equal(state.answers.length, 1);
  assert.equal(state.answers[0].input.text, state.transcript);
  assert.equal(state.sent.length, 1);
  assert.equal(state.sent[0].content.markdown, '4');
  assert.equal(state.sent[0].opts.threadId, 184);
  assert.equal(state.summaries.length, 0);
});

test('spoken reply continues the dialog without needing the name; captions also call the bot', async () => {
  for (const overrides of [{ reply_to_message: { message_id: 2, from: { id: 888 }, text: 'Прошлый ответ' } }, { caption: 'Сыч, ответь на вопрос' }]) {
    const { state, message } = harness();
    state.transcript = 'А почему?';
    await message({ voice: { file_id: 'v' }, ...overrides });
    assert.equal(state.answers.length, 1);
    assert.equal(state.summaries.length, 0);
    assert.equal(state.sent.length, 1);
  }
});

test('ordinary voice remains a transcript card, and muted voice produces no output', async () => {
  const { state, message } = harness();
  await message({ voice: { file_id: 'v' } });
  assert.equal(state.sent.length, 1);
  assert.match(state.sent[0].content.html, /VOICE CARD/);
  assert.equal(state.answers.length, 0);
  state.muted = true;
  state.transcript = 'Сыч, сколько будет 2+2?';
  await message({ voice: { file_id: 'v' } });
  assert.equal(state.sent.length, 1);
  assert.equal(state.answers.length, 0);
});

test('informational remind question reaches the normal answer without scheduling', async () => {
  const { state, message } = harness();
  await message({ text: 'Сыч, напомни, сколько раз Путин участвовал в дебатах?' });
  assert.equal(state.answers.length, 1);
  assert.equal(state.reminders.length, 0);
  assert.equal(state.sent.length, 1);
});

test('voice scheduling uses the same handler, preserving topic and original announcement', async () => {
  const { state, message } = harness();
  state.transcript = 'Сыч, напомни завтра в двенадцать';
  state.plan = { kind: 'schedule', targetTime: '2030-01-01T07:00:00Z', reminderText: 'Посмотреть стрим' };
  await message({ voice: { file_id: 'v' }, reply_to_message: { message_id: 12, text: 'Анонс стрима', date: 1790000000 } });
  assert.equal(state.parses[0][1], 'Анонс стрима');
  assert.equal(state.reminders.length, 1);
  assert.equal(state.reminders[0][5].threadId, 184);
  assert.equal(state.reminders[0][5].sourceMessageId, 12);
  assert.equal(state.summaries.length, 0);
  assert.equal(state.answers.length, 0);
  assert.equal(state.sent.length, 1);
});

test('clarification retains original intent and accepts only an exact reply from the same user and topic', async () => {
  const { state, message } = harness();
  state.plan = { kind: 'clarify', question: 'Во сколько завтра?' };
  await message({ text: 'Сыч, напомни завтра', reply_to_message: { message_id: 12, text: 'Анонс стрима' } });
  const question = state.sent[0];
  const reply = { message_id: question.messageId, from: { id: 888 }, text: question.content.markdown };
  const parses = state.parses.length;
  await message({ text: 'в 12', reply_to_message: reply, from: { id: 42, first_name: 'Другой' } });
  await message({ text: 'в 12', reply_to_message: reply, message_thread_id: 185 });
  assert.equal(state.parses.length, parses);
  state.plan = { kind: 'schedule', targetTime: '2030-01-01T07:00:00Z', reminderText: 'Стрим' };
  await message({ text: 'в 12', reply_to_message: reply });
  assert.equal(state.reminders.length, 1);
  assert.match(state.parses.at(-1)[0], /Сыч, напомни завтра.*\n.*в 12/);
  assert.equal(state.parses.at(-1)[1], 'Анонс стрима');
  await message({ text: 'в 12', reply_to_message: reply });
  assert.equal(state.reminders.length, 1, 'consumed clarification cannot schedule twice');
});

test('cancelling a pending clarification creates no reminder', async () => {
  const { state, message } = harness();
  state.plan = { kind: 'clarify', question: 'Когда?' };
  await message({ text: 'Сыч напомни купить молоко' });
  const prompt = state.sent[0];
  state.plan = { kind: 'cancel' };
  await message({ text: 'отмена', reply_to_message: { message_id: prompt.messageId, from: { id: 888 }, text: prompt.content.markdown } });
  assert.equal(state.reminders.length, 0);
  assert.match(state.sent.at(-1).content.markdown, /не создаю/);
});

test('TXT captions and replies supply decoded file text without image media', async () => {
  for (const byReply of [false, true]) {
    const { state, message } = harness();
    state.download = Buffer.from('Маркер документа: FILE_TEST_731. Цена 270 рублей.', 'utf8');
    const document = { file_id: 'txt', file_name: 'sample.txt', mime_type: 'text/plain', file_size: state.download.length };
    await message(byReply
      ? { text: 'Сыч, прочитай файл', reply_to_message: { message_id: 21, from: { id: 77 }, document } }
      : { caption: 'Сыч, прочитай файл', document });
    assert.equal(state.answers.length, 1);
    assert.equal(state.answers[0].media, null);
    assert.match(state.answers[0].externalContext, /FILE_TEST_731/);
    assert.match(state.answers[0].externalContext, /270 рублей/);
  }
});

test('octet-stream TXT is decoded but PNG and PDF retain native media', async () => {
  const { state, message } = harness();
  state.download = Buffer.from('Документ с обычным текстом');
  await message({ caption: 'Сыч, прочитай', document: {
    file_id: 'txt', file_name: 'sample.txt', mime_type: 'application/octet-stream', file_size: state.download.length } });
  assert.equal(state.answers.length, 1);
  assert.equal(state.answers[0].media, null);
  assert.match(state.answers[0].externalContext, /обычным текстом/);
  for (const mime of ['image/png', 'application/pdf']) {
    state.download = Buffer.from(mime === 'image/png' ? 'synthetic PNG' : '%PDF-synthetic');
    await message({ caption: 'Сыч, прочитай', document: {
      file_id: mime, file_name: mime === 'image/png' ? 'a.png' : 'a.pdf', mime_type: mime, file_size: state.download.length } });
    assert.ok(Buffer.isBuffer(state.answers.at(-1).media));
    assert.equal(state.answers.at(-1).mimeType, mime);
  }
});

test('binary TXT produces a readable error without sending bytes to the AI', async () => {
  const { state, message } = harness();
  state.download = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 1, 2, 3, 0]);
  await message({ caption: 'Сыч, прочитай файл', document: {
    file_id: 'binary', file_name: 'pretend.txt', mime_type: 'text/plain', file_size: state.download.length } });
  assert.equal(state.answers.length, 0);
  assert.equal(state.sent.length, 1);
  assert.match(state.sent[0].content.markdown, /Не смог разобрать файл/);
});

test('background profile inputs retain actual ownership and never append generated text', async () => {
  const { state, message, flushProfiles } = harness();
  await message({ from: { id: 41, first_name: 'Другой' }, text: 'Сыч, я живу в тестовом городе Alpha.' });
  await message({ from: { id: 999, first_name: 'Тест' }, date: 1790000000, text: 'Сыч, привет!' });
  await flushProfiles();
  const input = state.batches.at(-1).find(m => m.userId === 999);
  assert.equal(input.userId, 999);
  assert.equal(input.text, 'Сыч, привет!');
  assert.equal(input.date, 1790000000);
  assert.ok(Number.isInteger(input.messageId));
  assert.equal(JSON.stringify(input).includes('Alpha'), false);
  assert.equal(JSON.stringify(input).includes('Сыч: 4'), false);
});

test('self dossier requests use the same guarded description path as a participant query', async () => {
  for (const text of ['Сыч кто я?', 'Сыч, расскажи про меня', 'Сыч, что ты знаешь обо мне?']) {
    const { state, message } = harness();
    await message({ text });
    assert.equal(state.profileDescriptions.length, 1);
    assert.equal(state.profileDescriptions[0].profile.userId, 999);
    assert.equal(state.answers.length, 0);
    assert.equal(state.sent[0].content.markdown, 'Проверенное досье');
  }
  const { state, message } = harness();
  await message({ text: 'Сыч, кто я из героев книги?' });
  assert.equal(state.profileDescriptions.length, 0, 'creative queries stay in ordinary conversation');
  assert.equal(state.answers.length, 1);
});

test('reply-to-bot self dossier requests cannot bypass the audited profile path', async () => {
  const { state, message } = harness();
  await message({ text: 'Кто я?', reply_to_message: { message_id: 10, from: { id: 888 }, text: 'Привет!' } });
  assert.equal(state.profileDescriptions.length, 1);
  assert.equal(state.answers.length, 0);
});

test('forgetting while a self or third-party dossier is being generated cancels its publication', async () => {
  for (const aboutOther of [false, true]) {
    const { state, message } = harness();
    let release;
    state.profileResponder = () => new Promise(resolve => { release = resolve; });
    const targetId = aboutOther ? 42 : 999;
    if (aboutOther) state.targetProfile = { userId: 42, facts: 'Удаляемая тестовая информация.' };
    const pending = message({ text: aboutOther ? 'Сыч, расскажи про @target' : 'Сыч кто я?' });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(typeof release, 'function');
    await message({ text: 'Сыч, забудь меня', from: { id: targetId, first_name: 'Тест' } });
    release('Удаляемая тестовая информация.');
    await pending;
    assert.equal(state.sent.length, 1);
    assert.match(state.sent[0].content.markdown, /Готово/);
    assert.equal(JSON.stringify(state.sent).includes('Удаляемая тестовая информация'), false);
  }
});

test('dossier requests arriving during persistent deletion cannot read the previous profile', async () => {
  for (const aboutOther of [false, true]) {
    const { state, message } = harness();
    let finishDeletion;
    state.forgetResponder = () => new Promise(resolve => { finishDeletion = resolve; });
    const targetId = aboutOther ? 42 : 999;
    if (aboutOther) state.targetProfile = { userId: 42, facts: 'Удалённые сведения.' };
    const pending = message({ text: 'Сыч, забудь меня', from: { id: targetId, first_name: 'Тест' } });
    await new Promise(resolve => setImmediate(resolve));
    await message({ text: aboutOther ? 'Сыч, расскажи про @target' : 'Сыч кто я?' });
    assert.equal(state.profileDescriptions.length, 0);
    finishDeletion(); await pending;
    assert.equal(state.sent.length, 1);
  }
});

test('forgetting while ordinary delivery fails prevents emergency resending of stale content', async () => {
  const { state, message } = harness();
  let failSend;
  state.sendResponder = content => content.markdown === '4'
    ? new Promise((resolve, reject) => { failSend = reject; }) : Promise.resolve();
  const pending = message({ text: 'Сыч, привет' });
  await new Promise(resolve => setImmediate(resolve));
  await message({ text: 'Сыч, забудь меня' });
  failSend(new Error('Synthetic delivery failure')); await pending;
  assert.equal(state.legacySends?.length || 0, 0);
  assert.equal(state.sent.length, 1);
  assert.match(state.sent[0].content.markdown, /Готово/);
});

test('a confirmed ordinary answer permits an explicit reply to the author own question', async () => {
  const { state, message } = harness();
  const original = await message({ text: 'Сыч, как работает тестовая лицензия?' });
  const continuation = await message({ text: 'Проверь подробнее', reply_to_message: original });
  assert.equal(state.answers.length, 2);
  assert.equal(state.answers[1].input.replyText, original.text);
  assert.equal(state.answers[1].history.some(entry => entry.text === '4'), true);
  await message({ text: 'А теперь сравни', reply_to_message: continuation });
  assert.equal(state.answers.length, 3, 'confirmed followups can themselves receive a followup');
});

test('own-question followups require the same sender, chat, topic, business connection and known target', async () => {
  const { state, message } = harness();
  const original = await message({ text: 'Сыч, вопрос', business_connection_id: 'business-A' });
  for (const overrides of [
    { from: { id: 42, first_name: 'Другой' } },
    { chat: { id: -101, type: 'supergroup' } },
    { message_thread_id: 185 },
    { business_connection_id: 'business-B' },
    { business_connection_id: undefined },
    { reply_to_message: { ...original, message_id: 98765 } },
    { reply_to_message: { ...original, from: { id: 42 } } },
    { reply_to_message: undefined },
  ]) {
    await message({ text: 'Проверь подробнее', business_connection_id: 'business-A', reply_to_message: original, ...overrides });
  }
  assert.equal(state.answers.length, 1);
  await message({ text: 'Проверь подробнее', business_connection_id: 'business-A', reply_to_message: original });
  assert.equal(state.answers.length, 2);
});

test('a delivery still awaiting confirmation cannot authorize an own-question followup', async () => {
  const { state, message } = harness();
  let finishDelivery;
  state.sendResponder = (content, chatId) => chatId === -100 && content.markdown === '4'
    ? new Promise(resolve => { finishDelivery = resolve; }) : undefined;
  const original = { message_id: 220, from: { id: 999 }, text: 'Сыч, вопрос' };
  const pending = message(original);
  await new Promise(resolve => setImmediate(resolve));
  await message({ text: 'Проверь подробнее', reply_to_message: original });
  assert.equal(state.answers.length, 1);
  finishDelivery({ messageId: 221 }); await pending;
  state.sendResponder = null;
  await message({ text: 'Проверь подробнее', reply_to_message: original });
  assert.equal(state.answers.length, 2);
});

test('missing confirmation and failed or uncertain deliveries never authorize followups', async () => {
  for (const scenario of ['missing', 'reported-failed', 'failed', 'uncertain', 'partial']) {
    const { state, message } = harness();
    state.sendResponder = (content, chatId) => {
      if (chatId !== -100 || !content.markdown) return;
      if (scenario === 'missing') return { ok: true };
      if (scenario === 'reported-failed') return { ok: false, messageId: 221 };
      throw new Error(scenario === 'uncertain' ? 'ETIMEDOUT ambiguous delivery' : 'Synthetic rejected formatting');
    };
    if (scenario === 'partial') state.answerResponder = () => 'x'.repeat(4100);
    let legacyChunks = 0;
    state.legacyResponder = () => scenario === 'partial' && ++legacyChunks === 1
      ? { message_id: 221 } : Promise.reject(new Error('Unconfirmed legacy delivery'));
    const original = await message({ text: 'Сыч, вопрос' });
    await message({ text: 'Проверь подробнее', reply_to_message: original });
    assert.equal(state.answers.length, 1, scenario);
  }
});

test('a confirmed emergency plain delivery also permits an own-question followup', async () => {
  const { state, message } = harness();
  state.sendResponder = (content, chatId) => {
    if (chatId === -100 && content.markdown === '4') throw new Error('Synthetic rejected formatting');
  };
  const original = await message({ text: 'Сыч, вопрос' });
  assert.equal(state.legacySends.length, 1);
  state.sendResponder = null;
  await message({ text: 'Проверь подробнее', reply_to_message: original });
  assert.equal(state.answers.length, 2);
});

test('an approved voice followup survives direct-call recomputation and retains source question text', async () => {
  const { state, message } = harness();
  const original = await message({ text: 'Сыч, как это устроено?' });
  state.transcript = 'А почему?';
  await message({ voice: { file_id: 'v' }, reply_to_message: { ...original, text: undefined } });
  assert.equal(state.answers.length, 2);
  assert.equal(state.answers[1].input.replyText, original.text);
  assert.equal(state.summaries.length, 0);
});

test('an answered original voice question retains its recognized text for a later own-question followup', async () => {
  const { state, message } = harness();
  state.transcript = 'Сыч, как это устроено?';
  const original = await message({ voice: { file_id: 'v' } });
  await message({ text: 'Проверь подробнее', reply_to_message: { ...original, text: undefined } });
  assert.equal(state.answers.length, 2);
  assert.equal(state.answers[1].input.replyText, state.transcript);
});

test('forget user and reset chat remove followups, including late in-flight confirmations', async () => {
  for (const command of ['Сыч, забудь меня', '/reset@Siitch_bot']) {
    const { state, message } = harness();
    const original = await message({ text: 'Сыч, вопрос' });
    let finishDelivery;
    state.sendResponder = (content, chatId) => chatId === -100 && content.markdown === '4'
      ? new Promise(resolve => { finishDelivery = resolve; }) : undefined;
    const lateSource = { message_id: 230, from: { id: 999 }, text: 'Сыч, новый вопрос' };
    const pending = message(lateSource);
    await new Promise(resolve => setImmediate(resolve));
    await message({ text: command });
    finishDelivery({ messageId: 231 }); await pending;
    state.sendResponder = null;
    await message({ text: 'Проверь подробнее', reply_to_message: original });
    await message({ text: 'Проверь подробнее', reply_to_message: lateSource });
    assert.equal(state.answers.length, 2, command);
  }
});

test('slash commands, owner ephemeral commands, muted messages and banned users cannot use followups', async () => {
  const { state, message } = harness();
  const original = await message({ text: 'Сыч, вопрос' });
  for (const text of ['/help', '/help@Other_bot', '/ask@Siitch_bot Сыч секрет', '/say@Siitch_bot Сыч секрет']) {
    await message({ text, reply_to_message: original });
  }
  await message({ message_id: 0, ephemeral_message_id: 'private', from: { id: 42 }, text: 'Проверь подробнее', reply_to_message: original });
  state.muted = true;
  await message({ text: 'Проверь подробнее', reply_to_message: original });
  assert.equal(state.answers.length, 1);
  const bannedCase = harness();
  const bannedSource = await bannedCase.message({ from: { id: 42 }, text: 'Сыч, вопрос' });
  bannedCase.state.banned = true;
  await bannedCase.message({ from: { id: 42 }, text: 'Проверь подробнее', reply_to_message: bannedSource });
  assert.equal(bannedCase.state.answers.length, 1);
});

test('forgetting or resetting during followup voice recognition cancels stale continuations', async () => {
  for (const command of ['Сыч, забудь меня', '/reset@Siitch_bot']) {
    const { state, message } = harness();
    const original = await message({ text: 'Сыч, как это устроено?' });
    let finishTranscription;
    state.transcriptionResponder = () => new Promise(resolve => { finishTranscription = resolve; });
    const pending = message({ voice: { file_id: 'v' }, reply_to_message: original });
    await new Promise(resolve => setImmediate(resolve));
    await message({ text: command });
    finishTranscription({ text: 'А почему?' }); await pending;
    assert.equal(state.answers.length, 1, command);
    assert.equal(state.summaries.length, 0);
  }
});

test('ordinary slash command and profile responses cannot authorize own-question followups', async () => {
  for (const text of ['/help@Siitch_bot', 'Сыч кто я?']) {
    const { state, message } = harness();
    const original = await message({ text });
    assert.equal(state.sent.length, 1);
    await message({ text: 'Проверь подробнее', reply_to_message: original });
    assert.equal(state.answers.length, 0, text);
  }
});

test('photo-post links and original request survive a different participant rechecking the public bot answer', async () => {
  const { state, message } = harness();
  const urls = ['https://github.com/example/SyntheticMemory', 'https://github.com/example/SyntheticMemory/shared-memory',
    'https://huggingface.co/example/SyntheticMemory'];
  const post = { message_id: 10, from: { id: 42 }, caption: 'SyntheticMemory: движок памяти, SharedMemory, модель.',
    photo: [{ file_id: 'post-image' }], caption_entities: urls.map(url => ({ type: 'text_link', offset: 0, length: 9, url })) };
  const original = await message({ text: 'Сыч, проверь все ссылки и запуск с OpenClaw', reply_to_message: post });
  const answer = { message_id: state.sent.at(-1).messageId, from: { id: 888, is_bot: true }, text: 'Ответ о другом продукте' };
  assert.match(state.answers[0].input.sourceContext.text, /OpenClaw/);
  assert.deepEqual(Array.from(state.answers[0].input.sourceContext.urls), urls);
  await message({ from: { id: 43 }, text: 'Перепроверь, ты уверен?', reply_to_message: answer });
  assert.equal(state.answers.length, 2);
  assert.match(state.answers[1].input.sourceContext.text, /SyntheticMemory/);
  assert.match(state.answers[1].input.sourceContext.text, /OpenClaw/);
  assert.equal(state.answers[1].input.sourceContext.text.includes(answer.text), false);
  assert.deepEqual(Array.from(state.answers[1].input.sourceContext.urls), urls);
  await message({ text: 'Проверь ещё раз', reply_to_message: original });
  assert.deepEqual(Array.from(state.answers[2].input.sourceContext.urls), urls);
  assert.match(state.answers[2].input.sourceContext.text, /SyntheticMemory/);
});

test('an unknown bot reply cannot recover another answer origin and ordinary replies to another user stay untriggered', async () => {
  const { state, message } = harness();
  const original = await message({ text: 'Сыч, проверь https://source.example/origin' });
  await message({ from: { id: 43 }, text: 'Перепроверь', reply_to_message: original });
  assert.equal(state.answers.length, 1);
  await message({ from: { id: 43 }, text: 'Перепроверь', reply_to_message: { message_id: 987,
    from: { id: 888 }, text: 'Иной ответ' } });
  assert.equal(state.answers.length, 2);
  assert.equal(JSON.stringify(state.answers[1].input.sourceContext).includes('source.example'), false);
});

test('ordinary replies to private bot messages never expose their contents or authorize public processing', async () => {
  const { state, message } = harness();
  await message({ text: 'Сыч, перепроверь', reply_to_message: { message_id: 0, ephemeral_message_id: 32,
    from: { id: 888 }, text: 'private original https://private.example/source', photo: [{ file_id: 'private-image' }] } });
  assert.equal(state.answers.length, 0);
  assert.equal(state.sent.length, 0);
});

test('standalone short criticism restores the recent public source before another participant rechecks that reply', async () => {
  const { state, message } = harness();
  const urls = ['https://github.com/example/memory', 'https://models.example/memory'];
  await message({ text: 'Сыч, проверь все ссылки и запуск с OpenClaw', reply_to_message: {
    message_id: 10, from: { id: 42 }, caption: 'SyntheticMemory и SharedMemory',
    caption_entities: urls.map(url => ({ type: 'text_link', url })) } });
  await message({ from: { id: 43 }, text: 'Чет сыч налажал' });
  assert.deepEqual(Array.from(state.answers[1].input.sourceContext.urls), urls);
  assert.match(state.answers[1].input.sourceContext.text, /OpenClaw/);
  const defensiveReply = { message_id: state.sent.at(-1).messageId, from: { id: 888 }, text: 'Ошибочная защита ответа' };
  await message({ from: { id: 44 }, text: 'Перепроверь, ты уверен?', reply_to_message: defensiveReply });
  assert.deepEqual(Array.from(state.answers[2].input.sourceContext.urls), urls);
  assert.match(state.answers[2].input.sourceContext.text, /SyntheticMemory/);
  await message({ text: 'Сыч, расскажи про погоду' });
  assert.equal(JSON.stringify(state.answers.at(-1).input.sourceContext).includes(urls[0]), false);
});

const longPost = 'В новом инструменте сохраняется исходный контекст задачи. Автор подробно описывает подключение и ограничения работы. '.repeat(12);
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

test('long human posts receive exactly one short TLDR reply without an explicit call or ordinary answer', async () => {
  const { state, message } = harness();
  const original = await message({ text: longPost, from: { id: 42, first_name: 'Участник' } });
  assert.equal(state.tldrSummaries.length, 1);
  assert.equal(state.tldrSummaries[0], longPost);
  assert.equal(state.answers.length, 0);
  assert.equal(state.sent.length, 1);
  assert.match(state.sent[0].content.html, /TL;DR:/);
  assert.equal(state.sent[0].opts.replyTo, original.message_id);
  assert.equal(state.sent[0].opts.threadId, 184);
  assert.equal(state.sent[0].opts.strictDelivery, true);
  await message({ text: 'Сыч, проверь источники', reply_to_message: {
    message_id: state.sent[0].messageId, from: { id: 888, is_bot: true }, text: 'TL;DR: краткий пересказ' } });
  assert.equal(state.answers.length, 1);
  assert.equal(state.answers[0].input.sourceContext.text, longPost);
});

test('forwarded photo captions qualify while short, bot, edited and directly called texts do not auto-summarize', async () => {
  const photo = harness();
  await photo.message({ caption: longPost, photo: [{ file_id: 'public-image' }], forward_origin: { type: 'channel' } });
  assert.equal(photo.state.tldrSummaries.length, 1);
  for (const overrides of [{ text: 'Короткая реплика.' }, { text: longPost, from: { id: 888, is_bot: true } },
    { text: longPost, from: { id: 43, is_bot: true } }, { text: longPost, edit_date: 100 }]) {
    const h = harness(); await h.message(overrides);
    assert.equal(h.state.tldrSummaries.length, 0);
    assert.equal(h.state.sent.length, 0);
  }
  const called = harness(); await called.message({ text: 'Сыч, объясни этот текст. ' + longPost });
  assert.equal(called.state.tldrSummaries.length, 0);
  assert.equal(called.state.answers.length, 1);
});

test('concurrent redelivery, failed generation and unconfirmed delivery do not duplicate TLDR', async () => {
  const h = harness();
  const gate = deferred(); h.state.tldrResponder = () => gate.promise;
  const input = { message_id: 600, text: longPost };
  const first = h.message(input);
  await new Promise(setImmediate);
  await h.message(input);
  assert.equal(h.state.tldrSummaries.length, 1);
  gate.resolve('Автор описывает новый инструмент. Полезно тем, кто планирует подключение.');
  await first;
  assert.equal(h.state.sent.length, 1);
  await h.message(input); assert.equal(h.state.sent.length, 1);
  for (const invalid of ['', 'x'.repeat(451)]) {
    const failed = harness(); failed.state.tldrResponder = () => invalid;
    await failed.message({ text: longPost });
    assert.equal(failed.state.sent.length, 0);
  }
  const ambiguous = harness(); ambiguous.state.sendResponder = () => { throw Error('unknown delivery'); };
  await ambiguous.message(input); await ambiguous.message(input);
  assert.equal(ambiguous.state.tldrSummaries.length, 1);
  assert.equal(ambiguous.state.legacySends, undefined);
});

test('mute, ban, forget and reset stop late automatic summaries', async () => {
  for (const change of ['mute', 'ban', 'forget', 'reset']) {
    const h = harness(); const gate = deferred(); h.state.tldrResponder = () => gate.promise;
    const work = h.message({ text: longPost, from: { id: 42, first_name: 'Участник' } });
    await new Promise(setImmediate);
    if (change === 'mute') h.state.muted = true;
    if (change === 'ban') h.state.banned = true;
    if (change === 'forget') await h.message({ text: '/forget_me@Siitch_bot', from: { id: 42 } });
    if (change === 'reset') await h.message({ text: '/reset@Siitch_bot' });
    gate.resolve('Автор описывает новый инструмент. Полезно тем, кто планирует подключение.');
    await work;
    assert.equal(h.state.sent.some(sent => sent.content.html?.includes('TL;DR:')), false, change);
  }
});

test('feeding accepts text and voice only in ordinary groups and skips the observer and writer', async () => {
  const { storage, state, message, flushProfiles } = harness();
  const calls = [];
  storage.playFeeding = (chat, user, id, command) => {
    calls.push(command);
    return { html: '<p>Съел</p>' };
  };
  await message({ text: 'Сыч, кормлю сыром!' });
  state.transcript = 'Сыч, угощаю мёдом.';
  await message({ voice: { file_id: 'mock' } });
  await message({ text: 'Сыч, держи 🍎' });
  await message({ text: 'Сыч, меню' });
  await message({ text: 'Сыч, книга рецептов' });
  await message({ text: 'Сыч, ты голоден?' });
  await message({ text: 'Сыч, покормить', forward_origin: {} });
  state.muted = true;
  await message({ text: 'Сыч, покормить' });
  await flushProfiles();
  assert.deepEqual(calls.map(c => c.food || c.action), ['cheese', 'honey', 'apple', 'menu', 'book', 'status']);
  assert.equal(state.answers.length, 0);
  assert.equal(state.batches, undefined);
  assert.equal(state.sent[0].opts.threadId, 184);
});

test('group memory settings bypass the observer, ignore forwards and bind sources to the author', async () => {
  const h = harness();
  const calls = [];
  h.storage.controlMemory = (...args) => { calls.push(args); return 'Настройка сохранена'; };
  await h.message({ text: 'Сыч, запоминай меня' });
  await h.message({ text: 'Сыч, не запоминай меня', forward_origin: { type: 'user' } });
  await h.message({ text: 'Сыч, это уже неактуально', reply_to_message: { from: { id: 999 }, message_id: 17 } });
  await h.flushProfiles();
  assert.deepEqual(calls.map(args => args[2].action), ['memoryOn', 'outdated']);
  assert.equal(calls[1][4], 17);
  assert.equal(h.state.answers.length, 0);
  assert.equal(h.state.batches, undefined);
});

test('only the author of the question can resolve an automatic source from a bot reply', async () => {
  const { state, message, storage } = harness();
  const ids = [];
  storage.controlMemory = (...args) => { ids.push(args[4]); return 'Источник'; };
  state.answerResponder = policy => { policy.onMemorySelected([73]); return 'Вспомнил!'; };
  await message({ text: 'Сыч, подскажи про видеокарту' });
  const reply_to_message = { from: { id: 888, is_bot: true }, message_id: state.sent.at(-1).messageId, text: 'Вспомнил!' };
  await message({ text: 'Сыч, почему ты так решил?', reply_to_message });
  await message({ text: 'Сыч, почему ты так решил?', reply_to_message, from: { id: 222 } });
  assert.deepEqual(ids, [73]);
  assert.equal(state.answers.length, 2);
});

test('a late answer is dropped after memory is disabled', async () => {
  const { state, message, storage } = harness();
  const profile = { longTermMemory: { version: 1, enabled: true, items: [] } };
  storage.getProfile = () => profile;
  state.answerResponder = () => {
    profile.longTermMemory = { ...profile.longTermMemory, enabled: false };
    return 'Устаревший ответ';
  };
  await message({ text: 'Сыч, подскажи про видеокарту' });
  assert.equal(state.answers.length, 1);
  assert.equal(state.sent.length, 0);
});

test('both spellings of resume provide a local summary when generation fails', async () => {
  const { storage, ai, state, message } = harness();
  const profile = {
    participantNotes: [
      { messageId: 1, kind: 'навык', text: 'Docker Compose' },
      { messageId: 2, kind: 'проект', text: 'Домашний сервер' },
      { messageId: 3, kind: 'проект', text: 'Старый проект', superseded: true },
    ],
    factEvidence: [{ userId: '999', messageId: '5', quote: 'Приватная реплика', publicGroup: false }],
  };
  storage.getParticipantPassport = () => ({ name: 'Тест', profile });
  for (const spelling of ['мое', 'моё']) {
    ai.generateDossierGenre = async () => {
      if (spelling === 'моё') throw Error('offline');
      return '';
    };
    await message({ text: 'Сыч, составь ' + spelling + ' резюме' });
    const html = state.sent.at(-1).content.html;
    assert.match(html, /резюме/iu);
    assert.match(html, /Docker Compose/);
    assert.match(html, /Домашний сервер/);
    assert.doesNotMatch(html, /Старый проект|Приватная реплика|Попробуй чуть позже/);
  }
});

test('resume uses active opt-in memory, drops stale output and explains missing data', async () => {
  const { storage, ai, state, message } = harness();
  const profile = { longTermMemory: { version: 1, enabled: true, items: [
    { kind: 'project', text: 'Пишу игру', topic: 'игра', messageId: 55, sourceMessageIds: [55], expiresAt: Date.now() + 60000 },
  ] } };
  storage.getParticipantPassport = () => ({ name: 'Тест', profile });
  let input;
  ai.generateDossierGenre = async (_, material) => { input = material; return 'О себе — пишу игру'; };
  const text = 'Сыч, составь мое резюме';
  await message({ text });
  assert.equal(input.quotes[0], 'Пишу игру');
  assert.match(state.sent.at(-1).content.html, /О себе/);
  ai.generateDossierGenre = async () => { profile.longTermMemory = { ...profile.longTermMemory, enabled: false }; return ''; };
  await message({ text });
  assert.equal(state.sent.length, 1);
  await message({ text });
  assert.match(state.sent.at(-1).content.html, /запомни навык/);
});
