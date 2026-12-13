const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const moduleDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sych-storage-module-'));
process.env.SYCH_DATA_DIR = moduleDataDir;

const {
  StorageService,
  atomicWriteJsonSync,
} = require('../src/services/storage');

const tempDirs = [moduleDataDir];

function makeTempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

test.after(() => {
  for (const dir of tempDirs) {
    const resolved = path.resolve(dir);
    if (resolved.startsWith(path.resolve(os.tmpdir()) + path.sep)) {
      fs.rmSync(resolved, { recursive: true, force: true });
    }
  }
});

test('profile updates retain legacy data and merge only evidence owned by the target user', () => {
  const storage = new StorageService({ dataDir: makeTempDir('sych-profile-evidence-') });
  storage.profiles = { '-100': { 42: { realName: 'Старое имя', location: 'Старый город', facts: 'Старая память', relationship: 50 } } };
  storage._applyProfileUpdates('-100', { 42: {
    realName: 'Выдуманное имя', location: 'Выдуманный город', facts: 'Выдуманные факты', relationship: 0,
    relationshipEvent: { messageId: 11, delta: 1 },
    factEvidence: [
      { userId: '42', messageId: '11', quote: 'Я люблю шахматы.', date: 1790000000 },
      { userId: '77', messageId: '12', quote: 'Я живу на Марсе.' },
    ],
  } });
  const profile = storage.getProfile('-100', 42);
  assert.equal(profile.facts, 'Старая память');
  assert.equal(profile.realName, 'Старое имя');
  assert.equal(profile.location, 'Старый город');
  assert.equal(profile.relationship, 51);
  assert.equal(profile.factEvidence.length, 1);
  assert.equal(profile.factEvidence[0].quote, 'Я люблю шахматы.');
  storage._applyProfileUpdates('-100', { 42: { factEvidence: [
    { userId: '42', messageId: '11', quote: 'Я люблю шахматы.', date: 1790000000 },
    { userId: '42', messageId: '13', quote: 'У меня есть кот.' },
  ] } });
  assert.equal(profile.factEvidence.length, 2);
  storage.saveProfilesDebounced.flush();
  const persisted = JSON.parse(fs.readFileSync(storage.paths.profiles, 'utf8'))['-100']['42'];
  assert.equal(persisted.factEvidence.length, 2);
  assert.equal(persisted.facts, 'Старая память');
});

test('pre-passport evidence remains available for nicknames after restart but a non-public source stays excluded', async () => {
  const { nicknameContext } = require('../src/utils/profile-query');
  const { profileSourceData } = require('../src/utils/profile-evidence');
  const dataDir = makeTempDir('sych-old-nickname-');
  let storage = new StorageService({ dataDir });
  storage.trackUser(-100, { id: 45, username: 'Runner' });
  await storage.bulkUpdateProfiles(-100, { 45: { factEvidence: [
    { userId: '45', messageId: '3', quote: 'Бегаю по лесу.' },
    { userId: '45', messageId: '5', publicGroup: false, quote: 'Не для группы.' },
  ] } });
  storage.forceSave();
  storage = new StorageService({ dataDir });
  const member = storage.findProfileByQuery(-100, '@runner');
  const context = () => nicknameContext(storage.getProfile(-100, member.userId), storage.getChatProfile(-100), member.userId);
  assert.deepEqual(context().material.quotes, [profileSourceData(member).selfReports[0].quote]);
  assert.equal(context().sourceMessageId, 3);
  assert.equal(storage.forgetParticipantEntry(-100, 45, 3), true);
  assert.equal(context(), null);
  storage.forceSave();
});

