const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const OFFSET = 5 * HOUR;
const CATEGORIES = ['голод', 'гнездо', 'подарки', 'истории', 'разговоры', 'достижения', 'экспедиции', 'газета', 'годовщины'];
const dayOf = time => Math.floor((time + OFFSET) / DAY);
const localDate = time => new Date(time + OFFSET);
const daylight = time => localDate(time).getUTCHours() >= 9;

function recordActivity(stats, now, topic, messageId) {
  const day = dayOf(now);
  const recent = stats.activity || {};
  if (recent.messageId >= messageId) return;
  const days = Object.fromEntries(Object.entries(recent.days || {}).filter(([key]) => Number(key) >= day - 6));
  days[day] = (days[day] || 0) + 1;
  stats.activity = { at: now, topic, messageId, days };
}

function selectEvent(chatId, chat, storage, now, random) {
  const state = chat.events || {};
  const day = dayOf(now);
  if (!daylight(now) || state.enabled === false || storage.isChatMuted(chatId)
    || (state.day === day && state.count >= 2) || now - (state.lastAt || 0) < 4 * HOUR) return;
  const allowed = category => !state.disabled?.includes(category);
  const users = Object.entries(chat.userStats || {}).filter(([id, stats]) => stats?.activity
    && !storage.isBanned(id, chatId) && !storage.isTopicMuted(chatId, stats.activity.topic));
  const recent = users.filter(([, stats]) => now - stats.activity.at <= 6 * HOUR)
    .sort((a, b) => b[1].activity.at - a[1].activity.at);
  if (!recent.length) return;
  const latest = recent[0][1].activity;
  const topic = Object.hasOwn(state, 'topic') ? state.topic : latest.topic;
  if (storage.isTopicMuted(chatId, topic)) return;
  const options = [];
  const add = (category, variants, priority = false) => {
    if (!allowed(category) || state.sent?.[category] === day) return;
    const variant = ((state.rotation?.[category] || 0) % variants.length);
    options.push({ category, ...variants[variant], topic, priority });
  };
  const date = localDate(now);
  if (date.getUTCDay() === 0 && date.getUTCHours() >= 12 && allowed('газета')) {
    const week = users.map(([, stats]) => Object.entries(stats.activity.days)
      .filter(([key]) => Number(key) >= day - 6).reduce((sum, [, count]) => sum + count, 0)).filter(Boolean);
    if (week.length >= 2) {
      const total = week.reduce((sum, count) => sum + count, 0);
      add('газета', [{ text: '📰 Сычевская правда · воскресный выпуск\nЗа последние семь календарных дней я заметил '
        + total + ' сообщений. Участников в подсчёте — ' + week.length + '. Самый разговорчивый автор оставил '
        + Math.max(...week) + '.\nРедакция собирает цитату недели. Что вы до сих пор вспоминаете со смехом?' }], true);
    }
  }
  for (const [id, stats] of users) {
    const first = localDate(stats.firstSeen);
    const years = date.getUTCFullYear() - first.getUTCFullYear();
    if (years > 0 && first.getUTCMonth() === date.getUTCMonth() && first.getUTCDate() === date.getUTCDate()) {
      add('годовщины', [{ author: id, text: '🎂 ' + (chat.users[id] || 'Участник') + ', сегодня годовщина! Впервые заметил тебя здесь '
        + first.toISOString().slice(0, 10) + '. Что с тех пор успело стать местной легендой?' }], true);
      break;
    }
  }
  const kitchen = chat.kitchen;
  if (kitchen && kitchen.energy - (now - kitchen.at) / HOUR * 5 < 15) {
    add('голод', [
      { text: '🦉 Проверил холодильник. Даже лампочка ушла на обед. Кто принесёт завтрак? Напиши «Сыч, покормить».' },
      { text: '🦉 Живот урчит так, что соседи приняли меня за трактор. Загляните в «Сыч, меню».' },
    ]);
  }
  const active = recent.filter(([, stats]) => now - stats.activity.at <= HOUR);
  if (active.length >= 3) {
    add('экспедиции', [
      { text: '🗺 Собираю экспедицию за пропавшей поварёшкой. Куда идём?', choices: ['В лес с фонариком', 'На кухню к еноту', 'Сначала пообедаем'] },
      { text: '🗺 За шкафом нашли ход в подземную библиотеку. Что берём с собой?', choices: ['Верёвку', 'Читательский билет', 'Кота-проводника'] },
    ]);
  }
  if (now - latest.at >= 45 * MINUTE) {
    add('разговоры', [
      { text: '🦉 Какая ваша покупка оказалась настолько удачной, что вы теперь советуете её всем?' },
      { text: '🦉 Что вы однажды автоматизировали за три дня, чтобы экономить по десять секунд?' },
      { text: '🦉 Если бы у этого чата был музей, что бы вы поставили у входа?' },
    ]);
  }
  const milestone = recent.find(([, stats]) => stats.messages >= 100 && !stats.voiceBadge);
  if (milestone) add('достижения', [{ author: milestone[0],
    text: '🏅 ' + (chat.users[milestone[0]] || 'Участник') + ' преодолел отметку в сто сообщений! Присваиваю звание «Свой голос на ветке».' }]);
  for (const [id] of recent) {
    const notes = storage.profiles?.[chatId]?.[id]?.participantNotes;
    const legend = Array.isArray(notes) && notes.find(item => item.kind === 'легенда' && item.sourceMessageId
      && now - item.date * 1000 >= 7 * DAY && item.sourceMessageId !== state.lastLegend);
    if (legend) {
      add('истории', [{ author: id, legend, text: '🦉 Из архива наших легенд. Кто помнит, чем это закончилось?\n«'
        + legend.text.slice(0, 200) + '»' }]);
      break;
    }
  }
  add('гнездо', [
    { text: '🪹 Енот в гнезде называет себя новым администратором. Что делаем?', choices: ['Дать испытательный срок', 'Проверить резюме', 'Обменять на сыр'] },
    { text: '🪹 На крыше вырос огромный гриб. Как распорядимся?', choices: ['Откроем кафе', 'Сделаем зонтик', 'Сдадим в аренду'] },
    { text: '🪹 Из старого радио доносится голос из будущего. Что спросить?', choices: ['Курс семечек', 'Когда выходные?', 'Кто съел сыр?'] },
  ]);
  add('подарки', [{ gift: true, text: '🎁 Нашёл мешочек перьев! Первые трое, кто напишет «Сыч, забираю» в этой теме за 30 минут, получат по 2 пера.' }]);
  const priority = options.filter(option => option.priority);
  const fresh = options.filter(option => !state.recent?.includes(option.category));
  const pool = priority.length ? priority : fresh.length ? fresh : options;
  if (!pool.length || (!priority.length && random() >= 0.08)) return;
  return pool[Math.floor(random() * pool.length)];
}

