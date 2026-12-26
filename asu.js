'use strict';

/* ------------------------------------------------------------------ */
/* State                                                               */
/* ------------------------------------------------------------------ */
const state = {
  data: null,
  assignments: [],
  notifications: [],
  absences: [],
  grades: [],
  attendance: null,
  status: null,
  tab: 'assignments',
  filter: 'all',
  query: '',
  gradeSemester: 'all',
  timetable: null,
  scheduleWeek: 'current',
  siteConfig: null,
  notificationFilter: 'all',
  notificationDay: 'all',
};

const el = (id) => document.getElementById(id);
const CLOUD = location.hostname.endsWith('github.io') || location.search.includes('cloud=1');
const BASE = CLOUD ? location.pathname.replace(/\/[^/]*$/, '/') : '/';

// In the cloud build the published file is ciphertext. One decrypted copy is
// kept in memory per page and refreshed on demand.
let cloudBundle = null;
async function fetchCloudBundle(force = false) {
  if (cloudBundle && !force) return cloudBundle;
  const blob = await AsuCrypto.fetchBundle();
  const data = await AsuCrypto.decryptWithStoredKey(blob);
  if (!data || data.v !== 1) throw new Error('bad bundle');
  cloudBundle = data;
  return data;
}

const KIND_LABELS = {
  deadline: 'Дедлайн',
  feedback: 'Отзыв / обратная связь',
  homework: 'Задание',
  test: 'Тест',
  lecture: 'Лекция',
  exam: 'Экзамен',
  practice: 'Практика',
  pass: 'Зачёт',
  course: 'Материал курса',
  news: 'Уведомление',
  other: 'Другое',
};

const STATE_META = {
  submitted: { label: 'СДАНО', tone: 'is-done' },
  graded: { label: 'ОЦЕНЕНО', tone: 'is-done' },
  not_submitted_open: { label: 'НЕ СДАНО', tone: 'is-open' },
  not_submitted_closed: { label: 'ЗАКРЫТО', tone: 'is-over' },
};

const OWN_GROUP_RES = [
  /(?<!\d)2[\s.,\-_/\\]*5[\s.,\-_/\\]*10[\s.,\-_/\\]*2(?!\d)/i,
  /(?<!\d)25102(?!\d)/i,
];

function hasOwnGroup(text) {
  const value = String(text || '');
  return OWN_GROUP_RES.some((re) => re.test(value));
}

function isForeignGroup(text) {
  const value = String(text || '').toLowerCase();
  if (!value || hasOwnGroup(value)) return false;
  if (/(?<!\d)(?:[1345][\s.,\-_/\\]*[1-5]|2[\s.,\-_/\\]*6[01]2?|8[\s.,\-_/\\]*228)(?!\d)/.test(value)) return true;
  if (/(?<!\d)\d{1,2}[\s.,\-]?\d{3}(?:[\s.,\-/]?\d)?(?!\d)/.test(value)) return true;
  return false;
}

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */
function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function decodeEntities(value) {
  return String(value ?? '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ');
}

function safeUrl(value, fallback = '') {
  const raw = decodeEntities(value).trim();
  if (!raw) return fallback;
  const candidate = raw.startsWith('//') ? `${location.protocol}${raw}` : raw;
  try {
    const url = new URL(candidate, location.href);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.href;
  } catch (_) {
    return fallback;
  }
  return fallback;
}

function toDate(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string' && value.trim() && !/^\d+$/.test(value.trim())) {
    const parts = value.trim().match(/^(\d{1,2})\.(\d{1,2})\.(\d{2,4})$/);
    if (parts) {
      let year = Number(parts[3]);
      if (year < 100) year += 2000;
      return new Date(year, Number(parts[2]) - 1, Number(parts[1]));
    }
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  const num = Number(value);
  if (!num) return null;
  return new Date(num > 1e12 ? num : num * 1000);
}

function formatDate(raw) {
  if (raw === null || raw === undefined || raw === '') return '';
  const date = toDate(raw);
  if (!date) return String(raw);
  return date.toLocaleString('ru-RU', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function plural(n, one, few, many) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return few;
  return many;
}

function clampPercent(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(100, Math.round(n * 10) / 10));
}

// Stable accent per subject: same course gets the same colour everywhere.
const COURSE_PALETTE = [
  ['#b98cff', '#8b5cf6'], ['#67e8f9', '#0891b2'], ['#f9a8d4', '#db2777'],
  ['#86efac', '#059669'], ['#fcd34d', '#d97706'], ['#a5b4fc', '#4f46e5'],
  ['#fdba74', '#ea580c'], ['#c4b5fd', '#7c3aed'], ['#5eead4', '#0d9488'],
];

function courseColor(name) {
  const text = String(name || '').toLowerCase().replace(/ё/g, 'е');
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  return COURSE_PALETTE[Math.abs(hash) % COURSE_PALETTE.length];
}

function applyCourseColor(node, name) {
  const [a, b] = courseColor(name);
  node.style.setProperty('--course-a', a);
  node.style.setProperty('--course-b', b);
}

function urgency(item) {
  const due = Number(item && item.due) || 0;
  if (!due || !item || !item.canSubmit) return { level: 'none', soon: false, ms: Infinity, label: '' };
  const ms = due * 1000 - Date.now();
  if (ms < 0) return { level: 'over', soon: true, ms, label: 'просрочено' };
  const hours = ms / 3600000;
  if (hours < 3) return { level: 'critical', soon: true, ms, label: 'менее 3 ч' };
  if (hours < 24) return { level: 'soon', soon: true, ms, label: 'менее суток' };
  if (hours < 72) return { level: 'near', soon: true, ms, label: 'менее 3 дней' };
  return { level: 'none', soon: false, ms, label: '' };
}

function compactCountdown(ms) {
  if (!Number.isFinite(ms)) return '';
  const abs = Math.abs(ms);
  const days = Math.floor(abs / 86400000);
  const hours = Math.floor((abs % 86400000) / 3600000);
  const mins = Math.floor((abs % 3600000) / 60000);
  const bits = [];
  if (days) bits.push(`${days} д`);
  if (hours) bits.push(`${hours} ч`);
  if (!days && !hours && mins) bits.push(`${mins} мин`);
  if (!bits.length) bits.push('меньше минуты');
  return (ms < 0 ? 'просрочено: ' : '') + bits.join(' ');
}

function showToast(message, tone = 'info', timeout = 4200) {
  const host = el('toastHost');
  if (!host) return;
  const toast = document.createElement('div');
  toast.className = `toast toast-${tone}`;
  toast.innerHTML = '<span class="toast-dot"></span><span class="toast-text"></span>';
  toast.querySelector('.toast-text').textContent = message;
  host.appendChild(toast);
  requestAnimationFrame(() => toast.classList.add('in'));
  const remove = () => {
    toast.classList.remove('in');
    setTimeout(() => toast.remove(), 450);
  };
  toast.addEventListener('click', remove);
  setTimeout(remove, timeout);
  return toast;
}

function kindLabel(kind) {
  return KIND_LABELS[kind] || KIND_LABELS.other;
}