test('nickname explanation survives restart and forgetting a contributing note also scrubs the backup', () => {
  const { nicknameContext } = require('../src/utils/profile-query');
  const dataDir = makeTempDir('sych-nickname-reason-');
  let storage = new StorageService({ dataDir });
  storage.rememberParticipantNote(-100, 42, { messageId: 31, sourceMessageId: 20, kind: 'легенда', text: 'Чай на деплое' });
  storage.rememberParticipantNote(-100, 42, { messageId: 32, kind: 'навык', text: 'Готовлю чай' });
  const { sourceMessageId, reasonSourceIds } = nicknameContext(storage.getProfile(-100, 42), {}, 42);
  assert.deepEqual(reasonSourceIds, [32, 31, 20]);
  const nickname = { name: 'Чаеплой', reason: 'Пока сервер обновлялся, заварился чай.', reasonSourceIds, sourceMessageId, updatedAt: 1 };
  storage.setNickname(-100, 42, nickname);
  assert.ok(storage.backupNow());
  storage = new StorageService({ dataDir });
  assert.deepEqual(storage.getNickname(-100, 42), nickname);
  assert.equal(storage.forgetParticipantEntry(-100, 42, 31), true);
  const kept = { name: 'Чаеплой', sourceMessageId: 32, updatedAt: 1 };
  assert.deepEqual(storage.getNickname(-100, 42), kept);
  assert.deepEqual(new StorageService({ dataDir }).getNickname(-100, 42), kept);
  for (const dir of fs.readdirSync(storage.paths.backups)) {
    const snapshot = JSON.parse(fs.readFileSync(path.join(storage.paths.backups, dir, 'db.json'), 'utf8'));
    assert.deepEqual(snapshot.chats['-100'].nicknames['42'], kept);
  }
});

test('nickname material survives restart, respects group scope, source limits and forgotten nominations', async () => {
  const { nicknameContext } = require('../src/utils/profile-query');
  const dataDir = makeTempDir('sych-nickname-memory-');
  let storage = new StorageService({ dataDir });
  storage.updateChatProfile(-100, { topic: 'Студия', style: 'informal', facts: 'Сторонние сведения' });
  await storage.bulkUpdateProfiles(-100, { 42: { factEvidence: Array.from({ length: 16 }, (_, i) => ({
    userId: '42', messageId: String(i + 1), publicGroup: true, quote: 'Реплика ' + (i + 1),
  })) } });
  for (let id = 21; id <= 29; id++) {
    storage.rememberParticipantNote(-100, 42, { messageId: id, kind: 'проект', text: 'Проект ' + id });
  }
  storage.rememberParticipantNote(-100, 42, { messageId: 30, sourceMessageId: 16, kind: 'легенда', text: 'Реплика 16' });
  storage.forceSave();
  storage = new StorageService({ dataDir });
  const context = (chat, id) => nicknameContext(storage.getProfile(chat, id), storage.getChatProfile(chat), id);
  const saved = context(-100, 42);
  assert.equal(saved.sourceMessageId, 30);
  assert.deepEqual(saved.material.chat, { topic: 'Студия', style: 'informal' });
  assert.equal(saved.material.notes.length, 8);
  assert.equal(saved.material.quotes.length, 12);
  assert.equal(saved.material.quotes[0], 'Реплика 15');
  assert.equal(context(-101, 42), null);
  assert.equal(context(-100, 43), null);
  assert.equal(storage.forgetParticipantEntry(-100, 42, 30), true);
  assert.doesNotMatch(JSON.stringify(context(-100, 42)), /Реплика 16/);
  storage.forceSave();
});