async function eventText(event, ai, turn) {
  if (!ai?.generateMemoryInsight) return event.text;
  const question = Boolean(event.choices) || event.category === 'разговоры';
  // Keep the published legend, but never send a member's name, profile or other chat history.
  const subject = event.author && !event.legend ? event.category : event.text;
  try {
    const line = await ai.generateMemoryInsight(question ? 'question' : 'event',
      { category: event.category, subject, choices: event.choices }, turn);
    if (!line) return event.text;
    if (question) return line.endsWith('?') && line.length <= 180 ? line : event.text;
    return event.text + '\n' + line;
  } catch {
    return event.text;
  }
}

function createGroupEvents(bot, storage, adminId, { clock = Date.now, random = Math.random, ai } = {}) {
  let running = false;
  async function tick() {
    if (running) return;
    running = true;
    try {
      for (const [key, chat] of Object.entries(storage.data.chats)) {
        const chatId = Number(key);
        if (!(chatId < 0)) continue;
        try {
          const previous = chat.events;
          const event = selectEvent(chatId, chat, storage, clock(), random);
          if (!event) continue;
          await bot.requireGroupAccess(chatId);
          const current = () => chat.events === previous && !storage.isTopicMuted(chatId, event.topic)
            && !storage.isChatMuted(chatId) && (!event.author || (chat.userStats[event.author] && !storage.isBanned(event.author, chatId)))
            && (!event.legend || storage.profiles?.[chatId]?.[event.author]?.participantNotes?.includes(event.legend));
          if (!current()) continue;
          const text = await eventText(event, ai, previous?.rotation?.[event.category] || 0);
          const now = clock();
          const day = dayOf(now);
          if (!current() || !daylight(now)) continue;
          const state = previous || {};
          const category = event.category;
          const next = {
            ...state, day, lastAt: now, count: state.day === day ? state.count + 1 : 1,
            sent: { ...state.sent, [category]: day },
            rotation: { ...state.rotation, [category]: (state.rotation?.[category] || 0) + 1 },
            recent: [category, ...(state.recent || [])].slice(0, 3),
            gift: event.gift ? { at: now, topic: event.topic, left: 3 } : null,
          };
          if (event.legend) next.lastLegend = event.legend.sourceMessageId;
          // Reserve before delivery. An ambiguous Telegram timeout must not replay the event.
          const award = category === 'достижения' ? { id: event.author,
            stats: { ...chat.userStats[event.author], voiceBadge: true } } : undefined;
          storage.commitGroupEvent(chatId, next, award);
          const form = event.topic ? { message_thread_id: event.topic } : {};
          if (event.choices) await bot.sendPoll(chatId, text, event.choices.map(text => ({ text })), form);
          else await bot.sendMessage(chatId, text, form);
          console.log('[GROUP EVENT] SENT ' + category);
        } catch { console.warn('[GROUP EVENT] SKIPPED_OR_UNCONFIRMED'); }
      }
    } finally { running = false; }
  }

  async function handle(msg) {
    if (!['group', 'supergroup'].includes(msg.chat.type) || msg.from?.is_bot || !msg.from?.id || msg.sender_chat
      || msg.business_connection_id || msg.ephemeral_message_id !== undefined || msg.reply_to_message?.ephemeral_message_id !== undefined) return false;
    const request = msg.text?.trim().toLowerCase().match(/^сыч[,\s]+(события|забираю)(?:\s+(.+))?[.!?]*$/u);
    if (!request) return false;
    if (request[1] === 'забираю' && request[2]) return false;
    const chatId = msg.chat.id;
    const userId = msg.from.id;
    const topic = msg.is_topic_message ? msg.message_thread_id : null;
    if (msg.forward_origin || msg.forward_from || msg.forward_from_chat || msg.forward_sender_name
      || storage.isBanned(userId, chatId) || storage.isTopicMuted(chatId, topic)) return true;
    const reply = text => bot.sendMessage(chatId, text, topic ? { message_thread_id: topic } : {});
    const chat = storage.getChat(chatId);
    const action = request[2]?.replace(/[.!?]+$/u, '').trim();
    if (request[1] === 'забираю') {
      const gift = chat.events?.gift;
      if (!gift || chat.events.enabled === false || gift.topic !== topic || clock() >= gift.at + 30 * MINUTE || !gift.left) {
        await reply('Сейчас в этой теме нет подарка.');
      } else if (chat.userStats[userId]?.lastGift === gift.at) {
        await reply('Ты уже забрал свои перья.');
      } else {
        storage.trackUser(chatId, msg.from, { threadId: topic });
        const stats = chat.userStats[userId];
        const cook = stats.cook || { feathers: 0 };
        storage.commitGroupEvent(chatId, { ...chat.events, gift: { ...gift, left: gift.left - 1 } },
          { id: userId, stats: { ...stats, lastGift: gift.at, cook: { ...cook, feathers: cook.feathers + 2 } } });
        await reply('🪶 Два пера твои! Осталось подарков — ' + (gift.left - 1) + '.');
      }
      return true;
    }
    if (action && userId !== adminId) {
      const member = await bot.getChatMember(chatId, userId);
      if (!['creator', 'administrator'].includes(member.status)) {
        await reply('Настройки событий меняют администраторы группы.');
        return true;
      }
    }
    const next = { ...chat.events };
    if (action === 'включить' || action === 'выключить') next.enabled = action === 'включить';
    else if (action === 'сюда') next.topic = topic;
    else if (action === 'авто') delete next.topic;
    else if (action) {
      const toggle = action.match(/^(.+) (вкл|выкл)$/u);
      if (!toggle || !CATEGORIES.includes(toggle[1])) {
        await reply('Категории — ' + CATEGORIES.join(', ') + '. Пример команды «Сыч, события голод выкл».');
        return true;
      }
      const disabled = new Set(next.disabled);
      if (toggle[2] === 'вкл') disabled.delete(toggle[1]);
      else disabled.add(toggle[1]);
      next.disabled = [...disabled];
    }
    if (action) {
      if (next.enabled === false || next.disabled?.includes('подарки')) next.gift = null;
      storage.commitGroupEvent(chatId, next);
    }
    const destination = !Object.hasOwn(next, 'topic') ? 'активная тема' : next.topic ? 'тема №' + next.topic : 'общая тема';
    await reply('🦉 События ' + (next.enabled === false ? 'выключены' : 'включены') + ' · ' + destination
      + '\nДо двух в день, с 09:00 до полуночи (UTC+5).\nВключённые категории — '
      + (CATEGORIES.filter(label => !next.disabled?.includes(label)).join(', ') || 'нет') + '.');
    return true;
  }
  return { tick, handle };
}

module.exports = { createGroupEvents, recordActivity };
