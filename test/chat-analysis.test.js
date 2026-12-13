const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const { createRequire } = require('node:module');

function loadAiHarness({ timeoutCapMs } = {}) {
  const config = { geminiKeys: [], mainModel: 'writer', logicModel: 'logic', maxOutputTokens: 1000 };
  const prompts = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/core/prompts.js'), 'utf8'), {
    module: prompts,
    require: () => config,
  });
  const richPath = path.join(__dirname, '../src/utils/rich.js');
  const rich = { exports: {} };
  const requireRich = createRequire(richPath);
  vm.runInNewContext(fs.readFileSync(richPath, 'utf8'), {
    module: rich,
    require: name => name === '../config' ? config : requireRich(name),
  });
  const dependencies = {
    './quick-data': { quickData: async () => '' },
    '../utils/research-sources': { splitSourceAppendix: () => null },
    '@google/generative-ai': {},
    '../config': config,
    '../core/prompts': prompts.exports,
    axios: {},
    openai: {},
    '@tavily/core': {},
    './storage': { initGoogleStats() {}, resetStatsIfNeeded: () => false, incrementStat() {}, incrementGoogleStat() {} },
    '../utils/rich': rich.exports,
    './youtube': { isYouTubeUrl: () => false },
    './youtube-gemini': {},
    '../utils/content-policy': require('../src/utils/content-policy'),
    './research': {
      research: async () => null,
      evidenceContext: () => '',
      publicUrl: () => null,
      requestedUrls: () => [],
      sourceCoverageNote: () => '',
      answerAuditPrompt: () => '',
      shortResearchAnswer: () => '',
      conservativeAnswer: () => '',
      renderFoundSources: () => '',
      renderResearchImages: () => '',
      withoutResearchMedia: s => s,
      lookupAnswer: () => '',
      citedProviderSources: () => [],
      reviewShapeValid: () => false,
      REVIEW_TIMEOUT_MS: 40000,
    },
    '../utils/async': {
      withTimeout: (op, timeout, label) => require('../src/utils/async').withTimeout(
        op,
        timeoutCapMs == null ? timeout : Math.min(timeout, timeoutCapMs),
        label
      ),
    },
    '../utils/private-context': require('../src/utils/private-context'),
    '../utils/profile-evidence': require('../src/utils/profile-evidence'),
    '../utils/voice': {},
    '../utils/reminders': {},
  };
  const box = { exports: {} };
  const logs = [];
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/services/ai.js'), 'utf8'), {
    module: box,
    require: name => {
      assert.ok(Object.hasOwn(dependencies, name), name);
      return dependencies[name];
    },
    console: {
      log: (...a) => logs.push(a.join(' ')),
      error: (...a) => logs.push(a.join(' ')),
      warn: (...a) => logs.push(a.join(' ')),
    },
    Buffer,
    setTimeout,
    clearTimeout,
    AbortController,
  });
  return { ai: box.exports, prompts: prompts.exports, logs };
}

function loadStorageClass() {
  const box = { exports: {} };
  const storagePath = path.join(__dirname, '../src/services/storage.js');
  const requireStorage = createRequire(storagePath);
  const fakeDebounce = fn => {
    const wrapped = (...args) => fn(...args);
    wrapped.cancel = () => {};
    wrapped.flush = () => {};
    return wrapped;
  };
  vm.runInNewContext(fs.readFileSync(storagePath, 'utf8'), {
    module: box,
    exports: box.exports,
    __dirname: path.join(__dirname, '../src/services'),
    require: name => {
      if (name === 'lodash.debounce') return fakeDebounce;
      return requireStorage(name);
    },
    console: { log() {}, error() {}, warn() {} },
    process,
    Buffer,
    setInterval,
    clearInterval,
  });
  return box.exports.StorageService;
}

