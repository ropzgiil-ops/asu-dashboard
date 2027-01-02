'use strict';

(function initAdmin() {
  const el = (id) => document.getElementById(id);
  const CLOUD = location.hostname.endsWith('github.io') || location.search.includes('cloud=1');
  const BASE = CLOUD ? location.pathname.replace(/\/[^/]*$/, '/') : '/';
  const LOG_KEY = 'asu_admin_log_v1';
  const state = { bundle: null, blob: null, localStats: null, localConfig: null };

  function toast(message, tone = 'info') {
    const host = el('toastHost');
    if (!host) return;
    const node = document.createElement('div');
    node.className = `toast toast-${tone}`;
    node.innerHTML = '<span class="toast-dot"></span><span class="toast-text"></span>';
    node.querySelector('.toast-text').textContent = message;
    host.appendChild(node);
    requestAnimationFrame(() => node.classList.add('in'));
    setTimeout(() => { node.classList.remove('in'); setTimeout(() => node.remove(), 400); }, 3800);
  }

  async function api(path, method = 'GET', body = null) {
    const options = { method, cache: 'no-store', headers: {} };
    if (body !== null) {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }
    const response = await fetch(path, options);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
    return data;
  }

  function count(node, value) { if (node) node.textContent = String(Number(value) || 0); }

  function logAction(action, detail = '') {
    try {
      const log = JSON.parse(localStorage.getItem(LOG_KEY) || '[]');
      log.unshift({ time: Math.floor(Date.now() / 1000), action, detail: String(detail).slice(0, 160) });
      localStorage.setItem(LOG_KEY, JSON.stringify(log.slice(0, 200)));
      renderLog();
    } catch (_) { /* storage may be unavailable */ }
  }

  function showLogin() {
    el('adminLogin').classList.remove('hidden');
    el('adminContent').classList.add('hidden');
    el('adminPinInput').focus();
  }

  function showContent() {
    el('adminLogin').classList.add('hidden');
    el('adminContent').classList.remove('hidden');
  }

  function switchSection(name) {
    document.querySelectorAll('.admin-tab').forEach((b) => b.classList.toggle('active', b.dataset.section === name));
    document.querySelectorAll('[data-panel]').forEach((p) => p.classList.toggle('hidden', p.dataset.panel !== name));
  }

  function download(name, text, type = 'application/json') {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function copy(text, message) {
    try {
      await navigator.clipboard.writeText(text);
      toast(message || 'Скопировано', 'success');
    } catch (_) {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      toast(message || 'Скопировано', 'success');
    }
  }

  function chart(host, rows) {
    if (!host) return;
    host.replaceChildren();
    if (!rows.length) { host.textContent = 'Нет данных'; return; }
    const max = Math.max(1, ...rows.map((r) => r.value));
    for (const row of rows) {
      const line = document.createElement('div');
      line.className = 'chart-row';
      line.innerHTML = '<span></span><div class="chart-bar"><i></i></div><b></b>';
      line.querySelector('span').textContent = row.label;
      line.querySelector('span').title = row.label;
      line.querySelector('.chart-bar i').style.width = `${(row.value / max) * 100}%`;
      line.querySelector('b').textContent = String(row.value);
      host.appendChild(line);
    }
  }

  function asu() { return (state.bundle && state.bundle.asu) || {}; }
  function siteCfg() { return (state.bundle && state.bundle.site) || {}; }

  function renderOverview() {
    const a = asu();
    const stats = (state.bundle && state.bundle.adminStats) || {};
    const s = stats.stats || {};
    const d = stats.data || {};
    count(el('statRequests'), s.totalRequests);
    count(el('statApi'), s.apiRequests);
    count(el('statRefreshes'), s.refreshes);
    count(el('statSessions'), s.sessions);
    count(el('statAdmin'), s.adminLogins);
    count(el('statAssignments'), d.assignments || (a.assignments || []).length);
    count(el('statGrades'), d.grades || (a.grades || []).length);
    const tt = a.timetable || {};
    count(el('statSchedule'), (d.scheduleNow || 0) + (d.scheduleNext || 0) || (tt.current || []).length + (tt.next || []).length);

    const last = Number(d.lastCheck || a.lastCheck || 0);
    const when = last ? new Date(last * 1000).toLocaleString('ru-RU') : '—';
    el('adminServerTime').textContent = when;
    const hours = last ? Math.round((Date.now() / 1000 - last) / 360) / 10 : null;
    el('freshBadge').textContent = hours === null ? 'Давность: нет данных' : `Давность: ${hours} ч`;
    el('freshBadge').classList.toggle('is-warn', hours !== null && hours > 6);
    el('modeBadge').textContent = CLOUD ? 'Облачный режим' : 'Локальный сервер';
    el('keyBadge').textContent = CLOUD ? 'Ключ в этой вкладке' : 'Сессия сервера';

    el('adminStatusLine').textContent = a.connected === false
      ? `Нет связи с порталом: ${a.lastError || 'неизвестная ошибка'}`
      : `Снимок от ${when} · заданий ${(a.assignments || []).length}, оценок ${(a.grades || []).length}, уведомлений ${(a.notifications || []).length}`;
    el('adminDataLine').textContent = `Посещений ${(d.attendance || 0)} · расписание ${(tt.current || []).length}/${(tt.next || []).length} · обновление раз ${Math.round(Number((state.localConfig && state.localConfig.asuPollSeconds) || 18000) / 3600)} ч`;

    const paths = Object.entries(s.paths || {}).sort((x, y) => y[1] - x[1]).slice(0, 8)
      .map(([label, value]) => ({ label, value }));
    chart(el('adminPathChart'), paths);

    const list = a.assignments || [];
    const open = list.filter((item) => item.canSubmit).length;
    const closed = list.filter((item) => item.submitted).length;
    chart(el('statusChart'), [
      { label: 'К сдаче', value: open },
      { label: 'Сдано', value: closed },
      { label: 'Прочее', value: Math.max(0, list.length - open - closed) },
    ]);

    const buckets = { '2': 0, '3': 0, '4': 0, '5': 0, 'другое': 0 };
    for (const g of a.grades || []) {
      const v = String(g.gradeValue ?? g.grade ?? '').trim();
      if (buckets[v] !== undefined) buckets[v]++;
      else buckets['другое']++;
    }
    chart(el('gradeChart'), Object.entries(buckets).map(([label, value]) => ({ label, value })));

    const refreshList = el('adminRefreshList');
    refreshList.replaceChildren();
    for (const entry of (s.lastRefreshes || []).slice(0, 8)) {
      const row = document.createElement('div');
      row.className = `refresh-entry ${entry.ok ? 'ok' : ''}`;
      const time = document.createElement('span');
      time.textContent = new Date(entry.time * 1000).toLocaleString('ru-RU');
      const label = document.createElement('b');
      label.textContent = entry.ok ? 'запущено' : 'ошибка';
      row.append(time, label);
      refreshList.appendChild(row);
    }
    if (!refreshList.children.length) refreshList.textContent = 'Обновлений пока не было.';
  }

  function dataRecords(category) {
    const a = asu();
    if (category === 'assignments') return a.assignments || [];
    if (category === 'grades') return a.grades || [];
    if (category === 'notifications') return a.notifications || [];
    if (category === 'attendance') {
      const att = a.attendance || {};
      return (att.byCourse || []).flatMap((course) => {
        const marks = course.marks || course.rows || course.records || [];
        if (!marks.length) return [{ ...course, course: course.course || course.title || '', mark: 'нет отметок' }];
        return marks.map((row) => ({ ...row, course: course.course || course.title || '' }));
      });
    }
    if (category === 'schedule') return [...(a.timetable?.current || []), ...(a.timetable?.next || [])];
    return [];
  }

  function renderData() {
    const category = el('dataCategory').value;
    const query = el('dataSearch').value.trim().toLowerCase();
    const records = dataRecords(category).filter((item) => {
      if (!query) return true;
      return JSON.stringify(item).toLowerCase().includes(query);
    });
    const host = el('dataList');
    host.replaceChildren();
    count(el('dataCount'), records.length);
    for (const item of records.slice(0, 250)) {
      const row = document.createElement('div');
      row.className = 'data-item';
      const title = document.createElement('b');
      title.textContent = item.title || item.subject || item.course || item.name || 'Запись';
      const meta = document.createElement('span');
      const bits = [item.course, item.deadline, item.date, item.day, item.kind, item.grade, item.percent]
        .filter((v) => v !== undefined && v !== null && v !== '')
        .slice(0, 4);
      meta.textContent = bits.join(' · ') || category;
      row.append(title, meta);
      host.appendChild(row);
    }
    if (!records.length) host.textContent = 'Ничего не найдено.';
    else if (records.length > 250) {
      const note = document.createElement('p');
      note.className = 'hint small';
      note.textContent = `Показано 250 из ${records.length}. Экспорт содержит все записи.`;
      host.appendChild(note);
    }
  }

  function configFromForm() {
    return {
      title: el('cfgTitle').value.trim(),
      subtitle: el('cfgSubtitle').value.trim(),
      group: el('cfgGroup').value.trim(),
      accent: el('cfgAccent').value,
      accent2: el('cfgAccent2').value,
      pageRefreshSeconds: Number(el('cfgPageRefresh').value) || 60,
      asuPollSeconds: Math.round((Number(el('cfgPollHours')?.value) || 5) * 3600),
      showCubeGifs: el('cfgGifs').checked,
      showSparkles: el('cfgSparkles').checked,
    };
  }

  function renderConfigPreview() {
    const host = el('configPreview');
    if (!host) return;
    host.replaceChildren();
    const cfg = ((configFromForm().site || {}).common) || {};
    const title = document.createElement('strong');
    title.textContent = cfg.title || 'АСУ.HOMEWORK';
    const sub = document.createElement('span');
    sub.textContent = cfg.subtitle || 'задания, оценки и посещения портала';
    const chip = document.createElement('em');
    chip.textContent = cfg.group || '2.510-2';
    host.style.setProperty('--preview-accent', cfg.accent);
    host.style.setProperty('--preview-accent2', cfg.accent2);
    host.append(title, sub, chip);
  }

  function fillConfigForm() {
    const cfg = Object.assign({
      title: '', subtitle: '', group: '', accent: '#8b5cf6', accent2: '#ec4899',
      pageRefreshSeconds: 60, showCubeGifs: true, showSparkles: true,
    }, siteCfg());
    el('cfgTitle').value = cfg.title || '';
    el('cfgSubtitle').value = cfg.subtitle || '';
    el('cfgGroup').value = cfg.group || '';
    el('cfgAccent').value = cfg.accent || '#8b5cf6';
    el('cfgAccent2').value = cfg.accent2 || '#ec4899';
    el('cfgPageRefresh').value = cfg.pageRefreshSeconds || 60;
    if (el('cfgPollHours')) {
      el('cfgPollHours').value = Math.round((Number(state.localConfig?.asuPollSeconds || 18000) / 3600) * 10) / 10;
    }
    el('cfgGifs').checked = cfg.showCubeGifs !== false;
    el('cfgSparkles').checked = cfg.showSparkles !== false;
    renderConfigPreview();
  }

  function renderLog() {
    const host = el('logList');
    if (!host) return;
    let log = [];
    try { log = JSON.parse(localStorage.getItem(LOG_KEY) || '[]'); } catch (_) { }
    count(el('logCount'), log.length);
    host.replaceChildren();
    for (const entry of log.slice(0, 100)) {
      const row = document.createElement('div');
      row.className = 'log-row';
      const time = document.createElement('time');
      time.textContent = new Date(entry.time * 1000).toLocaleString('ru-RU');
      const action = document.createElement('b');
      action.textContent = entry.action;
      const detail = document.createElement('span');
      detail.textContent = entry.detail || '';
      row.append(time, action, detail);
      host.appendChild(row);
    }
    if (!log.length) host.textContent = 'Журнал пуст.';
  }

  async function loadAll() {
    if (CLOUD) {
      el('adminLoginHint').textContent = 'Введите пароль сайта (пароль портала АСУ).';
      if (!AsuCrypto.isUnlocked()) {
        location.replace(BASE + 'login.html?cloud=1&next=' + encodeURIComponent(location.pathname + '?cloud=1'));
        return;
      }
      showContent();
      el('bundleFile').hidden = false;
      const blob = await AsuCrypto.fetchBundle();
      const bundle = await AsuCrypto.decryptWithStoredKey(blob);
      if (!bundle || bundle.v !== 1) throw new Error('неизвестный формат снимка');
      state.blob = blob;
      state.bundle = bundle;
  window.__ASU_BASE_SETTINGS__ = (state.bundle && state.bundle.settings) || { asuPollSeconds: 18000, site: (state.bundle && state.bundle.site) || {} };
  window.__ASU_SITE_CONFIG__ = (state.bundle && state.bundle.site) || {};
  if (window.DesignSystem && state.bundle && state.bundle.site) {
    window.DesignSystem.apply(state.bundle.site);
  }
  if (window.DesignAdmin && !window.__DESIGN_ADMIN_INIT__) {
    window.__DESIGN_ADMIN_INIT__ = true;
    window.DesignAdmin.init({ getBaseConfig: () => window.__ASU_BASE_SETTINGS__, toast, log: logAction, CLOUD, BASE, download, copy });
  }
      el('configNote').textContent = 'В облаке настройки меняются через репозиторий GitHub. Скачайте settings.json и залейте его в data/settings.json.';
      for (const id of ['saveConfigBtn', 'changePinBtn', 'changeAdminPinBtn', 'clearSessionsBtn']) {
        el(id).disabled = true;
        el(id).title = 'Доступно только на локальном сервере';
      }
    } else {
      el('adminLoginHint').textContent = 'Введите админ-код (по умолчанию совпадает с PIN сайта).';
      const [data, stats, config] = await Promise.all([
        api('/api/asu'), api('/api/admin/stats'), api('/api/admin/config'),
      ]);
      showContent();
      state.bundle = { asu: data, site: config.site || {}, adminStats: stats };
  window.__ASU_BASE_SETTINGS__ = config || { asuPollSeconds: 18000, site: (state.bundle && state.bundle.site) || {} };
  window.__ASU_SITE_CONFIG__ = (state.bundle && state.bundle.site) || {};
  if (window.DesignSystem && state.bundle && state.bundle.site) {
    window.DesignSystem.apply(state.bundle.site);
  }
  if (window.DesignAdmin && !window.__DESIGN_ADMIN_INIT__) {
    window.__DESIGN_ADMIN_INIT__ = true;
    window.DesignAdmin.init({ getBaseConfig: () => window.__ASU_BASE_SETTINGS__, toast, log: logAction, CLOUD, BASE, download, copy });
  }
      state.localStats = stats;
      state.localConfig = config.settings || {};
      el('configNote').textContent = 'Изменения сохраняются на локальном сервере.';
      el('bundleFile').hidden = true;
    }
    fillConfigForm();
    renderOverview();
    renderData();
    renderLog();
    logAction(CLOUD ? 'Открыта облачная админка' : 'Открыта локальная админка');
  }

  document.querySelectorAll('.admin-tab').forEach((button) => {
    button.addEventListener('click', () => switchSection(button.dataset.section));
  });

  el('adminLoginForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const pin = el('adminPinInput').value.trim();
    try {
      const result = await api('/api/admin/auth', 'POST', { pin });
      if (!result.ok) throw new Error('bad pin');
      sessionStorage.setItem('asu_admin_token', result.token);
      el('adminPinInput').value = '';
      el('adminLoginError').classList.add('hidden');
      await loadAll();
      toast('Добро пожаловать в админку', 'success');
    } catch (_) {
      el('adminLoginError').classList.remove('hidden');
    }
  });

  el('adminRefreshBtn').addEventListener('click', () => el('forceRefreshBtn').click());

  el('forceRefreshBtn').addEventListener('click', async () => {
    if (CLOUD) {
      try {
        const blob = await AsuCrypto.fetchBundle();
        const bundle = await AsuCrypto.decryptWithStoredKey(blob);
        state.blob = blob;
        state.bundle = bundle;
        renderOverview();
        renderData();
        toast('Снимок перечитан из облака', 'success');
        logAction('Облачный снимок перечитан');
      } catch (error) { toast('Ошибка: ' + error.message, 'error'); }
      return;
    }
    try {
      const result = await api('/api/asu/refresh', 'POST', {});
      toast(result.started ? 'Полное обновление запущено' : 'Обновление уже идёт', 'info');
      for (let i = 0; i < 150; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        const status = await api('/api/asu/refresh/status');
        if (status.state !== 'Running') break;
      }
      await loadAll();
      toast('Обновление завершено', 'success');
      logAction('Запущено полное обновление');
    } catch (error) { toast('Ошибка обновления: ' + error.message, 'error'); }
  });

  el('dataCategory').addEventListener('change', renderData);
  el('dataSearch').addEventListener('input', renderData);

  el('dataExportJson').addEventListener('click', () => {
    const category = el('dataCategory').value;
    download(`asu-${category}.json`, JSON.stringify(dataRecords(category), null, 2));
    logAction('Экспорт JSON', category);
  });

  el('dataExportCsv').addEventListener('click', () => {
    const records = dataRecords(el('dataCategory').value);
    const keys = [...new Set(records.flatMap((r) => Object.keys(r)))].slice(0, 20);
    const cell = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
    const csv = [keys.map(cell).join(';'), ...records.map((r) => keys.map((k) => cell(r[k])).join(';'))].join('\r\n');
    download(`asu-${el('dataCategory').value}.csv`, '\ufeff' + csv, 'text/csv;charset=utf-8');
    logAction('Экспорт CSV', `${records.length} записей`);
  });

  ['cfgTitle', 'cfgSubtitle', 'cfgGroup', 'cfgAccent', 'cfgAccent2', 'cfgPageRefresh', 'cfgGifs', 'cfgSparkles']
    .forEach((id) => el(id)?.addEventListener('input', renderConfigPreview));

  el('saveConfigBtn').addEventListener('click', async () => {
    try {
      await api('/api/admin/settings', 'POST', configFromForm());
      toast('Настройки сохранены', 'success');
      logAction('Настройки сохранены');
      await loadAll();
    } catch (error) { toast('Ошибка сохранения: ' + error.message, 'error'); }
  });

  el('downloadConfigBtn').addEventListener('click', () => {
    download('settings.json', JSON.stringify(configFromForm(), null, 2));
    logAction('Скачан settings.json');
  });

  el('copyConfigBtn').addEventListener('click', () => {
    copy(JSON.stringify(configFromForm(), null, 2), 'JSON настроек скопирован');
    logAction('Скопирован JSON настроек');
  });

  el('verifyKeyBtn').addEventListener('click', async () => {
    if (!CLOUD) { el('verifyKeyResult').textContent = 'Локальный сервер проверяет доступ сам.'; return; }
    try {
      const blob = await AsuCrypto.fetchBundle();
      await AsuCrypto.decryptWithStoredKey(blob);
      const key = await AsuCrypto.loadKey();
      const raw = await crypto.subtle.exportKey('raw', key);
      const digest = await crypto.subtle.digest('SHA-256', raw);
      const fingerprint = [...new Uint8Array(digest)].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('');
      el('verifyKeyResult').textContent = `Доступ подтверждён. Отпечаток ключа: ${fingerprint}`;
      logAction('Проверка ключа', fingerprint);
    } catch (error) {
      el('verifyKeyResult').textContent = 'Ключ не подходит: ' + error.message;
    }
  });

  el('pinHashBtn').addEventListener('click', async () => {
    const value = el('pinHashInput').value.trim();
    if (!value) { toast('Введите PIN', 'error'); return; }
    const bytes = new TextEncoder().encode('asu-pin-v1:' + value);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    el('pinHashResult').textContent = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    logAction('Рассчитан хэш PIN');
  });

  el('changePinBtn').addEventListener('click', async () => {
    const pin = el('newSitePin').value.trim();
    if (!/^\d{8}$/.test(pin)) { toast('Нужно ровно 8 цифр', 'error'); return; }
    try {
      await api('/api/admin/pin', 'POST', { pin });
      el('newSitePin').value = '';
      toast('PIN сайта изменён', 'success');
      logAction('Изменён PIN сайта');
    } catch (error) { toast('Ошибка: ' + error.message, 'error'); }
  });

  el('changeAdminPinBtn').addEventListener('click', async () => {
    const pin = el('newAdminPin').value.trim();
    if (!/^\d{8}$/.test(pin)) { toast('Нужно ровно 8 цифр', 'error'); return; }
    try {
      await api('/api/admin/adminpin', 'POST', { pin });
      el('newAdminPin').value = '';
      toast('Админ-код изменён', 'success');
      logAction('Изменён админ-код');
    } catch (error) { toast('Ошибка: ' + error.message, 'error'); }
  });

  el('clearSessionsBtn').addEventListener('click', async () => {
    try {
      await api('/api/admin/sessions', 'POST', {});
      sessionStorage.removeItem('asu_admin_token');
      sessionStorage.removeItem('asu_auth_token');
      toast('Все сессии сброшены', 'success');
      logAction('Сессии сброшены');
      location.reload();
    } catch (error) { toast('Ошибка: ' + error.message, 'error'); }
  });

  el('adminLogoutBtn').addEventListener('click', async () => {
    try { await api('/api/admin/logout', 'POST', {}); } catch (_) { }
    sessionStorage.removeItem('asu_admin_token');
    showLogin();
  });

  el('integrityBtn').addEventListener('click', async () => {
    const host = el('integrityResult');
    host.replaceChildren();
    const a = asu();
    const checks = [
      ['Снимок загружен', !!a && Object.keys(a).length > 0],
      [`Задания (${(a.assignments || []).length})`, (a.assignments || []).length > 10],
      [`Оценки (${(a.grades || []).length})`, (a.grades || []).length >= 0],
      [`Уведомления (${(a.notifications || []).length})`, Array.isArray(a.notifications)],
      [`Расписание (${(a.timetable?.current || []).length})`, Array.isArray(a.timetable?.current)],
      [`Посещаемость (${(a.attendance?.byCourse || []).length})`, Array.isArray(a.attendance?.byCourse)],
      ['Время обновления', Number(a.lastCheck || 0) > 0],
    ];
    const last = Number(a.lastCheck || 0);
    checks.push(['Давность ≤ 6 ч', last > 0 && (Date.now() / 1000 - last) < 21600]);
    checks.push(['Нет открытых данных в публикации', CLOUD]);
    for (const [label, ok] of checks) {
      const row = document.createElement('div');
      row.className = `check-row ${ok ? 'ok' : 'warn'}`;
      row.textContent = `${ok ? '✓' : '!'} ${label}`;
      host.appendChild(row);
    }
    logAction('Проверка целостности', `${checks.filter((c) => c[1]).length}/${checks.length}`);
  });

  el('exportPlainBtn').addEventListener('click', () => {
    download('asu-plain.json', JSON.stringify(state.bundle, null, 2));
    logAction('Экспорт расшифрованного снимка');
  });

  el('exportEncBtn').addEventListener('click', async () => {
    try {
      const blob = state.blob || await AsuCrypto.fetchBundle();
      download('app.enc.json', JSON.stringify(blob, null, 2));
      logAction('Экспорт зашифрованного bundle');
    } catch (error) { toast('Ошибка: ' + error.message, 'error'); }
  });

  el('bundleFile').addEventListener('change', async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      const blob = JSON.parse(await file.text());
      const bundle = await AsuCrypto.decryptWithStoredKey(blob);
      el('bundleFileResult').textContent = `OK: заданий ${(bundle.asu?.assignments || []).length}, оценок ${(bundle.asu?.grades || []).length}`;
      logAction('Проверен внешний bundle', file.name);
    } catch (error) {
      el('bundleFileResult').textContent = 'Ошибка: ' + error.message;
    }
  });

  el('copyLinksBtn').addEventListener('click', async () => {
    const root = CLOUD ? location.origin + BASE : location.origin + '/';
    await copy([root + 'mobile.html', root + 'asu.html', root + 'admin.html'].join('\n'), 'Ссылки скопированы');
    el('linkBox').textContent = [root + 'mobile.html', root + 'asu.html', root + 'admin.html'].join('\n');
    logAction('Скопированы ссылки');
  });

  el('clearLocalBtn').addEventListener('click', () => {
    localStorage.removeItem(LOG_KEY);
    sessionStorage.removeItem(AsuCrypto.KEY_NAME);
    sessionStorage.removeItem('asu_auth_token');
    sessionStorage.removeItem('asu_admin_token');
    toast('Локальный кэш очищен', 'success');
    location.replace(BASE + 'login.html' + (CLOUD ? '?cloud=1' : ''));
  });

  el('logExportBtn').addEventListener('click', () => {
    download('asu-admin-log.json', localStorage.getItem(LOG_KEY) || '[]');
    logAction('Экспорт журнала');
  });

  el('logClearBtn').addEventListener('click', () => {
    localStorage.removeItem(LOG_KEY);
    renderLog();
    toast('Журнал очищен', 'success');
  });

  const animPanel = el('animPanel');
  if (animPanel) animPanel.addEventListener('click', (event) => {
    const button = event.target.closest('[data-anim-id]');
    if (button) logAction('Смена анимации куба', button.dataset.animId);
  });

  (async function start() {
    renderLog();
    if (CLOUD) { try { await loadAll(); } catch (error) { toast('Ошибка загрузки: ' + error.message, 'error'); } return; }
    try {
      const status = await api('/api/admin/status');
      if (!status.authorized || !sessionStorage.getItem('asu_admin_token')) { showLogin(); return; }
      await loadAll();
    } catch (_) { showLogin(); }
  })();
})();