test('participant memory tracks revisions and actual reputation changes, and scrubs deleted entries from backups', async () => {
  const dataDir = makeTempDir('sych-participant-memory-');
  const storage = new StorageService({ dataDir });
  const date = 1790000000;
  assert.equal(storage.rememberParticipantNote(-100, 42, { messageId: 21, kind: 'проект', text: 'Собираю первый сервер', date }), true);
  assert.equal(storage.rememberParticipantNote(-100, 43, { messageId: 22, text: 'Чужая правка', date }, 21), false);
  assert.equal(storage.rememberParticipantNote(-100, 42, { messageId: 23, text: 'Сервер готов', date }, 21), true);
  assert.equal(storage.rememberParticipantNote(-100, 42, { messageId: 24, text: 'Правка старой версии', date }, 21), false);
  storage._applyProfileUpdates(-100, { 42: { relationshipEvent: { messageId: 25, delta: 3, date, publicGroup: true } } });
  const profile = storage.getParticipantPassport(-100, 42, '@tester').profile;
  assert.equal(profile.participantNotes[0].superseded, true);
  assert.equal(profile.participantNotes[1].kind, 'проект');
  assert.equal(profile.participantNotes[1].previousId, 21);
  assert.deepEqual(profile.relationshipHistory, [{ messageId: 25, date, delta: 3, after: 53 }]);
  assert.ok(storage.backupNow());
  assert.equal(storage.forgetParticipantEntry(-100, 42, 23), true);
  assert.equal(profile.participantNotes.length, 1);
  assert.equal(storage.forgetParticipantEntry(-100, 42, 21), true);
  await storage.bulkUpdateProfiles(-100, { 42: { factEvidence: [{ userId: '42', messageId: '21', quote: 'Собираю первый сервер' }] } });
  assert.equal(profile.factEvidence, undefined);
  assert.equal(storage.forgetParticipantEntry(-100, 42, 25), true);
  assert.equal(profile.relationship, 53);
  assert.deepEqual(profile.relationshipHistory, []);
  for (const name of fs.readdirSync(storage.paths.backups)) {
    const snapshot = fs.readFileSync(path.join(storage.paths.backups, name, 'profiles.json'), 'utf8');
    assert.doesNotMatch(snapshot, /первый сервер|Сервер готов|relationshipHistory[^\n]*messageId/);
  }
  const reloaded = new StorageService({ dataDir });
  assert.deepEqual(reloaded.getProfile(-100, 42).participantNotes, []);
});

test('expert endorsements and legends deduplicate by original and cannot be re-added after forgetting', () => {
  const storage = new StorageService({ dataDir: makeTempDir('sych-memory-experts-') });
  const note = { messageId: 31, sourceMessageId: 20, text: 'Проверь DNS контейнера', kind: 'помощь', topic: 'Docker Compose' };
  assert.equal(storage.rememberParticipantNote(-100, 42, note), true);
  assert.equal(storage.rememberParticipantNote(-100, 42, { ...note, messageId: 32 }), 'duplicate-source');
  assert.equal(storage.rememberParticipantNote(-100, 42, { ...note, kind: 'легенда', messageId: 32 }), true);
  assert.equal(storage.findChatExperts(-100, 'docker', () => true)[0].count, 1);
  assert.deepEqual(storage.findChatExperts(-101, 'docker', () => true), []);
  assert.deepEqual(storage.findChatExperts(-100, 'docker', () => false), []);
  assert.equal(storage.forgetParticipantEntry(-100, 42, 31), true);
  assert.equal(storage.rememberParticipantNote(-100, 42, { ...note, messageId: 33 }), false);
  assert.equal(storage.getParticipantPassport(-100, 42).profile.participantNotes[0].kind, 'легенда');
});

test('forgetting removes quoted profile evidence from live data and backup snapshots', async () => {
  const storage = new StorageService({ dataDir: makeTempDir('sych-profile-forget-') });
  storage.profiles = { '-100': { 42: { factEvidence: [
    { userId: '42', messageId: '11', quote: 'Личная тестовая информация.' },
  ] } } };
  storage._saveProfilesToFile();
  assert.ok(storage.backupNow());
  await storage.forgetUser(42);
  assert.equal(storage.profiles['-100']?.['42'], undefined);
  for (const backupName of fs.readdirSync(storage.paths.backups)) {
    const file = path.join(storage.paths.backups, backupName, 'profiles.json');
    if (fs.existsSync(file)) assert.equal(fs.readFileSync(file, 'utf8').includes('Личная тестовая информация'), false);
  }
});

test('zero relationship stays zero on a neutral update and rises by only one on a positive update', () => {
  const storage = new StorageService({ dataDir: makeTempDir('sych-profile-zero-') });
  storage.profiles = { '-100': { 42: { relationship: 0 } } };
  storage._applyProfileUpdates('-100', { 42: { relationshipEvent: { messageId: 1, delta: 0 } } });
  assert.equal(storage.getProfile('-100', 42).relationship, 0);
  storage._applyProfileUpdates('-100', { 42: { relationshipEvent: { messageId: 2, delta: 1 } } });
  assert.equal(storage.getProfile('-100', 42).relationship, 1);
  storage.saveProfilesDebounced.flush();
});

