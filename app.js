const state = {
  messages: [],
  status: null,
  timer: null,
  importantOnly: true,
  nextLink: null,
  asuAssignments: [],
  asuConnected: false,
};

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

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function formatDate(raw) {
  if (!raw) return '';
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return String(raw);
  return date.toLocaleString('ru-RU', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function plural(n, one, few, many) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return few;
  return many;
}

function kindLabel(kind) {
  return KIND_LABELS[kind] || KIND_LABELS.other;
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

function sortMessages(list) {
  return list.slice().sort((a, b) => {
    if (Boolean(a.important) !== Boolean(b.important)) return a.important ? -1 : 1;
    const ad = Number(a.deadline) || 0;
    const bd = Number(b.deadline) || 0;
    if (ad && bd) return ad - bd;
    if (ad) return -1;
    if (bd) return 1;
    return (Number(b.received) || 0) - (Number(a.received) || 0);
  });
}

function importantMessages() {
  return state.messages.filter((m) => m.important !== false);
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

function deadlineMessages() {
  const gmail = importantMessages().filter((m) => isRecentDeadline(m.deadline));
  const seen = new Set(gmail.map((m) => m.id));
  const merged = gmail.slice();
  for (const a of state.asuAssignments) {
    if (Number(a.deadline) <= 0 || seen.has(a.id)) continue;
    seen.add(a.id);
    merged.push(a);
  }
  return merged;
}

function renderStatus(status) {
  const pill = el('statusPill');
  const text = el('statusText');

  if (!status) {
    pill.className = 'status-pill';
    text.textContent = 'Проверяю...';
    return;
  }

  if (status.connected) {
    pill.className = 'status-pill online';
    text.textContent = status.lastCheck
      ? `Gmail подключён · ${formatDate(status.lastCheck * 1000)}`
      : 'Gmail подключён';
  } else if (status.credentials) {
    pill.className = 'status-pill offline';
    text.textContent = 'Нужно подключить Gmail';
  } else {
    pill.className = 'status-pill offline';
    text.textContent = 'Нет credentials.json';
  }

  el('connectBanner').classList.toggle('hidden', Boolean(status.connected));
  el('connectBtn').classList.toggle('hidden', Boolean(status.connected));

  const errorBanner = el('errorBanner');
  const error = status.lastError;
  const shouldShow = error && !/not_connected|credentials_missing/i.test(error);
  errorBanner.textContent = shouldShow ? `Ошибка проверки: ${error}` : '';
  errorBanner.classList.toggle('hidden', !shouldShow);

  const importantCount = Number(status.important ?? importantMessages().length);
  el('statCount').textContent = importantCount;
  el('statNew').textContent = status.newLastCheck ?? 0;
  el('statCheck').textContent = status.lastCheck ? formatDate(status.lastCheck * 1000) : '—';
  el('deadlineCount').textContent = String(Number(status.deadlines ?? deadlineMessages().length));
}

function renderMessages() {
  const container = el('messages');
  const template = el('messageTemplate');
  const all = state.messages || [];
  const messages = state.importantOnly ? all.filter((m) => m.important !== false) : all;

  container.replaceChildren();
  el('emptyState').classList.toggle('hidden', messages.length > 0);
  el('matchedLabel').textContent = `${messages.length} ${plural(messages.length, 'письмо', 'письма', 'писем')}`;

  if (!messages.length) {
    const heading = el('emptyState').querySelector('h3');
    const paragraph = el('emptyState').querySelector('p');
    heading.textContent = state.importantOnly ? 'Важных писем нет' : 'Пока ничего не найдено';
    paragraph.innerHTML = state.importantOnly
      ? 'Мусор отсечён. Нажми <b>«Все письма»</b>, чтобы посмотреть прочее.'
      : 'Как только в Gmail появится письмо с <b>2.510-2</b> или <b>25102</b>, оно появится здесь со ссылкой.';
  }

  for (const msg of sortMessages(messages)) {
    const node = template.content.firstElementChild.cloneNode(true);
    const info = deadlineInfo(msg.deadline, msg.deadlineText);

    if (msg.important === false) node.classList.add('is-secondary');

    const kind = node.querySelector('.kind-chip');
    kind.textContent = sourceMarker(msg) + kindLabel(msg.kind);
    kind.className = `kind-chip kind-${msg.kind || 'other'}`;

    node.querySelector('.msg-date').textContent = formatDate(msg.date || (msg.received ? Number(msg.received) : null));
    node.querySelector('.task-title').textContent = msg.title || msg.subject || '(без темы)';
    node.querySelector('.msg-subject').textContent = msg.subject || '';
    node.querySelector('.msg-from').textContent = msg.from || '';
    node.querySelector('.msg-snippet').textContent = msg.snippet || '';

    const course = node.querySelector('.course-tag');
    course.textContent = msg.course || '';
    course.classList.toggle('hidden', !msg.course);

    const closed = asuClosed(msg);
    const badge = node.querySelector('.deadline-badge');
    badge.textContent = closedBadgeText(info, msg);
    badge.title = info.label || '';
    badge.classList.toggle('hidden', !badge.textContent);
    if (info.tone) badge.classList.add(info.tone);
    if (closed) badge.classList.add('is-over');

    const link = node.querySelector('.open-btn');
    link.href = msg.link || `https://mail.google.com/mail/u/0/#all/${msg.threadId || msg.id}`;
    const copy = node.querySelector('.copy-btn');
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(link.href);
        copy.textContent = 'Скопировано ✓';
        setTimeout(() => { copy.textContent = 'Копировать ссылку'; }, 1600);
      } catch {
        window.open(link.href, '_blank', 'noopener');
      }
    });
    container.appendChild(node);
  }
}

