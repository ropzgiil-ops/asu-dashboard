const state = { messages: [], status: null, asuAssignments: [] };
const el = (id) => document.getElementById(id);

const KIND_LABELS = {
  deadline: 'СРОК СДАЧИ',
  feedback: 'ОТЗЫВ / ПРОВЕРКА',
  homework: 'ЗАДАНИЕ',
  test: 'ТЕСТ',
  lecture: 'ЛЕКЦИЯ',
  exam: 'ЭКЗАМЕН',
  practice: 'ПРАКТИКА',
  pass: 'ЗАЧЁТ',
  course: 'МАТЕРИАЛ КУРСА',
  news: 'ОБЪЯВЛЕНИЕ',
  other: 'УВЕДОМЛЕНИЕ',
};

function formatDate(ms) {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return String(ms);
  return date.toLocaleString('ru-RU', {
    day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

function plural(n, one, few, many) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return few;
  return many;
}

function deadlineInfo(epoch, fallbackText) {
  if (!epoch) return { tone: '', countdown: '', label: fallbackText || '' };
  const diff = Number(epoch) * 1000 - Date.now();
  const abs = Math.abs(diff);
  const days = Math.floor(abs / 86400000);
  const hours = Math.floor((abs % 86400000) / 3600000);
  const mins = Math.floor((abs % 3600000) / 60000);
  const bits = [];
  if (days) bits.push(`${days} д`);
  if (hours) bits.push(`${hours} ч`);
  if (!days && !hours && mins) bits.push(`${mins} мин`);
  if (!bits.length) bits.push('менее минуты');
  const tone = diff < 0 ? 'is-over' : (diff < 2 * 86400000 ? 'is-soon' : '');
  return {
    tone,
    countdown: (diff < 0 ? 'просрочено: ' : 'осталось ') + bits.join(' '),
    label: fallbackText || formatDate(Number(epoch) * 1000),
  };
}

const DEADLINE_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

function isRecentDeadline(deadline) {
  const value = Number(deadline);
  return value > 0 && value >= (Date.now() - DEADLINE_WINDOW_MS) / 1000;
}

function asuDeadlineCards(asu) {
  const cards = [];
  const items = Array.isArray(asu && asu.assignments) ? asu.assignments : [];
  for (const a of items) {
    if (!a || a.relevant === false || !isRecentDeadline(a.due)) continue;
    cards.push({
      id: `asu-${a.id}`,
      title: a.title || '',
      subject: a.title || '',
      course: a.course || '',
      deadline: Number(a.due),
      deadlineText: a.dueText || '',
      kind: 'homework',
      link: a.url || '',
      important: true,
      date: '',
      from: `АСУ / ${a.course || ''}`,
      snippet: a.stateText || '',
      _asu: true,
      _asuOverdue: Boolean(a.overdue),
      _asuCanSubmit: a.canSubmit,
    });
  }
  return cards;
}

function sourceMarker(msg) {
  return msg && msg._asu ? 'АСУ · ' : '';
}

function asuClosed(msg) {
  return Boolean(msg && msg._asu && (msg._asuOverdue || msg._asuCanSubmit === false));
}

function closedBadgeText(info, msg) {
  return asuClosed(msg)
    ? [info.countdown, 'сдача закрыта'].filter(Boolean).join(' · ')
    : (info.countdown || '');
}

function items() {
  const gmail = state.messages.filter((m) => m.important !== false && isRecentDeadline(m.deadline));
  const seen = new Set(gmail.map((m) => m.id));
  const merged = gmail.slice();
  for (const m of state.asuAssignments) {
    if (Number(m.deadline) <= 0 || seen.has(m.id)) continue;
    seen.add(m.id);
    merged.push(m);
  }
  return merged.sort((a, b) => {
    const now = Date.now() / 1000;
    const aOver = Number(a.deadline) < now;
    const bOver = Number(b.deadline) < now;
    if (aOver !== bOver) return aOver ? -1 : 1;
    return aOver
      ? Number(b.deadline) - Number(a.deadline)
      : Number(a.deadline) - Number(b.deadline);
  });
}

function render() {
  const list = items();
  const now = Date.now() / 1000;
  const overdueCount = list.filter((m) => Number(m.deadline) < now).length;
  const upcoming = list
    .filter((m) => Number(m.deadline) >= now)
    .sort((a, b) => a.deadline - b.deadline);
  const nearest = upcoming[0];

  el('statTotal').textContent = String(list.length);
  el('statOverdue').textContent = String(overdueCount);
  el('statNext').textContent = nearest
    ? (nearest.title || nearest.subject || 'Задание')
    : (list.length ? 'только просроченные' : '—');
  el('matchedLabel').textContent = `${list.length} ${plural(list.length, 'дедлайн', 'дедлайна', 'дедлайнов')}`;

  if (state.status) {
    const connected = Boolean(state.status.connected);
    el('statusPill').className = `status-pill ${connected ? 'online' : 'offline'}`;
    el('statusText').textContent = connected
      ? 'Gmail подключён'
      : (state.status.credentials ? 'Нужно подключить Gmail' : 'Нет credentials.json');
  }

  const container = el('deadlineList');
  const template = el('deadlineTemplate');
  container.replaceChildren();

  if (!list.length) {
    const empty = document.createElement('div');
    empty.className = 'deadline-empty';
    empty.textContent = 'Дедлайнов пока нет. Как только придёт письмо со сроком сдачи — оно появится здесь.';
    container.appendChild(empty);
    return;
  }

  for (const msg of list) {
    const node = template.content.firstElementChild.cloneNode(true);
    const info = deadlineInfo(msg.deadline, msg.deadlineText);
    if (info.tone) node.classList.add(info.tone);

    node.querySelector('.deadline-kind').textContent = sourceMarker(msg) + (KIND_LABELS[msg.kind] || KIND_LABELS.other);
    node.querySelector('.deadline-countdown').textContent = closedBadgeText(info, msg);
    if (asuClosed(msg)) node.classList.add('is-over');
    node.querySelector('.deadline-title').textContent = msg.title || msg.subject || 'Задание';
    node.querySelector('.deadline-course').textContent = msg.course || '';
    node.querySelector('.deadline-date').textContent = `Срок: ${info.label}`;

    const link = node.querySelector('.deadline-open');
    link.href = msg.link || `https://mail.google.com/mail/u/0/#all/${msg.threadId || msg.id}`;
    container.appendChild(node);
  }
}

async function load(showSpinner = false) {
  const button = el('refreshBtn');
  if (showSpinner) button.classList.add('spin');
  try {
    const [messagesResult, asuResult] = await Promise.allSettled([
      fetch('/api/messages', { cache: 'no-store' }),
      fetch('/api/asu', { cache: 'no-store' }),
    ]);
    if (messagesResult.status !== 'fulfilled' || !messagesResult.value.ok) {
      throw messagesResult.status === 'fulfilled'
        ? new Error(`HTTP ${messagesResult.value.status}`)
        : messagesResult.reason;
    }
    const data = await messagesResult.value.json();
    state.messages = Array.isArray(data.messages) ? data.messages : [];
    state.status = data.status;
    const error = data.status && data.status.lastError;
    const banner = el('errorBanner');
    const show = error && !/not_connected|credentials_missing/i.test(error);
    banner.textContent = show ? `Ошибка проверки: ${error}` : '';
    banner.classList.toggle('hidden', !show);

    if (asuResult.status === 'fulfilled' && asuResult.value.ok) {
      try {
        state.asuAssignments = asuDeadlineCards(await asuResult.value.json());
      } catch {
        state.asuAssignments = [];
      }
    } else {
      state.asuAssignments = [];
    }
    render();
  } catch (err) {
    const banner = el('errorBanner');
    banner.textContent = `Не удалось загрузить данные: ${err.message}`;
    banner.classList.remove('hidden');
  } finally {
    button.classList.remove('spin');
  }
}

el('refreshBtn').addEventListener('click', () => load(true));
load();
setInterval(() => load(false), 60000);
setInterval(render, 60000);