/* ------------------------------------------------------------------ */
/* Animations                                                          */
/* ------------------------------------------------------------------ */
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function animateNumber(node, target, duration = 700) {
  if (!node) return;
  const to = Number(target) || 0;
  if (reduceMotion) {
    node.textContent = String(to);
    return;
  }
  const from = Number(node.textContent.replace(/\D+/g, '')) || 0;
  if (from === to) {
    node.textContent = String(to);
    return;
  }
  const start = performance.now();
  const tick = (now) => {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    node.textContent = String(Math.round(from + (to - from) * eased));
    if (t < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function setRing(node, percent) {
  if (!node) return;
  const value = clampPercent(percent);
  node.style.setProperty('--p', value === null ? 0 : value);
  node.classList.toggle('is-empty', value === null);
}

let observer = null;
function observeReveals(root = document) {
  if (reduceMotion || !('IntersectionObserver' in window)) {
    root.querySelectorAll('.reveal-item, .reveal').forEach((n) => n.classList.add('in-view'));
    return;
  }
  if (!observer) {
    observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('in-view');
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.08, rootMargin: '0px 0px -30px 0px' });
  }
  root.querySelectorAll('.reveal-item:not(.in-view), .reveal:not(.in-view)').forEach((n) => observer.observe(n));
}

function initTilt() {
  if (reduceMotion) return;
  document.addEventListener('pointermove', (event) => {
    const card = event.target.closest('.asu-card');
    if (!card) return;
    const rect = card.getBoundingClientRect();
    const px = (event.clientX - rect.left) / rect.width - 0.5;
    const py = (event.clientY - rect.top) / rect.height - 0.5;
    card.style.setProperty('--rx', `${(-py * 4).toFixed(2)}deg`);
    card.style.setProperty('--ry', `${(px * 5).toFixed(2)}deg`);
  }, { passive: true });
  document.addEventListener('pointerout', (event) => {
    const card = event.target.closest('.asu-card');
    if (!card || card.contains(event.relatedTarget)) return;
    card.style.setProperty('--rx', '0deg');
    card.style.setProperty('--ry', '0deg');
  }, { passive: true });
}

/* ------------------------------------------------------------------ */
/* Data access                                                         */
/* ------------------------------------------------------------------ */
function isOwnAssignment(item) {
  if (!item) return false;
  const text = [item.title, item.course, item.subject].join(' ');
  if (hasOwnGroup(text)) return true;
  if (item.relevant === false) return false;
  if (isForeignGroup(text)) return false;
  return true;
}

function ownAssignments() {
  return state.assignments.filter(isOwnAssignment);
}

function ownNotifications() {
  return state.notifications.filter((n) => {
    const text = [n.subject, n.title, n.course].join(' ');
    if (hasOwnGroup(text)) return true;
    return !isForeignGroup(text);
  });
}

function todoAssignments() {
  const now = Date.now() / 1000;
  return ownAssignments()
    .filter((a) => a.state === 'not_submitted_open' || a.state === 'not_submitted_closed')
    .sort((a, b) => {
      const ua = urgency(a).ms;
      const ub = urgency(b).ms;
      if ((ua === Infinity) !== (ub === Infinity)) return ua === Infinity ? 1 : -1;
      if (ua !== Infinity && ub !== Infinity && ua < 72 * 3600000 && ub < 72 * 3600000 && ua !== ub) return ua - ub;
      // Assignments that can still be submitted go first — this is what needs action now.
      const aCan = Boolean(a.canSubmit);
      const bCan = Boolean(b.canSubmit);
      if (aCan !== bCan) return aCan ? -1 : 1;

      const aDue = Number(a.due) || 0;
      const bDue = Number(b.due) || 0;
      const aOver = aDue > 0 && aDue < now;
      const bOver = bDue > 0 && bDue < now;
      if (aCan && bCan) {
        if (!aDue) return 1;
        if (!bDue) return -1;
        return aDue - bDue;
      }
      if (aOver !== bOver) return aOver ? -1 : 1;
      if (aOver) return bDue - aDue;
      if (!aDue) return 1;
      if (!bDue) return -1;
      return aDue - bDue;
    });
}

function doneAssignments() {
  return ownAssignments()
    .filter((a) => a.state === 'submitted' || a.state === 'graded')
    .sort((a, b) => Number(b.due) - Number(a.due));
}

function assignmentMatchesQuery(item) {
  if (!state.query) return true;
  const hay = [item.title, item.course, item.stateText].join(' ').toLowerCase();
  return hay.includes(state.query);
}

function assignmentMatchesFilter(item) {
  if (state.filter === 'all') return true;
  if (state.filter === 'done') return item.state === 'submitted' || item.state === 'graded';
  if (state.filter === 'open') return item.state === 'not_submitted_open' || item.state === 'not_submitted_closed';
  if (state.filter === 'closed') return item.state === 'not_submitted_closed';
  return true;
}

function visibleAssignments(list) {
  return list.filter((item) => assignmentMatchesQuery(item) && assignmentMatchesFilter(item));
}

/* ------------------------------------------------------------------ */
/* Status / summary                                                    */
/* ------------------------------------------------------------------ */
function renderStatus(status) {
  const pill = el('statusPill');
  const text = el('statusText');
  if (!status) {
    pill.className = 'status-pill';
    text.textContent = 'Проверяю...';
    return;
  }
  const connected = Boolean(status.connected);
  pill.className = `status-pill ${connected ? 'online' : 'offline'}`;
  text.textContent = connected
    ? `АСУ на связи${status.lastCheck ? ' · ' + formatDate(status.lastCheck) : ''}`
    : 'АСУ не отвечает';

  const errorBanner = el('errorBanner');
  const error = status.lastError;
  const shouldShow = error && !/not_connected|credentials_missing/i.test(error);
  errorBanner.textContent = shouldShow ? `Ошибка синхронизации: ${error}` : '';
  errorBanner.classList.toggle('hidden', !shouldShow);
}

function renderUrgent() {
  const strip = el('urgentStrip');
  const side = el('sideImportant');
  if (!strip || !side) return;
  const urgent = todoAssignments()
    .map((a) => ({ item: a, u: urgency(a) }))
    .filter((x) => x.u.soon)
    .sort((a, b) => a.u.ms - b.u.ms)
    .slice(0, 4);
  strip.replaceChildren();
  side.replaceChildren();

  if (urgent.length) {
    const soon = urgent.filter((x) => x.u.level === 'critical' || x.u.level === 'soon');
    strip.classList.remove('hidden');
    strip.innerHTML = `
      <div class="urgent-icon">⚡</div>
      <div class="urgent-copy"><b></b><span></span></div>
      <button class="urgent-action" type="button">Показать →</button>`;
    strip.querySelector('b').textContent = soon.length
      ? `Срочно: ${soon.length} ${plural(soon.length, 'задание', 'задания', 'заданий')}`
      : `Скоро дедлайны: ${urgent.length}`;
    strip.querySelector('span').textContent = urgent.map((x) => {
      const course = x.item.course || '';
      return `${course ? course + ': ' : ''}${compactCountdown(x.u.ms)}`;
    }).join(' · ');
    strip.querySelector('.urgent-action').addEventListener('click', () => {
      state.filter = 'open';
      document.querySelectorAll('#assignmentFilters .chip').forEach((c) => c.classList.toggle('active', c.dataset.filter === 'open'));
      setTab('assignments');
      renderTodoGroup();
      renderDoneGroup();
      renderSummary();
      observeReveals(document);
      el('asuAssignmentsPanel').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
    });
  } else {
    strip.classList.add('hidden');
  }

  const picks = urgent.slice(0, 2).map((x) => ({
    label: x.item.course || 'Задание',
    value: compactCountdown(x.u.ms),
    tone: 'urgent',
    action: () => {
      state.filter = 'open';
      document.querySelectorAll('#assignmentFilters .chip').forEach((c) => c.classList.toggle('active', c.dataset.filter === 'open'));
      setTab('assignments');
      renderTodoGroup();
      renderDoneGroup();
      renderSummary();
      observeReveals(document);
    },
  }));
  const percent = overallAttendance();
  if (percent !== null) picks.push({ label: 'Посещаемость', value: percent + '%', tone: 'good', action: () => setTab('attendance') });
  const latest = state.grades.filter((g) => g && (g.grade || g.lkMark) && g.percentValue !== null)
    .sort((a, b) => Number(b.percentValue || 0) - Number(a.percentValue || 0))[0];
  if (latest) picks.push({
    label: 'Лучший результат',
    value: latest.grade || latest.lkMark,
    tone: 'good',
    action: () => {
      state.gradeSemester = String(latest.semester || 0);
      renderGradeSemesters();
      renderGrades();
      renderSummary();
      setTab('grades');
    },
  });

  for (const pick of picks.slice(0, 3)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `side-task ${pick.tone}`;
    button.innerHTML = '<span></span><b></b>';
    button.querySelector('span').textContent = pick.label;
    button.querySelector('b').textContent = pick.value;
    button.addEventListener('click', pick.action);
    side.appendChild(button);
  }
  if (!picks.length) {
    const p = document.createElement('p');
    p.className = 'hint small';
    p.textContent = 'Всё спокойно — срочных дел нет.';
    side.appendChild(p);
  }
}

function renderSummary() {
  const todo = visibleAssignments(todoAssignments());
  const done = visibleAssignments(doneAssignments());
  const grades = gradeItems();
  const attendanceRows = attendanceCourses();

  animateNumber(el('asuStatTodo'), todo.length);
  animateNumber(el('asuStatDone'), done.length);
  animateNumber(el('asuStatGrades'), grades.length);
  animateNumber(el('asuStatAttendance'), attendanceSubjectCount() || attendanceRows.length);

  el('asuTodoBadge').textContent = String(todo.length);
  el('asuGradeBadge').textContent = String(grades.length);
  el('asuAttendanceBadge').textContent = String(attendanceRows.length);
  el('asuNotificationCount').textContent = String(ownNotifications().length);

  const ownCount = ownAssignments().length;
  el('asuMatchedLabel').textContent = `${ownCount} ${plural(ownCount, 'задание', 'задания', 'заданий')}`;

  const last = state.data && state.data.lastCheck;
  el('lastSync').textContent = last ? `обновлено ${formatDate(last)}` : 'нет данных';
}

/* ------------------------------------------------------------------ */
/* Assignments                                                         */
/* ------------------------------------------------------------------ */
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
  if (!bits.length) bits.push('меньше минуты');
  const tone = diff < 0 ? 'is-over' : (diff < 2 * 86400000 ? 'is-soon' : '');
  return {
    tone,
    countdown: (diff < 0 ? 'просрочено: ' : 'осталось ') + bits.join(' '),
    label: fallbackText || formatDate(Number(epoch) * 1000),
  };
}