function renderNextDeadline() {
  const widget = el('nextDeadline');
  const items = deadlineMessages();
  if (!items.length) {
    widget.classList.add('hidden');
    state.nextLink = null;
    return;
  }

  const now = Date.now() / 1000;
  const upcoming = items.filter((m) => Number(m.deadline) >= now).sort((a, b) => a.deadline - b.deadline);
  const overdue = items.filter((m) => Number(m.deadline) < now).sort((a, b) => b.deadline - a.deadline);
  const target = upcoming[0] || overdue[0];
  const info = deadlineInfo(target.deadline, target.deadlineText);

  widget.classList.remove('hidden', 'is-soon', 'is-over');
  if (info.tone) widget.classList.add(info.tone);
  el('nextTitle').textContent = target.title || target.subject || 'Задание';
  el('nextDate').textContent = `${sourceMarker(target)}${kindLabel(target.kind)} · ${info.label}${target.course ? ' · ' + target.course : ''}`;
  el('nextCountdown').textContent = closedBadgeText(info, target);
  if (asuClosed(target)) el('nextDeadline').classList.add('is-over');
  state.nextLink = target.link || `https://mail.google.com/mail/u/0/#all/${target.threadId || target.id}`;
}

function renderDeadlines() {
  const container = el('deadlineList');
  const template = el('deadlineTemplate');
  const items = deadlineMessages();
  const now = Date.now() / 1000;

  items.sort((a, b) => {
    const aOver = Number(a.deadline) < now;
    const bOver = Number(b.deadline) < now;
    if (aOver !== bOver) return aOver ? -1 : 1;
    return aOver
      ? Number(b.deadline) - Number(a.deadline)
      : Number(a.deadline) - Number(b.deadline);
  });

  container.replaceChildren();
  if (!items.length) {
    const empty = document.createElement('div');
    empty.className = 'deadline-empty';
    empty.textContent = 'Дедлайнов пока нет. Как только придёт письмо со сроком сдачи — оно появится здесь.';
    container.appendChild(empty);
    return;
  }

  for (const msg of items) {
    const node = template.content.firstElementChild.cloneNode(true);
    const info = deadlineInfo(msg.deadline, msg.deadlineText);
    if (info.tone) node.classList.add(info.tone);

    node.querySelector('.deadline-kind').textContent = sourceMarker(msg) + kindLabel(msg.kind);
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

function renderAll() {
  renderStatus(state.status);
  renderMessages();
  renderNextDeadline();
  renderDeadlines();
}

async function loadData(showSpinner = false) {
  if (showSpinner) el('refreshBtn').classList.add('spin');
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

    if (asuResult.status === 'fulfilled' && asuResult.value.ok) {
      try {
        const asu = await asuResult.value.json();
        state.asuAssignments = asuDeadlineCards(asu);
        state.asuConnected = Boolean(asu.connected);
      } catch {
        state.asuAssignments = [];
        state.asuConnected = false;
      }
    } else {
      state.asuAssignments = [];
      state.asuConnected = false;
    }

    renderAll();
  } catch (err) {
    el('statusPill').className = 'status-pill offline';
    el('statusText').textContent = 'Ошибка связи с сервером';
    const banner = el('errorBanner');
    banner.textContent = `Не удалось загрузить данные: ${err.message}`;
    banner.classList.remove('hidden');
  } finally {
    el('refreshBtn').classList.remove('spin');
  }
}

async function loadSettings() {
  try {
    const response = await fetch('/api/settings', { cache: 'no-store' });
    const settings = await response.json();
    el('pollSeconds').value = settings.pollSeconds ?? 60;
    el('lookbackDays').value = settings.lookbackDays ?? 30;
    el('maxMessages').value = settings.maxMessages ?? 100;
  } catch { /* ignore */ }
}

function connectGmail() {
  window.location.href = '/auth/start';
}

function notifyPermission() {
  if (!('Notification' in window)) {
    alert('Браузер не поддерживает уведомления.');
    return;
  }
  Notification.requestPermission().then((permission) => {
    if (permission === 'granted') {
      new Notification('Уведомления включены', {
        body: 'Сообщу о новых письмах и дедлайнах с 2.510-2 или 25102.',
      });
    } else {
      alert('Разрешите уведомления в настройках браузера, чтобы видеть всплывающие сообщения.');
    }
  });
}

function openDeadlineModal() {
  renderDeadlines();
  el('deadlineModal').classList.remove('hidden');
}

function closeDeadlineModal() {
  el('deadlineModal').classList.add('hidden');
}

let lastNotifiedIds = null;
let lastDeadlineIds = null;

function checkNewForNotification() {
  if (!state.status || !state.status.connected) return;
  const ids = state.messages.map((m) => m.id).join('|');
  if (lastNotifiedIds === null) {
    lastNotifiedIds = ids;
    return;
  }
  if (ids !== lastNotifiedIds && state.status.newLastCheck > 0) {
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification(`ДЗ: найдено ${state.status.newLastCheck} новых письма`, {
        body: 'Открой Homework Notifier, чтобы увидеть ссылки.',
      });
    }
    lastNotifiedIds = ids;
  }
}