test('memory insights vary the focus, isolate source data and handle unavailable or invalid drafts', async () => {
  const { ai, logs } = loadAiHarness({ timeoutCapMs: 20 });
  const material = { sources: [{ text: 'Тестовая цитата из памяти' }] };
  const prompts = [];
  let draft = 'Какой занятный оборот!';
  ai.openai = { chat: { completions: { create: async (request, options) => {
    prompts.push(request.messages);
    assert.ok(require('../src/utils/private-context').isPrivateWork());
    assert.ok(options.timeout <= 15000);
    return { choices: [{ finish_reason: 'stop', message: { content: draft } }] };
  } } } };
  for (const turn of [0, 1]) assert.equal(await ai.generateMemoryInsight('passport', material, turn), draft);
  assert.notEqual(prompts[0][0].content, prompts[1][0].content);
  assert.doesNotMatch(prompts[0][0].content, /Тестовая цитата/);
  assert.deepEqual(JSON.parse(prompts[0][1].content[0].text), material);
  for (draft of ['НЕТ', '<b>HTML</b>', 'https://example.com', '@tester', 'x'.repeat(481)]) {
    assert.equal(await ai.generateMemoryInsight('passport', material), '');
  }
  ai.openai.chat.completions.create = () => new Promise(() => {});
  assert.equal(await ai.generateMemoryInsight('passport', material), '');
  assert.doesNotMatch(logs.join(' '), /Тестовая цитата/);
  ai.openai = null;
  assert.equal(await ai.generateMemoryInsight('passport', material), '');
});

test('profiles and chat analysis use calm engineering analyticsSystem while ordinary chat keeps Sych persona', async () => {
  const { ai } = loadAiHarness();
  const requests = [];
  ai.checkSearchNeeded = async () => ({ needsSearch: false });
  ai.openai = {
    chat: {
      completions: {
        create: async (request) => {
          requests.push(request);
          return { choices: [{ finish_reason: 'stop', message: { content: '### 📊 Аналитический разбор: Тест\n\nКороткая сводка.' } }] };
        },
      },
    },
  };

  await ai.getResponse([], { sender: 'Тест', text: 'Привет' }, null, undefined, '', null);
  assert.match(requests[0].messages[0].content, /Ты — Сыч, говорящая сова/);

  await ai.generateProfileDescription({
    userId: 1,
    relationship: 60,
    factEvidence: [{ userId: '1', messageId: '10', quote: 'Настраивал nf_conntrack на Linux.' }],
  }, '@dev');
  assert.match(requests[1].messages[0].content, /инженер и системный аналитик/);
  assert.doesNotMatch(requests[1].messages[0].content, /послать \(любя\)/);

  const report = await ai.generateChatAnalysis({
    chatName: 'Тестовый форум',
    trackedUsersCount: 12,
    topicsObserved: 3,
    chatProfile: { topic: 'Linux и сети', facts: '', style: 'technical' },
    coreMembers: [{ label: '@dev', messages: 25, firstSeen: '2026-10-01', lastSeen: '2026-12-08', relationship: 72, relationshipLabel: 'симпатия', attitude: '', quotes: ['Разбираю nf_conntrack'] }],
    recentMembers: [{ label: '@newbie', messages: 2, firstSeen: '2026-12-07', lastSeen: '2026-12-08', relationship: 50, relationshipLabel: 'нейтрально', attitude: '', quotes: [] }],
  }, [{ role: '@dev', text: 'Проверил патч для IPv6' }]);

  assert.match(report, /Аналитический разбор/);
  assert.match(requests[2].messages[0].content, /инженер и системный аналитик/);
  assert.match(requests[2].messages[1].content, /Коротко по делу/);
  assert.match(requests[2].messages[1].content, /nf_conntrack/);
  assert.match(requests[2].messages[1].content, /@newbie/);
});

test('chat analysis handles insufficient data, unavailable API and timeouts without leaking private input', async () => {
  const { ai, logs } = loadAiHarness({ timeoutCapMs: 10 });
  const empty = await ai.generateChatAnalysis({ chatName: 'Пустой', coreMembers: [], recentMembers: [] }, []);
  assert.match(empty, /мало накопленных реплик/);

  ai.openai = null;
  const offline = await ai.generateChatAnalysis({
    chatName: 'Чат',
    chatProfile: { topic: 'IT, сети и ИИ. <b>Текст</b>.' },
    coreMembers: [{ label: '@rand_core', messages: 5, quotes: ['SECRET_QUOTE'] }],
  }, []);
  assert.match(offline.html, /<h3>📊 Сводка чата/);
  assert.match(offline.html, /<li>@rand_core — 5<\/li>/);
  assert.match(offline.html, /IT, сети и ИИ\. &lt;b&gt;Текст&lt;\/b&gt;\.<\/p>/);
  assert.doesNotMatch(offline.html, /SECRET_QUOTE|\\|\.\./);
  assert.ok(logs.includes('[CHAT ANALYSIS] providers UNAVAILABLE'));
  assert.doesNotMatch(logs.join('\n'), /SECRET_QUOTE/);

  ai.openai = {
    chat: {
      completions: {
        create: () => new Promise(() => {}),
      },
    },
  };
  const timedOut = await ai.generateChatAnalysis({
    chatName: 'Чат',
    coreMembers: [{ label: '@dev', messages: 5, quotes: ['SECRET_TIMEOUT_QUOTE'] }],
  }, []);
  assert.match(timedOut.html, /Сводка чата/);
  assert.ok(logs.includes('[CHAT ANALYSIS] primary TIMEOUT'));
  assert.doesNotMatch(logs.join('\n'), /SECRET_TIMEOUT_QUOTE/);
});