function assignmentMeta(item) {
  const stateValue = item.state || 'not_submitted_open';
  const meta = STATE_META[stateValue] || { label: String(item.stateText || 'НЕ СДАНО').toUpperCase(), tone: 'is-open' };
  return { state: stateValue, label: meta.label, tone: meta.tone };
}

function buildAssignmentNode(item) {
  const node = el('asuAssignmentTemplate').content.firstElementChild.cloneNode(true);
  const meta = assignmentMeta(item);
  const info = deadlineInfo(item.due, item.dueText);

  const chip = node.querySelector('.kind-chip');
  chip.textContent = kindLabel(item.kind);
  chip.className = `kind-chip kind-${item.kind || 'other'}`;

  const badge = node.querySelector('.state-badge');
  badge.textContent = meta.label;
  badge.className = `state-badge ${meta.tone}`;
  if (item.canSubmit) {
    node.classList.add('is-actionable');
    badge.textContent = 'К СДАЧЕ';
    badge.className = 'state-badge is-action';
  }

  applyCourseColor(node, item.course || item.subject);
  const urg = urgency(item);
  if (urg.level !== 'none') node.classList.add(`is-urgent-${urg.level}`);
  node.querySelector('.task-title').textContent = item.title || item.subject || 'Без названия';
  node.querySelector('.msg-subject').textContent = item.course || '';

  const course = node.querySelector('.course-tag');
  course.textContent = item.course || '';
  course.classList.toggle('hidden', !item.course);

  const badgeEl = node.querySelector('.deadline-badge');
  badgeEl.textContent = (urg.soon ? compactCountdown(urg.ms) : info.countdown) || '';
  badgeEl.title = info.label || '';
  badgeEl.classList.toggle('hidden', !info.countdown);
  if (info.tone) badgeEl.classList.add(info.tone);

  node.querySelector('.deadline-date').textContent = info.label ? `до ${info.label}` : (item.dueText || '');
  node.querySelector('.msg-snippet').textContent = item.stateText || item.dueText || '';

  const link = node.querySelector('.open-btn');
  link.href = safeUrl(item.url, 'https://portal.edu.asu.ru');
  link.textContent = 'Открыть на портале ↗';

  const hint = node.querySelector('.asu-submit-hint');
  if (item.canSubmit) {
    hint.textContent = 'можно сдать работу';
    hint.classList.remove('closed');
  } else {
    hint.textContent = item.overdue ? 'срок истёк' : 'сдача закрыта';
    hint.classList.add('closed');
  }

  const other = node.querySelector('.asu-other-tag');
  if (item.relevant === false) {
    other.textContent = 'другая группа';
    other.classList.remove('hidden');
  } else {
    other.classList.add('hidden');
  }

  if (item.overdue) node.classList.add('is-overdue');
  if (meta.tone === 'is-done') node.classList.add('is-done');
  return node;
}

function emptyState(title, text) {
  const box = document.createElement('div');
  box.className = 'asu-empty';
  box.innerHTML = `<h3>${escapeHtml(title)}</h3><p>${escapeHtml(text)}</p>`;
  return box;
}

let celebratedAllDone = false;
function celebrateAllDone(box) {
  if (reduceMotion || celebratedAllDone) return;
  celebratedAllDone = true;
  for (let i = 0; i < 18; i++) {
    const bit = document.createElement('i');
    bit.className = 'confetti-bit';
    bit.style.setProperty('--x', `${8 + Math.random() * 84}%`);
    bit.style.setProperty('--delay', `${(Math.random() * 0.5).toFixed(2)}s`);
    bit.style.setProperty('--drift', `${Math.round(Math.random() * 60 - 30)}px`);
    bit.style.setProperty('--hue', `${Math.round(Math.random() * 80 + 250)}`);
    box.appendChild(bit);
    setTimeout(() => bit.remove(), 2200);
  }
}

function renderTodoGroup() {
  const list = el('asuTodoList');
  const items = visibleAssignments(todoAssignments());
  el('asuTodoCount').textContent = String(items.length);
  list.replaceChildren();
  if (!items.length) {
    const box = emptyState('Всё сдано', 'Открытых заданий по вашей группе нет.');
    list.appendChild(box);
    if (!todoAssignments().length && !state.query && state.filter === 'all') celebrateAllDone(box);
    return;
  }
  celebratedAllDone = false;
  for (const item of items) list.appendChild(buildAssignmentNode(item));
}

function renderDoneGroup() {
  const list = el('asuDoneList');
  const items = visibleAssignments(doneAssignments());
  el('asuDoneCount').textContent = String(items.length);
  list.replaceChildren();
  if (!items.length) {
    list.appendChild(emptyState('Пока пусто', 'Сданные и оценённые работы появятся здесь.'));
    return;
  }
  for (const item of items) list.appendChild(buildAssignmentNode(item));
}

/* ------------------------------------------------------------------ */
/* Grades                                                              */
/* ------------------------------------------------------------------ */
function gradeTone(percent) {
  if (percent === null) return 'is-neutral';
  if (percent >= 70) return 'is-done';
  if (percent >= 45) return 'is-mid';
  return 'is-low';
}

function personPlace(text) {
  const value = String(text || '');
  if (!value || value === '-') return '';
  const m = value.match(/^(\d+)\s*\/\s*(\d+)/);
  if (!m) return '';
  return `место ${m[1]}`;
}