function checkDeadlineNotification() {
  const items = deadlineMessages();
  const ids = items.map((m) => m.id).join('|');
  if (lastDeadlineIds === null) {
    lastDeadlineIds = ids;
    return;
  }
  if (ids !== lastDeadlineIds && 'Notification' in window && Notification.permission === 'granted') {
    const previous = new Set(lastDeadlineIds.split('|'));
    const newest = items.find((m) => !previous.has(m.id));
    if (newest) {
      new Notification(`Новый дедлайн: ${newest.title || newest.subject}`, {
        body: deadlineInfo(newest.deadline, newest.deadlineText).countdown,
      });
    }
  }
  lastDeadlineIds = ids;
}

el('refreshBtn').addEventListener('click', () => loadData(true));
el('connectBtn').addEventListener('click', connectGmail);
el('bannerConnectBtn').addEventListener('click', connectGmail);
el('notifyBtn').addEventListener('click', notifyPermission);
el('deadlinesBtn').addEventListener('click', openDeadlineModal);
el('heroDeadlinesBtn').addEventListener('click', openDeadlineModal);
el('closeDeadlineModal').addEventListener('click', closeDeadlineModal);
el('deadlineModal').querySelector('[data-close-modal]').addEventListener('click', closeDeadlineModal);
el('openDeadlinesWindow').addEventListener('click', () => {
  window.open('/deadlines.html', 'homework-deadlines', 'width=900,height=780');
});
el('nextOpenBtn').addEventListener('click', () => {
  if (state.nextLink) window.open(state.nextLink, '_blank', 'noopener');
});
el('importantFilter').addEventListener('click', (event) => {
  state.importantOnly = !state.importantOnly;
  const button = event.currentTarget;
  button.classList.toggle('active', state.importantOnly);
  button.setAttribute('aria-pressed', String(state.importantOnly));
  button.textContent = state.importantOnly ? '⭐ Только важные' : '📄 Все письма';
  renderMessages();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeDeadlineModal();
});

el('settingsForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const payload = {
    pollSeconds: Number(el('pollSeconds').value),
    lookbackDays: Number(el('lookbackDays').value),
    maxMessages: Number(el('maxMessages').value),
  };
  const msg = el('settingsMsg');
  try {
    const response = await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    msg.textContent = 'Сохранено. Новый интервал применится после следующей проверки.';
  } catch (err) {
    msg.textContent = `Ошибка: ${err.message}`;
  }
});

loadSettings();
loadData();
state.timer = setInterval(() => loadData(false), 5000);
setInterval(checkNewForNotification, 6000);
setInterval(checkDeadlineNotification, 6000);
setInterval(() => {
  renderNextDeadline();
  renderDeadlines();
  renderMessages();
}, 60000);