test('storage writes valid JSON atomically without leaving temp files', () => {
  const dataDir = makeTempDir('sych-storage-atomic-');
  const storage = new StorageService({ dataDir });

  storage.data.chats['-100'] = { mutedTopics: [], users: { 42: '@tester' } };
  storage.profiles['-100'] = { 42: { facts: 'любит тесты', relationship: 80 } };
  storage._saveToFile();
  storage._saveProfilesToFile();

  assert.equal(JSON.parse(fs.readFileSync(storage.paths.db, 'utf8')).chats['-100'].users['42'], '@tester');
  assert.equal(JSON.parse(fs.readFileSync(storage.paths.profiles, 'utf8'))['-100']['42'].facts, 'любит тесты');
  assert.deepEqual(
    fs.readdirSync(dataDir).filter(name => name.endsWith('.tmp')),
    []
  );
});

test('storage rotates snapshots and restores corrupted JSON from the newest backup', () => {
  const dataDir = makeTempDir('sych-storage-backup-');
  let now = new Date('2026-07-28T10:00:00.000Z');
  const storage = new StorageService({
    dataDir,
    backupRetention: 2,
    clock: () => now,
  });

  storage.profiles = { '-100': { 42: { facts: 'первая версия' } } };
  storage._saveProfilesToFile();
  assert.ok(storage.backupNow());

  now = new Date('2026-07-28T11:00:00.000Z');
  storage.profiles['-100']['42'].facts = 'последняя целая версия';
  storage._saveProfilesToFile();
  assert.ok(storage.backupNow());

  now = new Date('2026-07-28T12:00:00.000Z');
  assert.ok(storage.backupNow());
  assert.equal(fs.readdirSync(storage.paths.backups).length, 2);

  fs.writeFileSync(storage.paths.profiles, '{"оборвано":', 'utf8');
  const recovered = new StorageService({ dataDir, backupRetention: 2 });
  assert.equal(recovered.profiles['-100']['42'].facts, 'последняя целая версия');
  assert.equal(JSON.parse(fs.readFileSync(recovered.paths.profiles, 'utf8'))['-100']['42'].facts, 'последняя целая версия');

  fs.unlinkSync(recovered.paths.profiles);
  const recoveredMissing = new StorageService({ dataDir, backupRetention: 2 });
  assert.equal(recoveredMissing.profiles['-100']['42'].facts, 'последняя целая версия');
});