test('chat analysis retries an incomplete primary response through Gemini and reports safe failure details', async () => {
  const { ai, logs } = loadAiHarness();
  const snapshot = { chatName: 'Чат', coreMembers: [{ label: '@dev', messages: 7, quotes: ['PRIVATE_QUOTE'] }] };
  ai.openai = { chat: { completions: { create: async () => ({
    choices: [{ finish_reason: 'length', message: { content: 'TRUNCATED_REPORT' } }],
  }) } } };
  ai.keys = ['TEST_KEY'];
  ai.nativeModel = { generateContent: async (request, options) => {
    assert.match(request.contents[0].parts[0].text, /PRIVATE_QUOTE/);
    assert.deepEqual(Array.from(request.tools), []);
    assert.ok(options.timeout <= 45000 && options.signal);
    return { response: { candidates: [{ finishReason: 'STOP' }], text: () => 'Полный разбор Gemini.' } };
  } };
  assert.equal(await ai.generateChatAnalysis(snapshot), 'Полный разбор Gemini.');
  assert.ok(logs.includes('[CHAT ANALYSIS] primary TOKEN_LIMIT'));
  assert.ok(!logs.includes('[CHAT ANALYSIS] LOCAL_SUMMARY'));

  ai.openai.chat.completions.create = async () => {
    throw Object.assign(new Error('SECRET_PROVIDER_RESPONSE'), { status: 429 });
  };
  ai.nativeModel.generateContent = async () => ({ response: { promptFeedback: { blockReason: 'SAFETY' } } });
  const report = await ai.generateChatAnalysis(snapshot);
  assert.match(report.html, /Сводка чата/);
  assert.match(report.html, /@dev.*7/);
  assert.ok(logs.includes('[CHAT ANALYSIS] primary API_ERROR httpStatus=429'));
  assert.ok(logs.includes('[CHAT ANALYSIS] native BLOCKED'));
  assert.ok(logs.includes('[CHAT ANALYSIS] LOCAL_SUMMARY'));
  assert.doesNotMatch(logs.join('\n'), /PRIVATE_QUOTE|TRUNCATED_REPORT|SECRET_PROVIDER_RESPONSE|TEST_KEY/);
});

test('chat analysis retries once with a smaller input after a truncated report', async () => {
  const { ai, logs } = loadAiHarness();
  const inputs = [];
  ai.openai = { chat: { completions: { create: async request => {
    inputs.push(request.messages[1].content);
    return inputs.length === 1
      ? { choices: [{ finish_reason: 'length' }] }
      : { choices: [{ finish_reason: 'stop', message: { content: 'Короткий разбор.' } }] };
  } } } };
  const coreMembers = Array.from({ length: 10 }, (_, i) => ({ label: `@member${i}`, messages: 20 - i, quotes: ['Про код'] }));
  assert.equal(await ai.generateChatAnalysis({ coreMembers }), 'Короткий разбор.');
  assert.equal(inputs.length, 2);
  assert.match(inputs[0], /@member9/);
  assert.doesNotMatch(inputs[1], /@member9/);
  assert.ok(logs.includes('[CHAT ANALYSIS] primary COMPACT_RETRY'));
});

