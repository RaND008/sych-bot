const HOUR = 3600000;
const DAY = 24 * HOUR;
const COOLDOWN = HOUR / 2;
const DAILY_LIMIT = 3;

const FOODS = {
  cheese: ['🧀 Сыр', 'сыр|сыром|сыра|сырок', 'Дырки оставил вам. Делите поровну.'],
  apple: ['🍎 Яблоко', 'яблоко|яблоком|яблочко', 'Хрустнул так, что в соседней ветке проснулись.'],
  fish: ['🐟 Рыба', 'рыба|рыбу|рыбой|рыбка|рыбку|рыбкой', 'У рыбы был вопрос. Я успел первым.'],
  bread: ['🍞 Хлеб', 'хлеб|хлебом|хлеба|батон|батоном', 'Крошки стряхнул в клавиатуру. Там уже целый батон.'],
  egg: ['🥚 Яйцо', 'яйцо|яйцом|яичко', 'Происхождение завтрака обсуждать отказываюсь.'],
  mushroom: ['🍄 Гриб', 'гриб|грибом|грибы|грибами', 'Шляпка села идеально. Ножку съел.'],
  honey: ['🍯 Мёд', 'мед|медом|меда|меду', 'Клюв слипся. Наслаждайтесь тишиной.'],
};
const RECIPES = [
  ['Завтрак дежурного', ['bread', 'egg', 'cheese'], 'Съел будильник вместе с бутербродом. Завтра проснёмся по запаху.'],
  ['Лесная пицца', ['bread', 'mushroom', 'cheese'], 'Разрезал на восемь частей. Семь спрятал, восьмую охраняю.'],
  ['Северная уха', ['fish', 'egg', 'mushroom'], 'Соседний филин приплыл за рецептом прямо в кастрюле.'],
  ['Шарлотка на ветке', ['apple', 'egg', 'honey'], 'Задул свечу крылом. Ветка теперь в сахарной пудре.'],
  ['Пирог рыбака', ['fish', 'bread', 'egg'], 'За корочку пришлось торговаться с котом. Теперь я должен ему вторник.'],
  ['Полночный тост', ['apple', 'bread', 'honey'], 'Повесил табличку «Закрыто». За дверью тихо хрустят ещё три совы.'],
  ['Сырная луна', ['cheese', 'apple', 'honey'], 'Откусил с краю. Если спросят, это обычная смена фаз.'],
];

function parseFeeding(text) {
  const request = text.trim().toLowerCase().replace(/ё/g, 'е').replace(/[.!?]+$/u, '').trim();
  if (/^покормить сыча$/u.test(request)) return { action: 'feed' };
  const addressed = request.match(/^сыч[\s,]+(.+)$/u)?.[1];
  if (!addressed) return null;
  if (['меню', 'что ты ешь', 'чем тебя покормить'].includes(addressed)) return { action: 'menu' };
  if (['ты голоден', 'сытость', 'гнездо', 'как там гнездо'].includes(addressed)) return { action: 'status' };
  if (['книга рецептов', 'рецепты'].includes(addressed)) return { action: 'book' };
  const feeding = addressed.match(/^(?:покормить(?: тебя| сыча)?|кормлю(?: тебя)?|угощаю(?: тебя)?|держи|съешь|кушай)(?:[\s,:]+(.+))?$/u);
  if (!feeding) return null;
  const item = feeding[1];
  if (!item) return addressed.startsWith('покормить') ? { action: 'feed' } : null;
  const food = Object.keys(FOODS).find(key => FOODS[key][0].split(' ')[0] === item
    || FOODS[key][1].split('|').includes(item));
  if (food) return { action: 'feed', food };
  return /^(покормить|кормлю|угощаю)/u.test(addressed) ? { action: 'unknown' } : null;
}

function cookTitle(feathers) {
  if (feathers >= 60) return 'Шеф дупла';
  if (feathers >= 25) return 'Мастер полночных закусок';
  if (feathers >= 8) return 'Повар на ветке';
  return 'Поварёнок';
}