test('forgetUser removes persistent personal data across chats immediately', async () => {
  const dataDir = makeTempDir('sych-storage-forget-');
  const storage = new StorageService({ dataDir });

  storage.data.chats = {
    '-100': { mutedTopics: [], users: { 42: '@Tester', 77: '@Other' } },
    '-200': { mutedTopics: [], users: { 42: '@Tester' } },
    '42': { chatName: 'Tester', mutedTopics: [], users: { 42: '@Tester' } },
  };
  storage.data.reminders = [
    { id: 1, userId: 42, text: 'секрет' },
    { id: 2, userId: 77, text: 'оставить' },
  ];
  storage.profiles = {
    '-100': { 42: { facts: 'секрет' }, 77: { facts: 'другой' } },
    '-200': { 42: { facts: 'ещё секрет' } },
    '42': { _chatName: 'Tester', 42: { facts: 'приватный секрет' } },
  };
  storage.chatProfiles = {
    '-100': { topic: 'тест', facts: 'Tester любит тесты' },
    '-200': { topic: 'ещё тест' },
    '42': { topic: 'приватный чат Tester' },
    '-300': { topic: 'не затронут' },
  };
  storage.setNickname(-100, 42, { name: 'Тестовое прозвище', sourceMessageId: 10, updatedAt: 1 });
  storage.setNickname(-100, 77, { name: 'Другое прозвище', sourceMessageId: 11, updatedAt: 1 });
  atomicWriteJsonSync(storage.paths.instructions, {
    tester: 'личная инструкция',
    other: 'оставить',
  });
  storage._saveToFile();
  storage._saveProfilesToFile();
  storage._saveChatProfilesToFile();
  assert.ok(storage.backupNow());

  const result = await storage.forgetUser(42, '@Tester');

  assert.deepEqual(result, {
    profilesRemoved: 3,
    chatReferencesRemoved: 3,
    remindersRemoved: 1,
    instructionsRemoved: 1,
    chatProfilesReset: 3,
    backupsScrubbed: 1,
  });
  assert.equal(storage.profiles['-100']['42'], undefined);
  assert.equal(storage.profiles['-100']['77'].facts, 'другой');
  assert.equal(storage.data.chats['-100'].users['42'], undefined);
  assert.equal(storage.getNickname(-100, 42), null);
  assert.equal(storage.getNickname(-100, 77).name, 'Другое прозвище');
  assert.equal(storage.data.chats['42'], undefined);
  assert.equal(storage.data.reminders.length, 1);
  assert.equal(storage.chatProfiles['-100'], undefined);
  assert.equal(storage.chatProfiles['42'], undefined);
  assert.equal(storage.chatProfiles['-300'].topic, 'не затронут');
  storage.updateChatProfile('-100', { topic: 'устаревший фоновый анализ' });
  assert.equal(storage.chatProfiles['-100'], undefined);
  assert.deepEqual(JSON.parse(fs.readFileSync(storage.paths.instructions, 'utf8')), { other: 'оставить' });
  assert.equal(JSON.parse(fs.readFileSync(storage.paths.profiles, 'utf8'))['-200']['42'], undefined);

  const backupDir = path.join(storage.paths.backups, fs.readdirSync(storage.paths.backups)[0]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(backupDir, 'profiles.json'), 'utf8'))['-100']['42'], undefined);
  assert.equal(JSON.parse(fs.readFileSync(path.join(backupDir, 'profiles.json'), 'utf8'))['42'], undefined);
  assert.equal(JSON.parse(fs.readFileSync(path.join(backupDir, 'db.json'), 'utf8')).reminders.length, 1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(backupDir, 'db.json'), 'utf8')).chats['42'], undefined);
  const backupNicknames = JSON.parse(fs.readFileSync(path.join(backupDir, 'db.json'), 'utf8')).chats['-100'].nicknames;
  assert.equal(backupNicknames['42'], undefined);
  assert.equal(backupNicknames['77'].name, 'Другое прозвище');
  assert.equal(JSON.parse(fs.readFileSync(path.join(backupDir, 'chatProfiles.json'), 'utf8'))['-100'], undefined);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(backupDir, 'instructions.json'), 'utf8')), { other: 'оставить' });
});

test('feeding persists group recipes, limits portions and rewards each contributing cook once', async () => {
  const dataDir = makeTempDir('sych-kitchen-');
  let storage = new StorageService({ dataDir });
  const start = Date.UTC(2026, 11, 12, 12);
  for (const id of [41, 42, 43]) storage.trackUser(-101, { id });
  storage.trackUser(-102, { id: 41 });
  const feed = (user, id, minutes = 0) => storage.playFeeding(-101, user, id, { action: 'feed' }, start + minutes * 60000);
  const stats = () => storage.getChat(-101).userStats;
  const firstMeal = feed(41, 1);
  assert.match(firstMeal.html, /60\/100/);
  assert.match(firstMeal.sources[0].text, /Сытость — 60/);
  assert.equal(feed(41, 1).duplicate, true);
  assert.match(feed(41, 2, 1).html, /29 мин/);
  feed(41, 3, 30);
  const before = stats()[41].cook.feathers;
  assert.match(feed(41, 4, 60).html, /другой повар/);
  assert.match(feed(42, 5, 60).html, /Блюдо дня готово/);
  assert.equal(stats()[41].cook.feathers, before + 3);
  assert.equal(stats()[41].cook.meals, 2);
  assert.equal(storage.getChat(-102).kitchen, undefined);
  storage.saveDebounced.flush();
  storage = new StorageService({ dataDir });
  assert.equal(feed(42, 5, 60).duplicate, true);
  assert.match(storage.playFeeding(-101, 42, 6, { action: 'book' }, start + 3600000).html, /1\/7/);
  feed(41, 7, 61);
  assert.match(feed(41, 8, 92).html, /Три порции/);
  assert.match(feed(41, 9, 1440).html, /15\/100/);
  assert.equal(stats()[41].cook.meals, 1);
  assert.ok(storage.backupNow());
  await storage.forgetUser(41);
  assert.equal(stats()[41], undefined);
  for (const name of fs.readdirSync(storage.paths.backups)) {
    const db = JSON.parse(fs.readFileSync(path.join(storage.paths.backups, name, 'db.json'), 'utf8'));
    assert.equal(db.chats['-101'].userStats[41], undefined);
  }
  assert.equal(storage.getChat(-101).kitchen.completed, false);
});

