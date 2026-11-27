'use strict';

(function initAdmin() {
  const el = (id) => document.getElementById(id);
  const CLOUD = location.hostname.endsWith('github.io') || location.search.includes('cloud=1');
  const BASE = CLOUD ? location.pathname.replace(/\/[^/]*$/, '/') : '/';

  function toast(message, tone = 'info') {
    const host = el('toastHost');
    if (!host) return;
    const node = document.createElement('div');
    node.className = `toast toast-${tone}`;
    node.innerHTML = '<span class="toast-dot"></span><span class="toast-text"></span>';
    node.querySelector('.toast-text').textContent = message;
    host.appendChild(node);
    requestAnimationFrame(() => node.classList.add('in'));
    setTimeout(() => {
      node.classList.remove('in');
      setTimeout(() => node.remove(), 400);
    }, 3800);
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

  function count(node, value) {
    if (!node) return;
    node.textContent = String(Number(value) || 0);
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

  async function loadStats() {
    try {
      const data = await api('/api/admin/stats');
      const s = data.stats || {};
      const d = data.data || {};
      count(el('statRequests'), s.totalRequests);
      count(el('statApi'), s.apiRequests);
      count(el('statRefreshes'), s.refreshes);
      count(el('statSessions'), s.sessions);
      count(el('statAdmin'), s.adminLogins);
      count(el('statAssignments'), d.assignments);
      count(el('statGrades'), d.grades);
      count(el('statSchedule'), Number(d.scheduleNow || 0) + Number(d.scheduleNext || 0));

      const time = data.serverTime ? new Date(data.serverTime * 1000).toLocaleString('ru-RU') : '—';
      el('adminServerTime').textContent = time;
      el('adminStatusLine').textContent = d.connected
        ? `Синхронизация: ${d.lastCheck ? new Date(d.lastCheck * 1000).toLocaleString('ru-RU') : '—'} · заданий ${d.assignments}, оценок ${d.grades}, расписание ${d.scheduleNow}/${d.scheduleNext}`
        : `Нет связи с порталом: ${d.lastError || 'неизвестная ошибка'}`;
      el('adminDataLine').textContent = `Последняя проверка: ${d.lastCheck ? new Date(d.lastCheck * 1000).toLocaleString('ru-RU') : '—'} · посещений ${d.attendance} · уведомлений ${d.notifications} · опрос раз ${Math.round(Number(data.settings.asuPollSeconds || 18000) / 3600)} ч`;

      const paths = Object.entries(s.paths || {}).sort((a, b) => b[1] - a[1]).slice(0, 8);
      const max = Math.max(1, ...paths.map((p) => p[1]));
      const chart = el('adminPathChart');
      chart.replaceChildren();
      for (const [path, value] of paths) {
        const row = document.createElement('div');
        row.className = 'chart-row';
        row.innerHTML = '<span></span><div class="chart-bar"><i></i></div><b></b>';
        row.querySelector('span').textContent = path;
        row.querySelector('span').title = path;
        row.querySelector('.chart-bar i').style.width = `${(value / max) * 100}%`;
        row.querySelector('b').textContent = String(value);
        chart.appendChild(row);
      }
      if (!paths.length) chart.textContent = 'Пока нет запросов.';

      const list = el('adminRefreshList');
      list.replaceChildren();
      const refreshes = (s.lastRefreshes || []).slice(0, 8);
      for (const entry of refreshes) {
        const row = document.createElement('div');
        row.className = `refresh-entry ${entry.ok ? 'ok' : ''}`;
        const when = document.createElement('span');
        when.textContent = new Date(entry.time * 1000).toLocaleString('ru-RU');
        const state = document.createElement('b');
        state.textContent = entry.ok ? 'запущено' : 'ошибка';
        row.append(when, state);
        list.appendChild(row);
      }
      if (!refreshes.length) list.textContent = 'Обновлений пока не было.';
    } catch (error) {
      toast('Не удалось загрузить статистику: ' + error.message, 'error');
    }
  }

  async function loadConfig() {
    try {
      const data = await api('/api/admin/config');
      const site = data.site || {};
      const settings = data.settings || {};
      el('cfgTitle').value = site.title || '';
      el('cfgSubtitle').value = site.subtitle || '';
      el('cfgGroup').value = site.group || '';
      el('cfgAccent').value = site.accent || '#8b5cf6';
      el('cfgAccent2').value = site.accent2 || '#ec4899';
      el('cfgPageRefresh').value = site.pageRefreshSeconds || 60;
      el('cfgPollHours').value = Math.round((Number(settings.asuPollSeconds || 18000) / 3600) * 10) / 10;
      el('cfgGifs').checked = site.showCubeGifs !== false;
      el('cfgSparkles').checked = site.showSparkles !== false;
    } catch (error) {
      toast('Не удалось загрузить настройки: ' + error.message, 'error');
    }
  }

  async function saveConfig() {
    try {
      const body = {
        title: el('cfgTitle').value.trim(),
        subtitle: el('cfgSubtitle').value.trim(),
        group: el('cfgGroup').value.trim(),
        accent: el('cfgAccent').value,
        accent2: el('cfgAccent2').value,
        pageRefreshSeconds: Number(el('cfgPageRefresh').value) || 60,
        asuPollSeconds: Math.round((Number(el('cfgPollHours').value) || 5) * 3600),
        showCubeGifs: el('cfgGifs').checked,
        showSparkles: el('cfgSparkles').checked,
      };
      await api('/api/admin/settings', 'POST', body);
      toast('Настройки сохранены', 'success');
      await loadStats();
    } catch (error) {
      toast('Ошибка сохранения: ' + error.message, 'error');
    }
  }

  async function loadCloud() {
    if (!AsuCrypto.isUnlocked()) {
      location.replace(BASE + 'login.html?cloud=1&next=' + encodeURIComponent(location.pathname + '?cloud=1'));
      return;
    }
    showContent();
    try {
      const blob = await AsuCrypto.fetchBundle();
      const bundle = await AsuCrypto.decryptWithStoredKey(blob);
      const stats = bundle.adminStats || {};
      const site = bundle.site || {};
      const s = stats.stats || {};
      const d = stats.data || {};
      count(el('statRequests'), s.totalRequests);
      count(el('statApi'), s.apiRequests);
      count(el('statRefreshes'), s.refreshes);
      count(el('statSessions'), s.sessions);
      count(el('statAdmin'), s.adminLogins);
      count(el('statAssignments'), d.assignments);
      count(el('statGrades'), d.grades);
      count(el('statSchedule'), Number(d.scheduleNow || 0) + Number(d.scheduleNext || 0));
      el('adminStatusLine').textContent = `Облачный режим · последнее обновление: ${d.lastCheck ? new Date(d.lastCheck * 1000).toLocaleString('ru-RU') : '—'}`;
      el('adminDataLine').textContent = `Заданий ${d.assignments}, оценок ${d.grades}, посещений ${d.attendance}, расписание ${d.scheduleNow}/${d.scheduleNext}`;
      el('cfgTitle').value = site.title || '';
      el('cfgSubtitle').value = site.subtitle || '';
      el('cfgGroup').value = site.group || '';
      el('cfgAccent').value = site.accent || '#8b5cf6';
      el('cfgAccent2').value = site.accent2 || '#ec4899';
      el('cfgPageRefresh').value = site.pageRefreshSeconds || 60;
      el('cfgGifs').checked = site.showCubeGifs !== false;
      el('cfgSparkles').checked = site.showSparkles !== false;
      for (const id of ['saveConfigBtn', 'forceRefreshBtn', 'adminRefreshBtn', 'changePinBtn', 'changeAdminPinBtn', 'clearSessionsBtn', 'adminLogoutBtn']) {
        el(id).disabled = true;
        el(id).title = 'В облачном режиме изменения вносятся в репозитории GitHub';
      }
      toast('Облачный режим: админ-панель работает в режиме просмотра', 'info');
    } catch (error) {
      toast('Не удалось загрузить облачную статистику: ' + error.message, 'error');
    }
  }

  async function checkAuth() {
    if (CLOUD) { await loadCloud(); return; }
    try {
      const status = await api('/api/admin/status');
      if (!status.authorized || !sessionStorage.getItem('asu_admin_token')) {
        showLogin();
        return;
      }
      showContent();
      await Promise.all([loadStats(), loadConfig()]);
    } catch (error) {
      showLogin();
    }
  }

  el('adminLoginForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const pin = el('adminPinInput').value.trim();
    try {
      const result = await api('/api/admin/auth', 'POST', { pin });
      if (!result.ok) throw new Error('bad pin');
      sessionStorage.setItem('asu_admin_token', result.token);
      el('adminPinInput').value = '';
      el('adminLoginError').classList.add('hidden');
      showContent();
      await Promise.all([loadStats(), loadConfig()]);
      toast('Добро пожаловать в админку', 'success');
    } catch (_) {
      el('adminLoginError').classList.remove('hidden');
    }
  });

  el('saveConfigBtn').addEventListener('click', saveConfig);

  el('adminRefreshBtn').addEventListener('click', () => el('forceRefreshBtn').click());
  el('forceRefreshBtn').addEventListener('click', async () => {
    try {
      const result = await api('/api/asu/refresh', 'POST', {});
      toast(result.started ? 'Полное обновление запущено' : 'Обновление уже идёт', 'info');
      for (let i = 0; i < 150; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        const status = await api('/api/asu/refresh/status');
        if (status.state !== 'Running') break;
      }
      await loadStats();
      toast('Обновление завершено', 'success');
    } catch (error) {
      toast('Ошибка обновления: ' + error.message, 'error');
    }
  });

  el('changePinBtn').addEventListener('click', async () => {
    const pin = el('newSitePin').value.trim();
    if (!/^\d{8}$/.test(pin)) { toast('Нужно ровно 8 цифр', 'error'); return; }
    try {
      await api('/api/admin/pin', 'POST', { pin });
      el('newSitePin').value = '';
      toast('PIN сайта изменён, сессии сброшены', 'success');
    } catch (error) { toast('Ошибка: ' + error.message, 'error'); }
  });

  el('changeAdminPinBtn').addEventListener('click', async () => {
    const pin = el('newAdminPin').value.trim();
    if (!/^\d{8}$/.test(pin)) { toast('Нужно ровно 8 цифр', 'error'); return; }
    try {
      await api('/api/admin/adminpin', 'POST', { pin });
      el('newAdminPin').value = '';
      toast('Админ-код изменён', 'success');
    } catch (error) { toast('Ошибка: ' + error.message, 'error'); }
  });

  el('clearSessionsBtn').addEventListener('click', async () => {
    try {
      await api('/api/admin/sessions', 'POST', {});
      sessionStorage.removeItem('asu_admin_token');
      sessionStorage.removeItem('asu_auth_token');
      toast('Все сессии сброшены', 'success');
      location.reload();
    } catch (error) { toast('Ошибка: ' + error.message, 'error'); }
  });

  el('adminLogoutBtn').addEventListener('click', async () => {
    try { await api('/api/admin/logout', 'POST', {}); } catch (_) { }
    sessionStorage.removeItem('asu_admin_token');
    showLogin();
  });

  checkAuth();
})();