test('storage tracks userStats, builds safe chat snapshot without legacy facts, and forgets userStats', async t => {
  const os = require('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sych-chat-analysis-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const StorageService = loadStorageClass();
  const storage = new StorageService({ dataDir: dir });
  storage.updateChatName(-1001, 'Инженерный чат');
  storage.trackUser(-1001, { id: 101, username: 'kernel_dev', first_name: 'Aid' }, { threadId: 7, now: 1700000000000 });
  storage.trackUser(-1001, { id: 101, username: 'kernel_dev', first_name: 'Aid' }, { threadId: 9, now: 1700003600000 });
  storage.trackUser(-1001, { id: 202, username: 'fresh_user', first_name: 'New' }, { threadId: 7, now: 1700007200000 });
  storage.profiles['-1001'] = {
    _chatName: 'Инженерный чат',
    '101': {
      relationship: 75,
      facts: 'SECRET_UNVERIFIED_LEGACY',
      factEvidence: [{ userId: '101', messageId: '50', quote: 'Фаззю драйверы Linux' }],
    },
  };

  const snapshot = storage.getChatAnalysisSnapshot(-1001);
  assert.equal(snapshot.chatName, 'Инженерный чат');
  assert.equal(snapshot.trackedUsersCount, 2);
  assert.equal(snapshot.topicsObserved, 2);
  assert.equal(snapshot.coreMembers[0].label, '@kernel_dev');
  assert.equal(snapshot.coreMembers[0].messages, 2);
  assert.deepEqual(snapshot.coreMembers[0].quotes, ['Фаззю драйверы Linux']);
  assert.doesNotMatch(JSON.stringify(snapshot), /SECRET_UNVERIFIED_LEGACY/);

  await storage.forgetUser(101, 'kernel_dev');
  assert.equal(storage.data.chats['-1001'].userStats['101'], undefined);
  const afterForget = storage.getChatAnalysisSnapshot(-1001);
  assert.equal(afterForget.trackedUsersCount, 1);
  assert.doesNotMatch(JSON.stringify(afterForget), /kernel_dev|Фаззю/);
});

test('prompts.analyzeBatch collects specialization/interests quotes alongside self-reports', () => {
  const { prompts } = loadAiHarness();
  const batchPrompt = prompts.analyzeBatch('["1"]', '[]', { topic: 'ИБ', style: 'technical' });
  assert.match(batchPrompt, /специализацию, технические интересы/);
  assert.match(batchPrompt, /дословную непрерывную цитату/);
});

test('logic routes group chat analysis requests without breaking direct chat, chat topic setup, or user profiles', async () => {
  const sent = [];
  const analysisCalls = [];
  const profileCalls = [];
  const topicCalls = [];
  const tracked = [];
  const storage = {
    isBanned: () => false,
    hasChat: () => true,
    updateChatName() {},
    trackUser: (...args) => tracked.push(args),
    isTopicMuted: () => false,
    isChatMuted: () => false,
    getProfile: () => ({ relationship: 50 }),
    getChatProfile: () => ({ topic: 'ИБ-форум', facts: '', style: 'technical' }),
    getChatAnalysisSnapshot: chatId => ({
      chatName: 'ИБ-форум',
      chatProfile: { topic: 'ИБ-форум', facts: '', style: 'technical' },
      trackedUsersCount: 5,
      topicsObserved: 2,
      coreMembers: [{ label: '@dev', messages: 10, quotes: ['Патчу ядро'] }],
      recentMembers: [],
      chatId,
    }),
    findProfileByQuery: (chatId, q) => (q === '@dev' ? { userId: '10', username: '@dev', relationship: 60 } : null),
    getUserInstruction: () => '',
    getProfilesForUsers: () => ({}),
    bulkUpdateProfiles: async () => {},
    updateChatProfile: (...args) => topicCalls.push(args),
    setChatTopic: (...args) => topicCalls.push(args),
  };
  const ai = {
    analyzeBatch: async () => ({}),
    analyzeChatProfile: async () => ({}),
    processManualChatDescription: async () => ({ topic: 'Кибербезопасность', facts: 'Тест', style: 'technical' }),
    generateChatAnalysis: async (snapshot, history) => {
      analysisCalls.push({ snapshot, history });
      if (analysisCalls.length === 2) return { html: '<h3>Сводка чата</h3><ul><li>@rand_core — 239</li></ul>' };
      return '### 📊 Аналитический разбор: ИБ-форум\n\n> ⚡ **Коротко по делу:** всё ок.';
    },
    generateProfileDescription: async (profile, targetName) => {
      profileCalls.push({ profile, targetName });
      return '### @dev\n\nПрофиль';
    },
    getResponse: async () => 'Обычный ответ',
    describeImage: async () => null,
  };
  const dependencies = {
    './ephemeral': require('../src/core/ephemeral'),
    '../services/publication': require('../src/services/publication'),
    '../services/storage': storage,
    '../services/ai': ai,
    '../config': { adminId: 999, botId: 888, contextSize: 30, triggerRegex: /(?<![а-яёa-z])(сыч|sych)(?![а-яёa-z])/i },
    axios: {},
    child_process: {},
    '../utils/rich': {
      sendRich: async (bot, chatId, content) => { sent.push({ chatId, content }); return { messageId: sent.length }; },
      escapeHtml: s => String(s),
      normalizeMd: s => s,
      quoteFallback: () => null,
      formatVoiceMessage: () => ({ html: '' }),
    },
    '../utils/privacy': require('../src/utils/privacy'),
    '../utils/profile-query': require('../src/utils/profile-query'),
    '../utils/help': require('../src/utils/help'),
    '../utils/commands': require('../src/utils/commands'),
    '../services/documents': { isOfficeDocument: () => false, isTextDocument: () => false },
    '../utils/reminders': require('../src/utils/reminders'),
    '../utils/feeding': require('../src/utils/feeding'),
    '../utils/conversation-followups': require('../src/utils/conversation-followups'),
    '../utils/auto-tldr': require('../src/utils/auto-tldr'),
  };
  const box = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/core/logic.js'), 'utf8'), {
    module: box,
    exports: box.exports,
    require: name => {
      assert.ok(Object.hasOwn(dependencies, name), name);
      return dependencies[name];
    },
    console: { log() {}, error() {}, warn() {} },
    setTimeout: (fn, ms) => ({ unref() {} }),
    clearTimeout() {},
    setInterval: () => ({ unref() {} }),
    clearInterval() {},
    Buffer,
  });
  const logic = box.exports;
  const bot = {
    getMe: async () => ({ id: 888, username: 'Sych_poibe_bot' }),
    sendChatAction: async () => {},
  };
  const groupMsg = (id, text, extra = {}) => ({
    message_id: id,
    date: Math.floor(Date.now() / 1000),
    chat: { id: -500, type: 'supergroup', title: 'ИБ-форум' },
    from: { id: 10, username: 'dev', first_name: 'Dev' },
    message_thread_id: 7,
    text,
    ...extra,
  });

  await logic.processMessage(bot, groupMsg(1, 'Сыч, разбор чата'));
  assert.equal(analysisCalls.length, 1);
  assert.equal(tracked[0][2].threadId, 7);
  assert.match(sent.at(-1).content.markdown, /Аналитический разбор/);

  await logic.processMessage(bot, groupMsg(2, '/analysis@Sych_poibe_bot'));
  assert.equal(analysisCalls.length, 2);
  assert.equal(sent.at(-1).content.html, '<h3>Сводка чата</h3><ul><li>@rand_core — 239</li></ul>');
  assert.equal(sent.at(-1).content.markdown, undefined);

  await logic.processMessage(bot, groupMsg(3, 'Сыч расскажи про @dev'));
  assert.equal(analysisCalls.length, 2);
  assert.equal(profileCalls.length, 1);

  await logic.processMessage(bot, groupMsg(4, 'Сыч, этот чат про инфобез и сети'));
  assert.equal(analysisCalls.length, 2);
  assert.equal(topicCalls.length, 1);

  await logic.processMessage(bot, {
    message_id: 5,
    date: Math.floor(Date.now() / 1000),
    chat: { id: 10, type: 'private' },
    from: { id: 10, username: 'dev', first_name: 'Dev' },
    text: 'Сыч, разбор чата',
  }, { directChat: true });
  assert.equal(analysisCalls.length, 2, 'direct private chat must not run group chat analysis');
});

test('resume retries truncated, empty and oversized drafts without logging participant text', async () => {
  for (const [finish_reason, content, code] of [['length', 'обрыв', 'TOKEN_LIMIT'], ['stop', '', 'EMPTY'], ['stop', 'я'.repeat(2100), 'TOO_LONG']]) {
    const { ai, logs } = loadAiHarness();
    const calls = [];
    ai.openai = { chat: { completions: { create: async request => {
      calls.push(request);
      const choice = calls.length === 1 ? { finish_reason, message: { content } }
        : { finish_reason: 'stop', message: { content: 'Навыки — SQL' } };
      return { choices: [choice] };
    } } } };
    const result = await ai.generateDossierGenre('шуточное резюме', { notes: [], quotes: ['Тестовая цитата'] });
    assert.equal(result, 'Навыки — SQL');
    assert.equal(calls.length, 2);
    assert.match(calls[1].messages[1].content, /до 600/);
    assert.match(logs.join(' '), new RegExp(code));
    assert.doesNotMatch(logs.join(' '), /Тестовая цитата/);
  }
});