test('events keep local poll choices, survive unavailable AI and recheck restrictions after drafting', async () => {
  const { createGroupEvents } = require('../src/services/group-events');
  const storage = new StorageService({ dataDir: makeTempDir('sych-insight-events-') });
  let now = Date.UTC(2026, 11, 14, 8);
  const sent = [];
  const bot = {
    requireGroupAccess: async () => {},
    sendPoll: async (...args) => sent.push(args),
    sendMessage: async (...args) => sent.push(args),
  };
  let mode = 'suspend';
  const calls = [];
  const ai = { generateMemoryInsight: async (action, data) => {
    calls.push({ action, data });
    if (mode === 'suspend') storage.toggleMute(-101, 7);
    if (mode === 'offline') throw Error('unavailable');
    return 'Енот уже просит кабинет. Как поступим?';
  } };
  const events = createGroupEvents(bot, storage, 1, { clock: () => now, random: () => 0, ai });
  const activity = () => storage.trackUser(-101, { id: 2, username: 'hidden' }, { now, activityId: now, threadId: 7 });
  activity();
  await events.tick();
  assert.equal(sent.length, 0);
  storage.toggleMute(-101, 7);
  mode = 'draft';
  await events.tick();
  assert.match(sent[0][1], /просит кабинет/);
  assert.equal(calls[1].action, 'question');
  assert.deepEqual(sent[0][2].map(item => item.text), calls[1].data.choices);
  assert.doesNotMatch(JSON.stringify(calls), /hidden/);
  now += 4 * 3600000;
  mode = 'offline';
  activity();
  await events.tick();
  assert.match(sent[1][1], /перьев/);
  assert.equal(storage.getChat(-101).events.gift.left, 3);
  storage.saveDebounced.flush();
});

test('group events respect quiet hours, muted topics, daily limits and reservations across restarts', async () => {
  const { createGroupEvents } = require('../src/services/group-events');
  const dataDir = makeTempDir('sych-events-');
  let storage = new StorageService({ dataDir });
  const hour = 3600000;
  let now = Date.UTC(2026, 11, 14, 3, 45);
  const sent = [];
  const bot = {
    requireGroupAccess: async () => {},
    sendMessage: async (...args) => sent.push(args),
    sendPoll: async (...args) => sent.push(args),
  };
  const makeEvents = () => createGroupEvents(bot, storage, 1, { clock: () => now, random: () => 0 });
  let events = makeEvents();
  const activity = id => storage.trackUser(-101, { id: 2 }, { threadId: 7, activityId: id, now });
  activity(1);
  await events.tick();
  assert.equal(sent.length, 0);
  now += hour / 4;
  storage.toggleMute(-101, 7);
  await events.tick();
  assert.equal(sent.length, 0);
  storage.toggleMute(-101, 7);
  await Promise.all([events.tick(), events.tick()]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0][3].message_thread_id, 7);
  storage.saveDebounced.flush();
  storage = new StorageService({ dataDir });
  events = makeEvents();
  now += 3 * hour;
  await events.tick();
  assert.equal(sent.length, 1);
  now += hour;
  activity(2);
  await events.tick();
  assert.equal(sent.length, 2);
  assert.match(sent[1][1], /мешочек/);
  const claim = id => events.handle({ chat: { id: -101, type: 'supergroup' }, from: { id },
    is_topic_message: true, message_thread_id: 7, text: 'Сыч, забираю' });
  await Promise.all([claim(2), claim(2), claim(3), claim(4), claim(5)]);
  const chat = storage.getChat(-101);
  assert.equal(chat.events.gift.left, 0);
  assert.equal(chat.userStats[2].cook.feathers, 2);
  assert.equal(chat.userStats[5], undefined);
  const before = sent.length;
  now += 5 * hour;
  activity(3);
  await events.tick();
  assert.equal(sent.length, before);
  now += 24 * hour;
  activity(4);
  bot.sendMessage = bot.sendPoll = async () => { throw new Error('Unconfirmed'); };
  await events.tick();
  assert.equal(chat.events.count, 1);
  assert.equal(chat.events.lastAt, now);
  storage.saveDebounced.flush();
});

