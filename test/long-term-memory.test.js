const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, after } = require('node:test');
const memory = require('../src/services/long-term-memory');
const { profileContext, validateProfileUpdates } = require('../src/utils/profile-evidence');
const { parseMemoryCommand, formatMemory } = require('../src/utils/participant-memory');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sych-long-term-'));
const prior = process.env.SYCH_DATA_DIR;
process.env.SYCH_DATA_DIR = root;
const { StorageService } = require('../src/services/storage');
if (prior == null) delete process.env.SYCH_DATA_DIR;
else process.env.SYCH_DATA_DIR = prior;
after(() => fs.rmSync(root, { force: true, recursive: true }));

const chat = { id: -100999, type: 'supergroup' };
const now = Date.now();
function setup(t) {
  const dataDir = fs.mkdtempSync(path.join(root, 'db-'));
  const storage = new StorageService({ dataDir, clock: () => new Date(now) });
  t.after(() => storage.forceSave());
  const command = (text, id = 10, reply) => storage.controlMemory(chat, 42,
    parseMemoryCommand('Сыч, ' + text), id, reply);
  const profile = () => storage.getProfile(chat.id, 42);
  const save = (...facts) => storage.bulkUpdateProfiles(chat.id, { 42: { factEvidence: facts } });
  return { storage, command, profile, save, dataDir };
}

function fact(id, quote = 'Планирую купить машину', topic = 'машина', kind = 'plan', change = 'new') {
  return { userId: '42', messageId: String(id), quote, date: Math.floor(now / 1000),
    publicGroup: true, memory: { kind, topic, change } };
}

test('old profiles survive opt-in, restart and opt-out, including queued updates', async t => {
  const { storage, profile, command, save, dataDir } = setup(t);
  storage.profiles[chat.id] = { 42: { facts: 'legacy', relationship: 81 } };
  await save(fact(9));
  assert.equal(profile().longTermMemory, undefined);
  assert.equal(profile().factEvidence[0].memory, undefined);
  command('запоминай меня');
  await save(fact(8), fact(11), { ...fact(12), publicGroup: false }, { ...fact(13), userId: '17' });
  assert.equal(profile().longTermMemory.items.length, 1);
  assert.equal(profile().factEvidence.length, 1);
  assert.equal(storage.getProfile(-200, 42).longTermMemory, undefined);
  assert.equal(storage.getProfile(chat.id, 43).longTermMemory, undefined);
  storage.forceSave();
  const saved = new StorageService({ dataDir }).getProfile(chat.id, 42);
  assert.equal(saved.relationship, 81);
  assert.equal(saved.facts, 'legacy');
  assert.equal(saved.longTermMemory.items[0].messageId, 11);
  const pending = save(fact(14, 'Люблю шахматы', 'шахматы', 'interest'));
  command('не запоминай меня', 15);
  await pending;
  assert.equal(profile().longTermMemory.items.length, 1);
  assert.deepEqual(memory.relevant(profile(), 'машина'), []);
  command('запоминай меня', 16);
  await save(fact(14));
  assert.equal(profile().longTermMemory.items[0].messageId, 11);
});

test('plan becomes event, duplicate delivery does not boost confidence, snapshots forget the entire chain', async t => {
  const { storage, command, profile, save } = setup(t);
  command('включи автозапоминание');
  await save(fact(11), fact(11));
  assert.equal(profile().longTermMemory.items[0].confidence, 0.8);
  const snapshot = storage.backupNow();
  await save(fact(12), fact(13, 'Я купил машину', 'машина', 'plan', 'complete'));
  const [event] = profile().longTermMemory.items;
  assert.equal(event.kind, 'event');
  assert.deepEqual(event.sourceMessageIds, [11,12,13]);
  assert.equal(event.confidence, 0.8);
  assert.match(command('почему ты так решил #13?'), /t.me\/c\/999\/13/);
  assert.match(command('забудь про машину'), /Убрал/);
  await save(fact(13), fact(11));
  assert.deepEqual(profile().longTermMemory.items, []);
  assert.doesNotMatch(fs.readFileSync(path.join(snapshot, 'profiles.json'), 'utf8'), /купить машину/);
});

test('bounded relevant prompt, expiration and explicit correction take priority', async t => {
  const { command, profile, save, storage } = setup(t);
  command('запоминай меня');
  await save(fact(11), fact(12), fact(13, 'Я люблю шахматы', 'шахматы', 'interest'),
    { ...fact(14, 'Сейчас на даче', 'дача', 'temporary'), date: now - 8 * 86400000 });
  assert.equal(profile().longTermMemory.items.length, 2);
  assert.equal(profile().longTermMemory.items[0].confidence, 0.95);
  const ctx = profileContext(profile(), 'Какую машину выбрать?');
  assert.match(ctx, /Планирую купить/);
  assert.doesNotMatch(ctx, /шахматы|даче/);
  assert.deepEqual(memory.relevant(profile(), 'Сколько времени?'), []);
  const report = formatMemory({ name: 'A', profile: profile() }, chat, { page: 1, own: true, escapeHtml: x => x });
  assert.match(report.html, /План · авто 95%/);
  assert.match(command('ты неправильно запомнил #12: Машина уже продана', 15), /ручная/);
  assert.equal(profile().participantNotes[0].text, 'Машина уже продана');
  await save(fact(16));
  assert.deepEqual(memory.relevant(profile(), 'машина'), []);
  assert.match(command('это уже неактуально', 17, 16), /Убрал/);
  storage.clock = () => new Date(now + 366 * 86400000);
  storage.backupNow();
  assert.equal(profile().longTermMemory.items.length, 0);
  assert.equal(profile().participantNotes.length, 1);
});