function buildGradeNode(item) {
  const node = el('asuGradeTemplate').content.firstElementChild.cloneNode(true);
  applyCourseColor(node, item.course);
  node.classList.add(`result-${gradeTone(clampPercent(item.percentValue))}`);
  const gradeChip = node.querySelector('.kind-chip');
  if (item.control) gradeChip.textContent = item.control;
  const percent = clampPercent(item.percentValue);
  const ring = node.querySelector('.ring');
  setRing(ring, percent);
  ring.classList.add(gradeTone(percent));

  node.querySelector('.ring-value').textContent = percent === null ? '—' : String(percent);
  node.querySelector('.task-title').textContent = item.course || 'Предмет';
  const subjectBits = [];
  if (item.control) subjectBits.push(item.control);
  if (item.date) subjectBits.push(item.date);
  if (item.year || item.semester) subjectBits.push([item.year, item.semester ? `сем. ${item.semester}` : ''].filter(Boolean).join(' · '));
  if (item.percent) subjectBits.push(`итог: ${item.percent}`);
  node.querySelector('.msg-subject').textContent = subjectBits.join(' · ');

  const number = node.querySelector('.grade-number');
  number.textContent = item.grade || '—';
  node.querySelector('.grade-range').textContent = item.range ? `из ${item.range}` : '';

  const place = node.querySelector('.place-chip');
  const placeText = [personPlace(item.place), item.teacher ? `преп. ${item.teacher}` : '', item.source === 'lk' ? 'ЛК' : ''].filter(Boolean).join(' · ');
  place.textContent = placeText;
  place.classList.toggle('hidden', !placeText);

  const chips = node.querySelector('.category-chips');
  chips.replaceChildren();
  for (const category of item.categories || []) {
    if (!category || !category.name) continue;
    const chip = document.createElement('span');
    chip.className = 'category-chip';
    chip.textContent = `${category.name}${category.percent ? ' · ' + category.percent : ''}`;
    chips.appendChild(chip);
  }

  // Some courses grade on a 2–5 scale rather than points — surface those marks.
  const scaleValues = [];
  for (const row of item.items || []) {
    const match = String(row.range || '').match(/(\d+)\s*[–—-]\s*(\d+)/);
    if (!match) continue;
    const max = Number(match[2]);
    if (max >= 1 && max <= 5 && row.grade) scaleValues.push(String(row.grade));
  }
  if (scaleValues.length) {
    const chip = document.createElement('span');
    chip.className = 'scale-chip';
    chip.textContent = `оценки 2–5: ${scaleValues.slice(0, 6).join(' · ')}`;
    chips.appendChild(chip);
  }

  const itemsBox = node.querySelector('.grade-items');
  itemsBox.replaceChildren();
  const items = (item.items || []).filter((i) => i && (i.grade || i.percent));
  if (!items.length) {
    const p = document.createElement('p');
    p.className = 'hint small';
    p.textContent = 'В ведомости пока нет заполненных элементов.';
    itemsBox.appendChild(p);
  } else {
    for (const row of items.slice(0, 40)) {
      const line = document.createElement('div');
      line.className = 'grade-item';
      const pct = clampPercent(row.percentValue);
      line.innerHTML = `
        <div class="grade-item-top">
          <span class="grade-item-name"></span>
          <span class="grade-item-value"></span>
        </div>
        <div class="bar bar-sm"><span class="bar-fill"></span></div>
        <div class="grade-item-meta"></div>`;
      line.querySelector('.grade-item-name').textContent = (row.type ? row.type + ' · ' : '') + (row.title || '');
      line.querySelector('.grade-item-value').textContent = row.grade || row.percent || '—';
      if (pct !== null) line.querySelector('.bar-fill').style.width = `${pct}%`;
      line.querySelector('.grade-item-meta').textContent = [row.weight ? `вес ${row.weight}` : '', row.percent || '', row.contribution ? `вклад ${row.contribution}` : '']
        .filter(Boolean).join(' · ');
      itemsBox.appendChild(line);
    }
  }

  const link = node.querySelector('.grade-link');
  link.href = safeUrl(item.url, 'https://portal.edu.asu.ru/grade/report/overview/index.php');

  const head = node.querySelector('.grade-head');
  head.addEventListener('click', () => {
    const open = node.classList.toggle('is-open');
    head.setAttribute('aria-expanded', open ? 'true' : 'false');
  });

  return node;
}

function gradeItems() {
  let all = state.grades.filter((g) => g && g.course);
  if (state.gradeSemester !== 'all') {
    all = all.filter((g) => String(g.semester || 0) === state.gradeSemester);
  }
  const graded = all.filter((g) => g.grade || g.lkMark || g.percentValue !== null);
  return graded.length ? graded : all;
}

function semesterOptions() {
  const options = new Map();
  for (const g of state.grades) {
    if (!g || !g.course) continue;
    const key = String(g.semester || 0);
    const count = (options.get(key) || 0) + 1;
    options.set(key, count);
  }
  return [...options.entries()].sort((a, b) => {
    if (a[0] === '0') return 1;
    if (b[0] === '0') return -1;
    return Number(a[0]) - Number(b[0]);
  });
}

function semesterLabel(value) {
  return value === '0' ? 'Без семестра' : `${value} семестр`;
}

function renderGradeSemesters() {
  const box = el('gradeSemesterTabs');
  if (!box) return;
  box.replaceChildren();
  const options = semesterOptions();
  if (options.length <= 1) { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');

  const make = (value, label, count) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'semester-tab' + (state.gradeSemester === value ? ' active' : '');
    button.dataset.semester = value;
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-selected', state.gradeSemester === value ? 'true' : 'false');
    button.innerHTML = `<span class="semester-label"></span><span class="count-mini"></span>`;
    button.querySelector('.semester-label').textContent = label;
    button.querySelector('.count-mini').textContent = String(count);
    box.appendChild(button);
  };

  const total = state.grades.filter((g) => g && g.course).length;
  make('all', 'Все семестры', total);
  for (const [value, count] of options) make(value, semesterLabel(value), count);
}

function renderSemesterStats(items) {
  const box = el('gradeSemesterStats');
  if (!box) return;
  if (state.gradeSemester === 'all' || !items.length) { box.replaceChildren(); return; }
  const percents = items.map((g) => clampPercent(g.percentValue)).filter((v) => v !== null);
  const avg = percents.length ? Math.round(percents.reduce((a, b) => a + b, 0) / percents.length) : null;
  const pass = items.filter((g) => {
    const p = clampPercent(g.percentValue);
    return p !== null ? p >= 60 : /зач|хор|удв|отл/i.test(String(g.lkMark || g.grade || ''));
  }).length;
  const debts = items.filter((g) => /неуд|н\/у|долг|академ/i.test(String(g.grade || g.lkMark || ''))).length;
  box.innerHTML = `
    <div class="semester-stat"><b></b><span>предметов</span></div>
    <div class="semester-stat"><b></b><span>зачтено / хорошо+</span></div>
    <div class="semester-stat"><b></b><span>средний балл</span></div>
    <div class="semester-stat"><b></b><span>задолженности</span></div>`;
  const values = [items.length, pass, avg === null ? '—' : avg + '%', debts];
  box.querySelectorAll('.semester-stat b').forEach((node, i) => { node.textContent = String(values[i]); });
}

function renderGrades() {
  const list = el('asuGradeList');
  const items = gradeItems();
  el('asuGradeSummary').textContent = `предметов: ${items.length}`;
  renderSemesterStats(items);
  list.replaceChildren();

  if (!items.length) {
    list.appendChild(emptyState('Оценок пока нет', 'Ведомости не отдали данные. Нажмите ↻, чтобы запросить их снова.'));
    return;
  }

  const sorted = items.slice().sort((a, b) => {
    const ap = a.percentValue === null || a.percentValue === undefined ? -1 : Number(a.percentValue);
    const bp = b.percentValue === null || b.percentValue === undefined ? -1 : Number(b.percentValue);
    return bp - ap;
  });
  for (const item of sorted) list.appendChild(buildGradeNode(item));
}

/* ------------------------------------------------------------------ */
/* Attendance                                                          */
/* ------------------------------------------------------------------ */
function attendanceCourses() {
  const att = state.attendance;
  if (att && Array.isArray(att.byCourse) && att.byCourse.length) {
    return att.byCourse.filter((row) => row && row.course);
  }
  return [];
}

function attendanceSubjectCount() {
  return new Set(attendanceCourses().map((row) => row.course)).size;
}

function attendanceTypeLabel(type) {
  const key = Array.isArray(type) ? type[0] : type;
  const labels = { 'Лек': 'Лекции', 'Пр': 'Практика', 'Лаб': 'Лабораторная' };
  return labels[key] || key || 'Занятия';
}

function overallAttendance() {
  const att = state.attendance;
  if (att && att.overallPercent !== null && att.overallPercent !== undefined) {
    return clampPercent(att.overallPercent);
  }
  const rows = attendanceCourses().map((r) => clampPercent(r.percent)).filter((v) => v !== null);
  if (!rows.length) return null;
  return Math.round(rows.reduce((a, b) => a + b, 0) / rows.length);
}

function renderSideRing() {
  const percent = overallAttendance();
  const ring = el('sideRing');
  setRing(ring, percent);
  el('sideRingValue').textContent = percent === null ? '—' : String(percent);
  const hint = el('sideAttendanceHint');
  const att = state.attendance;
  if (att && att.configured === false) {
    hint.textContent = 'Нужен вход в ЛК';
  } else if (percent !== null) {
    const count = attendanceSubjectCount();
    hint.textContent = `${count} ${plural(count, 'предмет', 'предмета', 'предметов')}`;
  } else {
    hint.textContent = 'Нет данных';
  }
}