function feedingTurn(chat, command, { chatId, userId, messageId, now }) {
  // A group shares one kitchen. Personal state follows userStats through forget and backups.
  const day = Math.floor((now + 5 * HOUR) / DAY);
  const index = (day + Math.abs(Number(chatId)) % RECIPES.length) % RECIPES.length;
  const [dish, ingredients, story] = RECIPES[index];
  const last = chat.kitchen || {};
  const sameDay = day === last.day;
  const kitchen = {
    day, energy: Math.max(0, (last.energy ?? 45) - Math.max(0, now - (last.at ?? now)) / HOUR * 5),
    at: now, dishes: last.dishes || {}, completed: sameDay && last.completed,
  };
  const previous = chat.userStats[userId]?.cook || {};
  const cook = {
    day, feathers: previous.feathers || 0, lastId: previous.lastId, lastAt: previous.lastAt,
    meals: previous.day === day ? previous.meals : 0,
    contributions: previous.day === day ? [...previous.contributions] : [],
  };
  const contributors = Object.entries(chat.userStats).filter(([, stats]) =>
    stats?.cook?.day === day && stats.cook.contributions.length);
  const supplied = new Set(contributors.flatMap(([, stats]) => stats.cook.contributions));
  const missing = ingredients.filter(key => !supplied.has(key));
  const favourite = ingredients[day % 3];
  const dishLine = () => kitchen.completed ? `✅ Сегодня приготовили «${dish}»`
    : `🍽 <b>${dish}</b><br/>` + ingredients.map(key => (supplied.has(key) ? '✅ ' : '') + FOODS[key][0]).join(' · ')
      + '<br/>Три продукта, минимум двое поваров. Смена в 00:00 (UTC+5).';
  const status = () => {
    const value = Math.min(100, Math.ceil(kitchen.energy));
    const mood = value === 0 ? 'Проверяю холодильник каждые две минуты.' : value < 35 ? 'Клюв наготове!'
      : value < 75 ? 'Бодр и готов к добавке.' : 'Сижу на ветке. Ветка прогнулась.';
    const filled = Math.round(value / 10);
    const reserve = Math.max(0, Math.ceil(kitchen.energy - 100));
    return `<p>🦉 ${mood}<br/>${'▰'.repeat(filled)}${'▱'.repeat(10 - filled)} ${value}/100`
      + (reserve ? ` · запас ${reserve}/50` : '') + '</p>';
  };
  const personal = () => `<p>🪶 ${cookTitle(cook.feathers)} · перьев ${cook.feathers} · порций осталось ${DAILY_LIMIT - cook.meals}</p>`;
  const kitchenSources = food => [{
    kind: food ? 'Угощение' : 'Гнездо',
    text: [food && FOODS[food][0], 'Блюдо дня — ' + dish, kitchen.completed ? 'Готово' : 'Готовим',
      'Сытость — ' + Math.min(100, Math.ceil(kitchen.energy)), 'Открыто рецептов — ' + Object.keys(kitchen.dishes).length]
      .filter(Boolean).join('. '),
  }];
  if (command.action === 'book') {
    const pages = RECIPES.map(([name, products, tale], i) => kitchen.dishes[i]
      ? `<li><b>${name}</b> ×${kitchen.dishes[i]}<br/>${products.map(key => FOODS[key][0]).join(' · ')}<br/>${tale}</li>`
      : `<li>🔒 ${name}</li>`);
    const count = Object.keys(kitchen.dishes).length;
    const trophy = count === RECIPES.length ? '<p>🏆 Золотая поварёшка · собраны все рецепты!</p>' : '';
    return { html: `<h3>📖 Рецепты гнезда · ${count}/${RECIPES.length}</h3>${trophy}<ul>${pages.join('')}</ul>`,
      sources: count ? kitchenSources() : [] };
  }
  if (command.action !== 'feed') {
    const menu = command.action !== 'status' ? '<p>' + Object.values(FOODS).map(([label]) => label).join(' · ') + '</p>' : '';
    const intro = command.action === 'unknown' ? '<p>Такого в меню пока нет. Вот что я ем.</p>' : '';
    return { sources: command.action === 'unknown' ? [] : kitchenSources(),
      html: intro + status() + menu + `<p>${dishLine()}</p><p>❤️ Сегодня люблю ${FOODS[favourite][0]}. Любимое даёт дополнительное перо.</p>`
      + personal() + '<p>«Сыч, кормлю сыром» или «Сыч, покормить» для автовыбора. Между порциями 30 минут.</p>' };
  }
  if (messageId <= previous.lastId) return { duplicate: true };
  if (cook.meals >= DAILY_LIMIT) return { html: '<p>Три порции уже принял. Жду тебя после полуночи (UTC+5).</p>' };
  const wait = (previous.lastAt || 0) + COOLDOWN - now;
  if (previous.lastAt && wait > 0) return { html: `<p>Ещё жую. Следующая порция через ${Math.ceil(wait / 60000)} мин.</p>` };
  const food = command.food || missing[0] || favourite;
  const contributes = !kitchen.completed && missing.includes(food);
  if (contributes && cook.contributions.length === 2) {
    return { html: '<p>Последний ингредиент пусть принесёт другой повар. Позови кого-нибудь на кухню!</p>' };
  }
  if (!contributes && kitchen.energy > 135) {
    const minutes = Math.ceil((kitchen.energy - 135) * 12);
    const hint = kitchen.completed ? '' : ' Для блюда дня ещё можно принести недостающий продукт.';
    return { html: `<p>Тайник забит. Место для порции освободится через ${minutes} мин.${hint}</p>` };
  }
  if (contributes) {
    supplied.add(food);
    cook.contributions.push(food);
  }
  const finished = contributes && ingredients.every(key => supplied.has(key));
  const gained = 1 + Number(food === favourite) + Number(contributes);
  cook.feathers += gained;
  cook.meals++;
  cook.lastAt = now;
  cook.lastId = messageId;
  const stored = kitchen.energy >= 100;
  const reaction = kitchen.energy > 135 ? 'Сразу на кухню, в блюдо дня!' : stored ? 'Припрятал на потом.' : FOODS[food][2];
  kitchen.energy = Math.min(150, kitchen.energy + 15);
  const lines = [`<p>${FOODS[food][0]} · +${gained} 🪶<br/>${reaction}</p>`];
  if (finished) {
    kitchen.completed = true;
    kitchen.dishes = { ...kitchen.dishes, [index]: (kitchen.dishes[index] || 0) + 1 };
    lines.push(`<p>🎉 Блюдо дня готово! <b>${dish}</b><br/>${story}<br/>Каждому повару блюда по 3 пера. «Сыч, книга рецептов»</p>`);
    if (kitchen.dishes[index] === 1 && Object.keys(kitchen.dishes).length === RECIPES.length) {
      lines.push('<p>🏆 Все семь рецептов открыты! Вручаю чату Золотую поварёшку.</p>');
    }
    cook.feathers += 3;
  }
  if (cookTitle(previous.feathers || 0) !== cookTitle(cook.feathers)) lines.push(`<p>🏅 Новое звание — ${cookTitle(cook.feathers)}!</p>`);
  const html = lines.join('') + status() + (finished ? '' : `<p>${dishLine()}</p>`) + personal();
  const rewards = finished ? contributors.map(([id]) => id).filter(id => id !== String(userId)) : [];
  return { html, kitchen, cook, rewards, sources: kitchenSources(food) };
}

module.exports = { parseFeeding, feedingTurn, cookTitle };