test('only an exact authored quote with eligible metadata may enter automatic memory', () => {
  function extract(text, overrides = {}, quote = text) {
    const source = { userId: 42, messageId: 12, autoMemory: true, text, ...overrides };
    return validateProfileUpdates({ 42: { evidence: [{ messageId: 12, quote, kind: 'interest',
      topic: 'шахматы', change: 'new' }] } }, [source])[42]?.factEvidence?.[0]?.memory;
  }
  assert.ok(extract('Я люблю шахматы'));
  for (const invalid of [{ isForwarded: true }, { userId: 15 }, { autoMemory: false }]) {
    assert.equal(extract('Я люблю шахматы', invalid), undefined);
  }
  assert.equal(extract('Я люблю шахматы', {}, 'Я люблю шашки'), undefined);
  for (const text of ['Мой пароль 12345', 'Я люблю шахматы, шучу', 'Моя карта 1234 5678 9012 3456']) {
    assert.equal(extract(text), undefined);
  }
});

test('configured limits, ambiguity, manual deletion and full erasure', async t => {
  const { storage, profile, command, save } = setup(t);
  storage.memoryOptions = { limit: 2, days: { plan: 1 } };
  command('запоминай меня');
  await save(fact(11), fact(12, 'Покупаю машину маме', 'вторая машина'), fact(13, 'Куплю машину себе'));
  assert.match(command('забудь про машину'), /несколько/);
  assert.equal(memory.active(profile(), now + 86400001).length, 0);
  assert.equal(storage.forgetParticipantEntry(chat.id, 42, 12), true);
  assert.equal(profile().longTermMemory.items.length, 1);
  const backup = storage.backupNow();
  await storage.forgetUser(42);
  assert.equal(profile().longTermMemory, undefined);
  assert.doesNotMatch(fs.readFileSync(path.join(backup, 'profiles.json'), 'utf8'), /longTermMemory/);
});

test('topic retrieval links graphics settings to the GPU and caps the prompt at four quotes', async t => {
  const { command, profile, save } = setup(t);
  command('запоминай меня');
  await save(fact(11, 'У меня RTX 5080', 'видеокарта', 'event'));
  const ids = [];
  assert.match(profileContext(profile(), 'Какие настройки графики поставить?', selected => ids.push(...selected)), /RTX 5080/);
  assert.deepEqual(ids, [11]);
  await save(...Array.from({ length: 5 }, (_, i) => fact(12 + i, 'Я работаю над проектом ' + i, 'проект ' + i, 'project')));
  assert.equal(memory.relevant(profile(), 'проект').length, 4);
  assert.doesNotMatch(profileContext(profile(), 'проект'), /RTX/);
});

test('outdated accepts the same history IDs as forget, including old string IDs and linked notes', t => {
  const { storage, command, profile } = setup(t);
  storage.profiles[chat.id] = { 42: {
    factEvidence: [{ userId: '42', messageId: '33994', publicGroup: true, quote: 'Прежняя реплика' }],
    participantNotes: [
      { messageId: 33995, kind: 'проект', text: 'Прежняя заметка' },
      { messageId: 33997, sourceMessageId: 33996, kind: 'легенда', text: 'Прежняя легенда' },
    ],
    relationship: 65, relationshipHistory: [{ messageId: 33998, delta: 1, after: 65 }],
  } };
  const snapshot = storage.backupNow();
  assert.match(command('это уже неактуально #33994'), /Убрал.*#33994/);
  assert.deepEqual(profile().factEvidence, []);
  assert.equal(profile().participantNotes.length, 2);
  assert.match(command('это уже неактуально #33995'), /Убрал.*#33995/);
  assert.match(command('это уже неактуально', 34000, 33996), /Убрал/);
  assert.deepEqual(profile().participantNotes, []);
  assert.match(command('это уже неактуально #33998'), /Убрал/);
  assert.equal(profile().relationship, 65);
  assert.deepEqual(profile().relationshipHistory, []);
  assert.doesNotMatch(fs.readFileSync(path.join(snapshot, 'profiles.json'), 'utf8'), /Прежняя/);
});

test('outdated distinguishes missing, unknown, foreign and already deleted IDs', async t => {
  const { storage, command, save, profile } = setup(t);
  command('запоминай меня');
  await save(fact(33994));
  const other = parseMemoryCommand('Сыч, это уже неактуально #33994');
  assert.match(storage.controlMemory(chat, 77, other, 34000), /Не нашёл.*#33994/);
  assert.match(storage.controlMemory({ id: -200 }, 42, other, 34000), /Не нашёл.*#33994/);
  assert.match(command('это уже неактуально'), /Укажи номер/);
  assert.match(command('это уже неактуально #99999'), /Не нашёл.*#99999/);
  assert.equal(profile().longTermMemory.items.length, 1);
  assert.match(command('это уже неактуально #33994'), /Убрал/);
  assert.match(command('это уже неактуально #33994'), /уже удалена/);
});