// LK journal marks: Н = absence, Д = remote, А = attested, digits = grade/points.
// A cell like "Н,А" holds two separate marks for the same date — never merge
// them into one "Н/Атт." badge, because that reads as "неаттестован".
function formatAttendanceMarks(mark) {
  const raw = String((mark && mark.mark) || '').trim();
  const tokens = raw ? raw.split(',').map((s) => s.trim()).filter(Boolean) : [];
  if (!tokens.length) return [{ label: '—', tone: 'is-neutral', title: 'нет отметки' }];

  const names = { 'Н': 'Н', 'Д': 'Д', 'А': 'Атт.', 'В': 'В', 'О': 'О' };
  const decodedNames = {
    'Н': 'не явка (пропуск)',
    'Д': 'дистанционно',
    'А': 'аттестован',
    'В': 'зачтено',
    'О': 'освобождён',
  };
  const grouped = [];
  for (const token of tokens) {
    const key = token.toUpperCase();
    const existing = grouped.find((entry) => entry.key === key);
    if (existing) existing.count++;
    else grouped.push({ key, token, count: 1 });
  }

  return grouped.map(({ key, token, count }) => {
    let tone = 'is-present';
    if (key === 'Н') tone = 'is-absent';
    else if (key === 'Д') tone = 'is-remote';
    else if (names[key]) tone = 'is-present';
    else if (Number.isFinite(Number(token))) tone = Number(token) < 3 ? 'is-low-grade' : 'is-present';
    else tone = 'is-neutral';

    const decoded = decodedNames[key]
      || (/^\d+$/.test(key) ? (Number(key) <= 5 ? `оценка ${key}` : `${key} баллов`) : token);
    return {
      label: names[key] || token,
      tone,
      title: decoded + (count > 1 ? ` · повторов: ${count}` : ''),
    };
  });
}

function buildAttendanceNode(row) {
  const node = el('asuAttendanceTemplate').content.firstElementChild.cloneNode(true);
  applyCourseColor(node, row.course);
  const percent = clampPercent(row.percent);
  node.querySelector('.asu-abs-course').textContent = attendanceTypeLabel(row.type);
  node.querySelector('.attendance-percent').textContent = percent === null ? '— %' : `${percent} %`;
  const fill = node.querySelector('.bar-fill');
  fill.style.width = `${percent === null ? 0 : percent}%`;
  fill.classList.add(gradeTone(percent));
  const present = row.present !== null && row.present !== undefined ? row.present : row.held;
  const total = row.total !== null && row.total !== undefined ? row.total : row.planned;
  node.querySelector('.asu-abs-date').textContent = [
    present !== null && present !== undefined ? `часов занятий: ${present}` : '',
    row.absent !== null && row.absent !== undefined ? `пропущено часов: ${row.absent}` : '',
    total !== null && total !== undefined ? `по плану: ${total}` : '',
    Array.isArray(row.teachers) && row.teachers.length ? `преп. ${row.teachers.join(', ')}` : '',
  ].filter(Boolean).join(' · ');
  node.querySelector('.asu-abs-status').textContent = row.source === 'lk' ? 'ЛК' : '';
  const marks = Array.isArray(row.marks) ? row.marks : [];
  const absentDates = marks.filter((m) => m && m.absent).map((m) => m.date).filter(Boolean);
  node.querySelector('.asu-abs-desc').textContent = absentDates.length
    ? `Пропуски: ${absentDates.join(', ')}`
    : (marks.length ? `Отмечено занятий: ${marks.length}` : '');
  if (marks.length) {
    const timeline = document.createElement('div');
    timeline.className = 'mark-timeline';
    timeline.title = 'Отметки по занятиям: Н — не явка, Атт. — аттестован, Д — дистанционно, цифра — оценка/баллы';
    for (const mark of marks) {
      const group = document.createElement('span');
      group.className = 'mark-group';
      for (const info of formatAttendanceMarks(mark)) {
        const dot = document.createElement('span');
        dot.className = `mark-dot ${info.tone}`;
        dot.textContent = info.label;
        dot.title = [
          mark && mark.date ? 'Дата: ' + mark.date : '',
          mark && mark.hours ? `${mark.hours} ч` : '',
          info.title,
        ].filter(Boolean).join(' · ');
        group.appendChild(dot);
      }
      timeline.appendChild(group);
    }
    node.querySelector('.attendance-row-meta').after(timeline);
  }
  const actions = node.querySelector('.card-actions');
  const att = state.attendance;
  const link = att && att.attendanceUrl ? safeUrl(att.attendanceUrl) : '';
  if (link) {
    actions.querySelector('.open-btn').href = link;
  } else {
    actions.classList.add('hidden');
  }
  return node;
}

function buildAbsenceNode(item) {
  const node = el('asuAttendanceTemplate').content.firstElementChild.cloneNode(true);
  const status = String(item.status || '').trim();
  const neutral = !status || /не отмечено|not_marked|нет данных|none/i.test(status);
  node.querySelector('.asu-abs-course').textContent = item.course || 'Без предмета';
  node.querySelector('.attendance-percent').textContent = neutral ? '—' : status;
  const fill = node.querySelector('.bar-fill');
  fill.style.width = neutral ? '0%' : '100%';
  fill.classList.add(neutral ? 'is-neutral' : 'is-low');
  node.querySelector('.asu-abs-date').textContent = formatDate(item.date) || formatDate(item.due) || '';
  node.querySelector('.asu-abs-status').textContent = neutral ? 'не отмечено' : status;
  node.querySelector('.asu-abs-status').className = `asu-abs-status ${neutral ? 'is-neutral' : 'is-marked'}`;
  node.querySelector('.asu-abs-desc').textContent = item.description || item.stateText || '';
  const actions = node.querySelector('.card-actions');
  const url = safeUrl(item.url);
  if (url) actions.querySelector('.open-btn').href = url;
  else actions.classList.add('hidden');
  return node;
}

function renderAttendance() {
  const hero = el('asuAttendanceHero');
  const list = el('asuAbsenceList');
  const percent = overallAttendance();
  const att = state.attendance || {};

  hero.replaceChildren();
  const ring = document.createElement('div');
  ring.className = 'ring ring-lg';
  ring.innerHTML = `<svg viewBox="0 0 120 120" aria-hidden="true">
      <circle class="ring-track" cx="60" cy="60" r="52"></circle>
      <circle class="ring-fill" cx="60" cy="60" r="52"></circle>
    </svg>
    <div class="ring-center"><span class="ring-value"></span><small>%</small></div>`;
  setRing(ring, percent);
  ring.classList.add(gradeTone(percent));
  ring.querySelector('.ring-value').textContent = percent === null ? '—' : String(percent);

  const meta = document.createElement('div');
  meta.className = 'attendance-hero-meta';
  meta.innerHTML = `
    <div class="attendance-hero-title">Общая посещаемость</div>
    <div class="attendance-hero-sub"></div>
    <div class="attendance-hero-nums"></div>`;
  const sub = att.configured === false
    ? 'Нужен вход в личный кабинет (lk.asu.ru). Один раз сохраните пароль — и посещаемость появится здесь.'
    : (percent === null ? 'Данные посещаемости пока не получены.' : 'Средний процент по всем предметам из личного кабинета.');
  meta.querySelector('.attendance-hero-sub').textContent = sub;
  const nums = meta.querySelector('.attendance-hero-nums');
  const parts = [
    ['часов занятий', att.present !== null && att.present !== undefined ? att.present : att.heldHours],
    ['пропущено', att.absent !== null && att.absent !== undefined ? att.absent : (att.missedPercent !== null && att.missedPercent !== undefined ? att.missedPercent + '%' : null)],
    ['по плану', att.total !== null && att.total !== undefined ? att.total : att.plannedHours],
    ['предметов', attendanceSubjectCount()],
  ];
  for (const [label, value] of parts) {
    if (value === null || value === undefined) continue;
    const box = document.createElement('div');
    box.className = 'attendance-hero-num';
    box.innerHTML = `<b></b><span></span>`;
    box.querySelector('b').textContent = String(value);
    box.querySelector('span').textContent = label;
    nums.appendChild(box);
  }
  hero.append(ring, meta);

  list.replaceChildren();
  const rows = attendanceCourses();
  if (rows.length) {
    let currentCourse = '';
    for (const row of rows) {
      if (row.course !== currentCourse) {
        currentCourse = row.course;
        const heading = document.createElement('div');
        heading.className = 'attendance-course-head';
        heading.innerHTML = '<span class="course-head-text"></span>';
        heading.querySelector('.course-head-text').textContent = row.course;
        list.appendChild(heading);
      }
      list.appendChild(buildAttendanceNode(row));
    }
  } else {
    for (const item of state.absences) list.appendChild(buildAbsenceNode(item));
    if (!state.absences.length) {
      list.appendChild(emptyState('Посещаемость пуста', att.configured === false
        ? 'Сохраните пароль от ЛК — данные появятся автоматически.'
        : 'Записи посещаемости не найдены.'));
    }
  }
  el('asuAbsenceSummary').textContent = `записей посещаемости: ${rows.length || state.absences.length}`;
}