test('event settings require group administration and apply to the selected forum topic', async () => {
  const { createGroupEvents } = require('../src/services/group-events');
  const storage = new StorageService({ dataDir: makeTempDir('sych-event-settings-') });
  const now = Date.UTC(2026, 11, 14, 7);
  const sent = [];
  const bot = {
    requireGroupAccess: async () => {},
    getChatMember: async (chat, id) => ({ status: id === 4 ? 'administrator' : 'member' }),
    sendMessage: async (...args) => sent.push(args),
  };
  const events = createGroupEvents(bot, storage, 1, { clock: () => now, random: () => 0 });
  const settings = (id, command) => events.handle({ chat: { id: -102, type: 'supergroup' }, from: { id },
    is_topic_message: true, message_thread_id: 8, text: 'Сыч, события ' + command });
  storage.trackUser(-102, { id: 5 }, { threadId: 3, now, activityId: 1 });
  await settings(5, 'выключить');
  assert.equal(storage.getChat(-102).events, undefined);
  await settings(4, 'сюда');
  await settings(1, 'гнездо выкл');
  await settings(1, 'выключить');
  await events.tick();
  assert.equal(sent.length, 4);
  await settings(1, 'включить');
  await events.tick();
  assert.equal(sent.at(-1)[2].message_thread_id, 8);
  assert.match(sent.at(-1)[1], /мешочек/);
  storage.saveDebounced.flush();
});

test('contextual group events use eligible activity, kitchen, milestones and calendar dates', async () => {
  const { createGroupEvents } = require('../src/services/group-events');
  const storage = new StorageService({ dataDir: makeTempDir('sych-context-events-') });
  const hour = 3600000;
  let now = Date.UTC(2026, 11, 14, 8);
  const sent = [];
  const bot = {
    requireGroupAccess: async () => {},
    sendMessage: async (chat, text) => sent.push(text),
    sendPoll: async (chat, text) => sent.push(text),
  };
  const events = createGroupEvents(bot, storage, 1, { clock: () => now, random: () => 0 });
  const chat = storage.getChat(-100);
  const activity = (id, time = now) => storage.trackUser(-100, { id, username: 'test' + id },
    { now: time, activityId: time });
  activity(1, now - 7 * hour);
  await events.tick();
  assert.equal(sent.length, 0);
  activity(1, now - hour);
  await events.tick();
  assert.match(sent.pop(), /покупка/);
  now += 4 * hour;
  chat.kitchen = { at: now - 2 * hour, energy: 20 };
  activity(1);
  await events.tick();
  assert.match(sent.pop(), /холодильник/);
  now += 20 * hour;
  chat.kitchen = { at: now, energy: 100 };
  activity(1);
  activity(2);
  activity(3);
  await events.tick();
  assert.match(sent.pop(), /экспедицию/);
  now += 4 * hour;
  chat.userStats[1].messages = 100;
  activity(1);
  await events.tick();
  assert.equal(chat.userStats[1].voiceBadge, true);
  now += 20 * hour;
  activity(1);
  storage.rememberParticipantNote(-100, 1, { kind: 'легенда', sourceMessageId: 3, messageId: 7,
    text: 'Тестовая легенда', date: (now - 8 * 24 * hour) / 1000 });
  await events.tick();
  assert.match(sent.pop(), /Тестовая легенда/);
  now = Date.UTC(2026, 11, 20, 8);
  activity(1);
  await events.tick();
  assert.match(sent.pop(), /воскресный выпуск/);
  now += 4 * hour;
  activity(1);
  chat.userStats[1].firstSeen = Date.UTC(2025, 11, 20, 8);
  await events.tick();
  assert.match(sent.pop(), /годовщина/);
  storage.saveDebounced.flush();
  storage.saveProfilesDebounced.flush();
});