/* ------------------------------------------------------------------ */
/* Schedule (ЛК /timetable/)                                           */
/* ------------------------------------------------------------------ */
function scheduleEvents() {
  const tt = state.timetable;
  if (!tt) return [];
  const list = tt[state.scheduleWeek] || tt.current || [];
  return Array.isArray(list) ? list.filter((e) => e && e.subject) : [];
}

function scheduleWeekTabs() {
  const box = el('scheduleWeekTabs');
  if (!box) return;
  const tt = state.timetable || {};
  const hasNext = Array.isArray(tt.next) && tt.next.length;
  box.replaceChildren();
  if (!hasNext) { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  for (const [key, label] of [['current', 'Эта неделя'], ['next', 'Следующая неделя']]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'semester-tab' + (state.scheduleWeek === key ? ' active' : '');
    button.dataset.week = key;
    button.textContent = label;
    button.setAttribute('role', 'tab');
    box.appendChild(button);
  }
}

function scheduleTimeParts(timeText) {
  const match = String(timeText || '').match(/(\d{1,2}:\d{2})\s*[–—-]\s*(\d{1,2}:\d{2})/);
  if (!match) return { start: String(timeText || ''), end: '' };
  return { start: match[1], end: match[2] };
}

function buildScheduleNode(event) {
  const row = document.createElement('div');
  row.className = 'schedule-item reveal-item' + (event.today ? ' is-today' : '');
  const time = scheduleTimeParts(event.time);
  const meta = [event.teacher, event.room ? `ауд. ${event.room}` : '', event.remote ? 'дистанционно' : '']
    .filter(Boolean).join(' · ');

  row.innerHTML = `
    <div class="schedule-time">
      <b></b><span></span><small></small>
    </div>
    <div class="schedule-rail"><i></i></div>
    <div class="schedule-card">
      <div class="schedule-card-top">
        <span class="kind-chip"></span>
        <span class="schedule-pair"></span>
      </div>
      <h3 class="schedule-subject"></h3>
      <div class="schedule-meta"></div>
    </div>`;

  row.querySelector('.schedule-time b').textContent = time.start;
  row.querySelector('.schedule-time span').textContent = time.end;
  row.querySelector('.schedule-time small').textContent = `${event.pair || '—'} пара`;
  const kind = row.querySelector('.kind-chip');
  kind.textContent = event.kind || 'Занятие';
  kind.className = `kind-chip schedule-kind ${/практ/i.test(event.kind || '') ? 'kind-homework' : (/лаб/i.test(event.kind || '') ? 'kind-test' : 'kind-deadline')}`;
  row.querySelector('.schedule-pair').textContent = event.remote ? 'онлайн' : 'в аудитории';
  if (event.remote) row.querySelector('.schedule-pair').classList.add('is-remote');
  row.querySelector('.schedule-subject').textContent = event.subject || '';
  row.querySelector('.schedule-meta').textContent = meta || 'Преподаватель не указан';
  return row;
}

function renderSchedule() {
  scheduleWeekTabs();
  const list = el('asuScheduleList');
  if (!list) return;
  const events = scheduleEvents();
  list.replaceChildren();

  const badge = el('asuScheduleBadge');
  if (badge) badge.textContent = String((state.timetable && state.timetable.current || []).length);

  if (!events.length) {
    list.appendChild(emptyState('Расписание пока пусто', 'ЛК не отдал занятия. Нажмите ↻, чтобы запросить расписание заново.'));
    return;
  }

  const byDay = new Map();
  for (const event of events) {
    const key = event.day || 'Без даты';
    if (!byDay.has(key)) byDay.set(key, []);
    byDay.get(key).push(event);
  }
  const monthOrder = {
    'января': 1, 'февраля': 2, 'марта': 3, 'апреля': 4, 'мая': 5, 'июня': 6,
    'июля': 7, 'августа': 8, 'сентября': 9, 'октября': 10, 'ноября': 11, 'декабря': 12,
  };
  const daySortKey = (label) => {
    const match = String(label).match(/(\d{1,2})\s+([а-я]+)/i);
    if (!match) return 9999;
    return (monthOrder[match[2].toLowerCase()] || 0) * 100 + Number(match[1]);
  };
  const orderedDays = [...byDay.entries()].sort((a, b) => daySortKey(a[0]) - daySortKey(b[0]));
  for (const [day, dayEvents] of orderedDays) {
    dayEvents.sort((a, b) => String(a.start || a.pair || '').localeCompare(String(b.start || b.pair || '')));
    const header = document.createElement('div');
    header.className = 'schedule-day';
    header.innerHTML = '<b></b><span class="count-mini"></span>';
    header.querySelector('b').textContent = day;
    header.querySelector('.count-mini').textContent = String(dayEvents.length);
    list.appendChild(header);

    const dayBox = document.createElement('div');
    dayBox.className = 'schedule-day-events';
    for (const event of dayEvents) dayBox.appendChild(buildScheduleNode(event));
    list.appendChild(dayBox);
  }
}

/* ------------------------------------------------------------------ */
/* Notifications                                                       */
/* ------------------------------------------------------------------ */
function buildNotificationNode(item) {
  const node = el('asuNotificationTemplate').content.firstElementChild.cloneNode(true);
  const chip = node.querySelector('.kind-chip');
  chip.textContent = kindLabel(item.kind);
  chip.className = `kind-chip kind-${item.kind || 'other'}`;
  node.querySelector('.asu-notif-subject').textContent = item.subject || item.title || 'Без темы';
  node.querySelector('.asu-notif-time').textContent = item.timeText || (item.time ? formatDate(item.time) : '');
  const course = node.querySelector('.course-tag');
  course.textContent = item.course || '';
  course.classList.toggle('hidden', !item.course);
  const article = node.matches('.asu-notif') ? node : node.querySelector('.asu-notif');
  article.classList.toggle('unread', item.read === false);
  const actions = node.querySelector('.card-actions');
  const url = safeUrl(item.url);
  if (url) actions.querySelector('.open-btn').href = url;
  else actions.classList.add('hidden');
  return node;
}

function notificationGroup(item) {
  const kind = String(item.kind || 'other');
  if (kind === 'deadline') return 'deadline';
  if (/оцен|балл|grade|feedback/i.test([item.subject, item.title].join(' '))) return 'grade';
  return 'other';
}

function notificationDayKey(item) {
  const date = toDate(item.time || item.timeText);
  if (!date) return 'unknown';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function notificationDayLabel(key) {
  if (key === 'unknown') return 'Без даты';
  if (key === 'older') return 'Ранее';
  const date = new Date(`${key}T00:00:00`);
  return Number.isNaN(date.getTime()) ? key : date.toLocaleDateString('ru-RU', { day: '2-digit', month: 'long' });
}

function recentNotificationDays(items, limit = 5) {
  const counts = new Map();
  for (const item of items) {
    const key = notificationDayKey(item);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const keys = [...counts.keys()].sort((a, b) => b.localeCompare(a));
  const recent = keys.slice(0, limit);
  return { counts, recent, olderCount: keys.slice(limit).reduce((sum, key) => sum + counts.get(key), 0) };
}

function notificationMatchesDay(item, info) {
  if (state.notificationDay === 'all') return true;
  if (state.notificationDay === 'older') return !info.recent.includes(notificationDayKey(item));
  return notificationDayKey(item) === state.notificationDay;
}

function renderNotificationDayTabs(items) {
  const box = el('notificationDayTabs');
  if (!box) return;
  const info = recentNotificationDays(items);
  const valid = new Set([...info.recent, ...(info.olderCount ? ['older'] : []), 'all']);
  if (state.notificationDay !== 'all' && !valid.has(state.notificationDay)) state.notificationDay = 'all';
  box.replaceChildren();
  if (info.recent.length <= 1 && !info.olderCount) return;
  const make = (value, label, count) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'day-tab' + (state.notificationDay === value ? ' active' : '');
    button.dataset.day = value;
    button.innerHTML = '<span></span><span class="count-mini"></span>';
    button.querySelector('span').textContent = label;
    button.querySelector('.count-mini').textContent = String(count);
    box.appendChild(button);
  };
  make('all', 'Все дни', items.length);
  for (const key of info.recent) make(key, notificationDayLabel(key), info.counts.get(key));
  if (info.olderCount) make('older', 'Ранее', info.olderCount);
}

function renderNotifications() {
  const list = el('asuNotificationsList');
  const all = ownNotifications();
  const dayInfo = recentNotificationDays(all);
  renderNotificationDayTabs(all);
  const items = all.filter((item) => {
    const group = notificationGroup(item);
    if (state.notificationFilter !== 'all' && group !== state.notificationFilter) return false;
    return notificationMatchesDay(item, dayInfo);
  });
  list.replaceChildren();
  if (!items.length) {
    list.appendChild(emptyState('Уведомлений нет', 'По выбранному фильтру ничего нет. Попробуйте другой фильтр или день.'));
    return;
  }
  let currentDay = '';
  for (const item of items) {
    const day = notificationDayLabel(notificationDayKey(item));
    if (day !== currentDay) {
      currentDay = day;
      const heading = document.createElement('div');
      heading.className = 'notif-day-head';
      heading.textContent = day;
      list.appendChild(heading);
    }
    list.appendChild(buildNotificationNode(item));
  }
}

/* ------------------------------------------------------------------ */
/* Tabs                                                                */
/* ------------------------------------------------------------------ */
const TAB_PANELS = {
  assignments: 'asuAssignmentsPanel',
  grades: 'asuGradesPanel',
  attendance: 'asuAbsencesPanel',
  schedule: 'asuSchedulePanel',
  notifications: 'asuNotificationsPanel',
};

function moveTabIndicator() {
  const indicator = el('tabIndicator');
  const active = document.querySelector('.asu-tab.active');
  if (!indicator || !active) return;
  indicator.style.width = `${active.offsetWidth}px`;
  indicator.style.transform = `translateX(${active.offsetLeft}px)`;
}

function setTab(name) {
  state.tab = name;
  document.querySelectorAll('.asu-tab, .mobile-tab').forEach((button) => {
    const active = button.dataset.tab === name;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  Object.entries(TAB_PANELS).forEach(([key, id]) => {
    const panel = el(id);
    const active = key === name;
    panel.classList.toggle('active', active);
    if (active) {
      panel.classList.remove('anim-in');
      void panel.offsetWidth;
      panel.classList.add('anim-in');
    }
  });
  moveTabIndicator();
  observeReveals(document);
}

/* ------------------------------------------------------------------ */
/* Render                                                              */
/* ------------------------------------------------------------------ */
function renderAll() {
  updateCube();
  renderStatus(state.status);
  renderUrgent();
  renderSummary();
  renderTodoGroup();
  renderDoneGroup();
  renderGradeSemesters();
  renderGrades();
  renderAttendance();
  renderSideRing();
  renderSchedule();
  renderNotifications();
  observeReveals(document);
}

function applyData(payload) {
  if (!payload) return;
  state.data = payload;
  state.status = payload;
  state.assignments = Array.isArray(payload.assignments) ? payload.assignments : [];
  state.notifications = Array.isArray(payload.notifications) ? payload.notifications : [];
  state.absences = Array.isArray(payload.absences) ? payload.absences : [];
  state.grades = Array.isArray(payload.grades) ? payload.grades : [];
  state.attendance = payload.attendance || null;
  state.timetable = payload.timetable || null;
  renderAll();
}

function showSkeleton() {
  ['asuTodoList', 'asuDoneList', 'asuGradeList', 'asuNotificationsList'].forEach((id) => {
    const box = el(id);
    if (!box) return;
    box.replaceChildren();
    for (let i = 0; i < 2; i++) {
      const card = document.createElement('div');
      card.className = 'skeleton-card';
      card.innerHTML = '<span class="skeleton-line w60"></span><span class="skeleton-line w90"></span><span class="skeleton-line w40"></span>';
      box.appendChild(card);
    }
  });
}

/* ------------------------------------------------------------------ */
/* Loading / refresh                                                   */
/* ------------------------------------------------------------------ */
async function loadData() {
  try {
    let payload;
    if (CLOUD) {
      const bundle = await fetchCloudBundle(true);
      payload = bundle.asu;
    } else {
      const response = await fetch('/api/asu', { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      payload = await response.json();
    }
    applyData(payload);
  } catch (error) {
    el('errorBanner').textContent = `Не удалось загрузить данные: ${error.message}`;
    el('errorBanner').classList.remove('hidden');
    showToast('Не удалось загрузить данные', 'error');
  }
}

async function triggerRefresh() {
  const button = el('refreshBtn');
  if (button.classList.contains('is-spinning')) return;
  if (CLOUD) {
    button.classList.add('is-spinning');
    try {
      await fetchCloudBundle(true);
      await loadData();
      await applySiteConfig();
      showToast('Данные перечитаны из облака · автообновление раз в 5 часов', 'success');
    } catch (error) {
      showToast('Не удалось прочитать данные: ' + error.message, 'error');
    }
    button.classList.remove('is-spinning');
    return;
  }
  button.classList.add('is-spinning');
  const cube = el('heroCube');
  if (cube) cube.classList.add('is-spinning');

  // The server may already have fresher data from its own poll — show it now,
  // without waiting for the full portal scrape to finish.
  await loadData();
  const progress = showToast('Обновляю данные АСУ…', 'info', 300000);
  let started = false;
  let updated = false;
  let failure = '';

  try {
    const response = await fetch('/api/asu/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const result = await response.json();
    if (result && result.started === false && result.reason && result.reason !== 'already running') {
      throw new Error(result.reason);
    }
    started = true;
    updated = await watchRefresh(300000, progress);
  } catch (error) {
    failure = error.message;
    el('errorBanner').textContent = `Обновление не запустилось: ${failure}`;
    el('errorBanner').classList.remove('hidden');
  } finally {
    button.classList.remove('is-spinning');
    if (cube) {
      cube.classList.remove('is-spinning');
      cube.classList.add('just-updated');
      setTimeout(() => cube.classList.remove('just-updated'), 1800);
    }
    await loadData();
    if (progress && progress.parentNode) progress.remove();
    if (failure) {
      showToast('Не удалось запустить обновление', 'error');
    } else {
      showToast(updated ? 'Данные обновлены' : 'Данные актуальны', 'success');
    }
  }
}

// Poll both the refresh state and the data file. The moment the file changes,
// the page updates — no need to wait for every portal page to be scraped.
function watchRefresh(timeoutMs = 300000, progress = null) {
  return new Promise((resolve) => {
    const started = Date.now();
    let lastCheck = state.data && state.data.lastCheck;
    let updated = false;
    let ticks = 0;
    const tick = async () => {
      ticks++;
      try {
        const [status, payload] = await Promise.all([
          fetch('/api/asu/refresh/status', { cache: 'no-store' }).then((r) => r.json()),
          fetch('/api/asu', { cache: 'no-store' }).then((r) => r.json()),
        ]);
        if (payload.lastCheck !== lastCheck) {
          lastCheck = payload.lastCheck;
          updated = true;
          applyData(payload);
        }
        if (progress) {
          const text = progress.querySelector('.toast-text');
          if (text) {
            const seconds = Math.round((Date.now() - started) / 1000);
            text.textContent = status.state === 'Running'
              ? `Обновляю данные АСУ… ${seconds} с`
              : 'Завершаю обновление…';
          }
        }
        if (status.state !== 'Running') {
          resolve(updated);
          return;
        }
      } catch (_) {
        // A single failed poll must not abort the whole refresh.
      }
      if (Date.now() - started > timeoutMs) {
        resolve(updated);
        return;
      }
      setTimeout(tick, 1200);
    };
    setTimeout(tick, 700);
  });
}

/* ------------------------------------------------------------------ */
/* Init                                                                */
/* ------------------------------------------------------------------ */
function initEvents() {
  document.querySelectorAll('.asu-tab, .mobile-tab').forEach((button) => {
    button.addEventListener('click', () => setTab(button.dataset.tab));
  });

  el('refreshBtn').addEventListener('click', triggerRefresh);

  el('gradeSemesterTabs').addEventListener('click', (event) => {
    const button = event.target.closest('.semester-tab');
    if (!button) return;
    state.gradeSemester = button.dataset.semester || 'all';
    renderGradeSemesters();
    renderGrades();
    const grid = el('asuGradeList');
    if (grid && !reduceMotion) {
      grid.classList.remove('anim-in');
      void grid.offsetWidth;
      grid.classList.add('anim-in');
    }
    renderSummary();
    observeReveals(document);
  });

  const search = el('assignmentSearch');
  search.addEventListener('input', () => {
    state.query = search.value.trim().toLowerCase();
    renderTodoGroup();
    renderDoneGroup();
    renderSummary();
    observeReveals(document);
  });

  el('assignmentFilters').addEventListener('click', (event) => {
    const chip = event.target.closest('.chip');
    if (!chip) return;
    state.filter = chip.dataset.filter || 'all';
    document.querySelectorAll('#assignmentFilters .chip').forEach((c) => c.classList.toggle('active', c === chip));
    renderTodoGroup();
    renderDoneGroup();
    renderSummary();
    observeReveals(document);
  });

  el('scheduleWeekTabs').addEventListener('click', (event) => {
    const button = event.target.closest('.semester-tab');
    if (!button || !button.dataset.week) return;
    state.scheduleWeek = button.dataset.week;
    renderSchedule();
    observeReveals(document);
  });

  el('notificationFilters').addEventListener('click', (event) => {
    const chip = event.target.closest('.chip');
    if (!chip) return;
    state.notificationFilter = chip.dataset.nfilter || 'all';
    document.querySelectorAll('#notificationFilters .chip').forEach((c) => c.classList.toggle('active', c === chip));
    renderNotifications();
    observeReveals(document);
  });

  el('notificationDayTabs').addEventListener('click', (event) => {
    const button = event.target.closest('.day-tab');
    if (!button) return;
    state.notificationDay = button.dataset.day || 'all';
    renderNotifications();
    observeReveals(document);
  });

  document.addEventListener('keydown', (event) => {
    const tag = (event.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || event.metaKey || event.ctrlKey || event.altKey) return;
    const tabs = ['assignments', 'grades', 'attendance', 'schedule', 'notifications'];
    if (/^[1-5]$/.test(event.key)) {
      setTab(tabs[Number(event.key) - 1]);
      showToast(`Вкладка: ${tabs[Number(event.key) - 1]}`, 'info', 1600);
    } else if (event.key === '/') {
      event.preventDefault();
      setTab('assignments');
      el('assignmentSearch').focus();
    } else if (event.key.toLowerCase() === 'r') {
      triggerRefresh();
    }
  });

  window.addEventListener('resize', moveTabIndicator);
  window.setTimeout(moveTabIndicator, 120);

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) loadData();
  });
  window.addEventListener('focus', loadData);
}

const CUBE_GIFS = Array.from({ length: 8 }, (_, i) => `cube-${i + 1}.gif`);

function shuffleCubeGifs() {
  const cube = el('heroCube');
  if (!cube || (state.siteConfig && state.siteConfig.showCubeGifs === false)) return;
  const pool = CUBE_GIFS.slice();
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const faces = cube.querySelectorAll('.face');
  faces.forEach((face, i) => face.style.setProperty('--gif', `url('${pool[i % pool.length]}')`));
}

function updateCube() {
  const top = el('cubeTop');
  const bottom = el('cubeBottom');
  if (!top || !bottom) return;
  const todo = todoAssignments().filter((a) => a.canSubmit).length;
  const percent = overallAttendance();
  top.textContent = `ДЗ ${todo}`;
  bottom.textContent = percent === null ? 'ОЦЕНКИ' : `посещ. ${percent}%`;
}

function initCubeTilt() {
  if (reduceMotion) return;
  const cube = el('heroCube');
  if (!cube) return;
  const visual = cube.closest('.hero-visual');
  visual.addEventListener('pointermove', (event) => {
    const rect = visual.getBoundingClientRect();
    const px = (event.clientX - rect.left) / rect.width - 0.5;
    const py = (event.clientY - rect.top) / rect.height - 0.5;
    cube.style.setProperty('--cx', `${(-py * 22).toFixed(1)}deg`);
    cube.style.setProperty('--cy', `${(px * 26).toFixed(1)}deg`);
  }, { passive: true });
  visual.addEventListener('pointerleave', () => {
    cube.style.setProperty('--cx', '0deg');
    cube.style.setProperty('--cy', '0deg');
  });
}

function initEffects() {
  const progress = el('scrollProgress');
  const updateProgress = () => {
    if (!progress) return;
    const doc = document.documentElement;
    const max = doc.scrollHeight - doc.clientHeight;
    progress.style.width = (max > 0 ? (doc.scrollTop / max) * 100 : 0) + '%';
  };
  window.addEventListener('scroll', updateProgress, { passive: true });
  window.addEventListener('resize', updateProgress);
  updateProgress();

  if (reduceMotion) return;
  let frame = 0;
  document.addEventListener('pointermove', (event) => {
    document.body.classList.add('has-pointer');
    if (frame) return;
    frame = requestAnimationFrame(() => {
      const root = document.documentElement;
      root.style.setProperty('--mx', event.clientX + 'px');
      root.style.setProperty('--my', event.clientY + 'px');
      root.style.setProperty('--px', ((event.clientX / window.innerWidth) - 0.5).toFixed(3));
      root.style.setProperty('--py', ((event.clientY / window.innerHeight) - 0.5).toFixed(3));
      frame = 0;
    });
  }, { passive: true });
  document.addEventListener('pointerleave', () => document.body.classList.remove('has-pointer'));
}

async function ensureTabAuth() {
  if (CLOUD) {
    if (AsuCrypto.isUnlocked()) return true;
    location.replace(BASE + 'login.html?cloud=1&next=' + encodeURIComponent(location.pathname + '?cloud=1'));
    return false;
  }
  if (sessionStorage.getItem('asu_auth_token')) return true;
  try {
    await fetch('/api/auth/logout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
  } catch (_) { }
  const next = location.pathname === '/mobile.html' ? '/mobile.html' : '/asu.html';
  location.replace('/login.html?next=' + encodeURIComponent(next));
  return false;
}

async function applySiteConfig() {
  try {
    let cfg;
    if (CLOUD) {
      const bundle = await fetchCloudBundle();
      cfg = bundle.site;
    } else {
      const response = await fetch('/api/site', { cache: 'no-store' });
      if (!response.ok) return;
      cfg = await response.json();
    }
    if (!cfg) return;
    state.siteConfig = cfg;

    if (window.DesignSystem && typeof window.DesignSystem.apply === 'function') {
      window.DesignSystem.apply(cfg);
    } else {
      const fallback = cfg.common || cfg;
      const root = document.documentElement;
      if (fallback.accent) root.style.setProperty('--violet', fallback.accent);
      if (fallback.accent2) root.style.setProperty('--pink', fallback.accent2);
    }

    const common = cfg.common || cfg;
    if (common.title) {
      const brand = document.querySelector('.brand-name');
      if (brand) brand.textContent = common.title;
    }
    if (common.subtitle) {
      const sub = document.querySelector('.brand-sub');
      if (sub) sub.textContent = common.subtitle;
    }
    if (common.group) {
      const chip = document.querySelector('.group-chip');
      if (chip) chip.textContent = common.group;
    }

    document.body.classList.toggle('no-sparkles', common.showSparkles === false);
    if (common.showCubeGifs === false) {
      document.querySelectorAll('.cube .face').forEach((face) => face.style.removeProperty('--gif'));
    }

    return cfg;
  } catch (_) {
    return null;
  }
}


async function init() {
  if (!(await ensureTabAuth())) return;
  const config = await applySiteConfig();
  initEvents();
  initTilt();
  initCubeTilt();
  shuffleCubeGifs();
  window.setInterval(shuffleCubeGifs, 10 * 60 * 1000);
  initEffects();
  showSkeleton();
  loadData().then(() => {
    observeReveals(document);
    moveTabIndicator();
  });
  // Reads only the local JSON file — cheap, so check every minute.
  window.setInterval(loadData, Math.max(15, Number(config && config.pageRefreshSeconds) || 60) * 1000);
}

document.addEventListener('DOMContentLoaded', init);
