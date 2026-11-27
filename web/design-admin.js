// web/design-admin.js
(function (global) {
  'use strict';

  var PRESETS_KEY = 'asu_design_presets_v1';
  var TOKEN_LOCAL_KEY = 'asu_gh_publish_token_v1';
  var TOKEN_SESSION_KEY = 'asu_gh_publish_token_sess_v1';
  var AUTOPUB_KEY = 'asu_design_autopublish_v1';
  var PUBLISH_URL = 'https://api.github.com/repos/ropzgiil-ops/asu-dashboard/actions/workflows/publish-design.yml/dispatches';

  var BUILTIN_PRESETS = [
    {
      id: 'neon',
      name: 'Neon',
      patch: { common: { theme: 'dark', accent: '#8b5cf6', accent2: '#ec4899', bg: '#0a0614', surface: 0.62, preset: 'neon' }, pc: { background: 'orbs', cubeMaterial: 'neon', hover: 'glow' } }
    },
    {
      id: 'glass',
      name: 'Glass',
      patch: { common: { theme: 'dark', accent: '#38bdf8', accent2: '#a855f7', bg: '#09111e', surface: 0.52, preset: 'glass' }, pc: { background: 'mesh', blur: 26, cubeMaterial: 'glass', hover: 'lift' } }
    },
    {
      id: 'minimal',
      name: 'Minimal',
      patch: { common: { theme: 'light', accent: '#2563eb', accent2: '#0ea5e9', bg: '#f4f6fb', surface: 0.86, radius: 12, preset: 'minimal' }, pc: { background: 'static', particles: 'off', hover: 'border', cubeMaterial: 'matte' } }
    },
    {
      id: 'amoled',
      name: 'AMOLED',
      patch: { common: { theme: 'amoled', accent: '#a855f7', accent2: '#22d3ee', bg: '#000000', surface: 0.78, preset: 'amoled' }, pc: { background: 'static', cubeMaterial: 'neon', hover: 'glow' } }
    },
    {
      id: 'aurora',
      name: 'Aurora',
      patch: { common: { theme: 'dark', accent: '#10b981', accent2: '#3b82f6', bg: '#061318', surface: 0.58, preset: 'aurora' }, pc: { background: 'aurora', cubeMaterial: 'glass', hover: 'tilt' } }
    },
    {
      id: 'contrast',
      name: 'Contrast',
      patch: { common: { theme: 'amoled', accent: '#f59e0b', accent2: '#ef4444', bg: '#000000', surface: 0.9, preset: 'contrast' }, mobile: { highContrast: true, tapSize: 'large' }, pc: { hover: 'border', cubeMaterial: 'matte' } }
    }
  ];

  var SCHEMA = {
    common: [
      {
        title: 'Тема и цвета',
        fields: [
          { key: 'theme', label: 'Тема', type: 'select', badge: 'BOTH', options: ['dark', 'amoled', 'light', 'auto'] },
          { key: 'preset', label: 'Активный пресет', type: 'text', badge: 'BOTH' },
          { key: 'accent', label: 'Основной акцент', type: 'color', badge: 'BOTH' },
          { key: 'accent2', label: 'Второй акцент', type: 'color', badge: 'BOTH' },
          { key: 'bg', label: 'Фон', type: 'color', badge: 'BOTH' },
          { key: 'surface', label: 'Прозрачность стекла', type: 'range', min: 0.2, max: 0.98, step: 0.02, badge: 'BOTH' }
        ]
      },
      {
        title: 'Типографика и плотность',
        fields: [
          { key: 'font', label: 'Шрифт', type: 'select', badge: 'BOTH', options: ['system', 'inter', 'serif', 'mono'] },
          { key: 'fontScale', label: 'Масштаб шрифта (%)', type: 'range', min: 80, max: 130, step: 2, badge: 'BOTH' },
          { key: 'radius', label: 'Скругление (px)', type: 'range', min: 0, max: 32, step: 1, badge: 'BOTH' },
          { key: 'density', label: 'Плотность', type: 'select', badge: 'BOTH', options: ['compact', 'normal', 'spacious'] }
        ]
      },
      {
        title: 'Тексты и анимации',
        fields: [
          { key: 'title', label: 'Заголовок', type: 'text', badge: 'BOTH' },
          { key: 'subtitle', label: 'Подзаголовок', type: 'textarea', badge: 'BOTH' },
          { key: 'group', label: 'Группа', type: 'text', badge: 'BOTH' },
          { key: 'pageRefreshSeconds', label: 'Автообновление (сек)', type: 'range', min: 15, max: 300, step: 5, badge: 'BOTH' },
          { key: 'cardAnim', label: 'Анимация карточек', type: 'select', badge: 'BOTH', options: ['none', 'fade', 'slide', 'scale'] },
          { key: 'ringAnim', label: 'Анимация колец', type: 'select', badge: 'BOTH', options: ['smooth', 'bounce', 'none'] },
          { key: 'numberAnim', label: 'Анимация чисел', type: 'checkbox', badge: 'BOTH' },
          { key: 'showCubeGifs', label: 'Показывать GIF куба', type: 'checkbox', badge: 'BOTH' },
          { key: 'showSparkles', label: 'Искры (Sparkles)', type: 'checkbox', badge: 'BOTH' }
        ]
      }
    ],
    pc: [
      {
        title: 'Фон и эффекты ПК',
        fields: [
          { key: 'background', label: 'Тип фона', type: 'select', badge: 'PC', options: ['orbs', 'aurora', 'grid', 'mesh', 'static'] },
          { key: 'bgIntensity', label: 'Интенсивность фона (%)', type: 'range', min: 0, max: 200, step: 5, badge: 'PC' },
          { key: 'blur', label: 'Размытие стекла (px)', type: 'range', min: 0, max: 40, step: 1, badge: 'PC' },
          { key: 'particles', label: 'Частицы', type: 'select', badge: 'PC', options: ['off', 'low', 'medium', 'high'] },
          { key: 'cursorGlow', label: 'Свечение курсора', type: 'checkbox', badge: 'PC' },
          { key: 'cursorSize', label: 'Размер свечения (px)', type: 'range', min: 60, max: 360, step: 10, badge: 'PC' },
          { key: 'hover', label: 'Hover-эффект карточек', type: 'select', badge: 'PC', options: ['none', 'lift', 'glow', 'tilt', 'border'] },
          { key: 'tilt', label: 'Сила наклона', type: 'range', min: 0, max: 150, step: 5, badge: 'PC' },
          { key: 'scrollbar', label: 'Скроллбар', type: 'select', badge: 'PC', options: ['thin', 'neon', 'system'] }
        ]
      },
      {
        title: 'Макет и Hero ПК',
        fields: [
          { key: 'contentWidth', label: 'Ширина контента (px)', type: 'range', min: 960, max: 1920, step: 20, badge: 'PC' },
          { key: 'side', label: 'Боковая панель', type: 'select', badge: 'PC', options: ['right', 'left', 'hidden'] },
          { key: 'focusMode', label: 'Режим фокуса', type: 'checkbox', badge: 'PC' },
          { key: 'reveal', label: 'Появление секций', type: 'select', badge: 'PC', options: ['none', 'fade', 'slide', 'stagger'] },
          { key: 'heroBg', label: 'Фон Hero', type: 'select', badge: 'PC', options: ['gradient', 'none', 'url'] },
          { key: 'heroBgUrl', label: 'URL фона Hero', type: 'text', badge: 'PC' },
          { key: 'heroCube', label: 'Куб в Hero', type: 'select', badge: 'PC', options: ['show', 'hide'] },
          { key: 'heroCubeSize', label: 'Размер куба (px)', type: 'range', min: 60, max: 220, step: 4, badge: 'PC' }
        ]
      },
      {
        title: 'Куб и звук ПК',
        fields: [
          { key: 'cubeAnim', label: 'Анимация куба', type: 'select', badge: 'PC', options: ['spin', 'slow-orbit', 'tumble', 'wobble', 'flip', 'bounce', 'spiral', 'pulse', 'tilt-sway', 'zoom-spin', 'gyro', 'glitch'] },
          { key: 'cubeSpeed', label: 'Скорость куба', type: 'range', min: 0.2, max: 3, step: 0.1, badge: 'PC' },
          { key: 'cubeGlow', label: 'Свечение куба (%)', type: 'range', min: 0, max: 200, step: 5, badge: 'PC' },
          { key: 'cubeMaterial', label: 'Материал куба', type: 'select', badge: 'PC', options: ['glass', 'neon', 'matte', 'image'] },
          { key: 'sound', label: 'Звуковые эффекты', type: 'checkbox', badge: 'PC' }
        ]
      }
    ],
    mobile: [
      {
        title: 'Навигация и удобство',
        fields: [
          { key: 'nav', label: 'Стиль навигации', type: 'select', badge: 'MOBILE', options: ['glass', 'solid', 'minimal', 'pill'] },
          { key: 'navSize', label: 'Размер навигации', type: 'select', badge: 'MOBILE', options: ['compact', 'normal', 'large'] },
          { key: 'tapSize', label: 'Размер зон нажатия', type: 'select', badge: 'MOBILE', options: ['normal', 'large'] },
          { key: 'tapFeedback', label: 'Отклик при нажатии', type: 'checkbox', badge: 'MOBILE' },
          { key: 'stickyFilters', label: 'Липкие фильтры', type: 'checkbox', badge: 'MOBILE' },
          { key: 'swipeActions', label: 'Свайп-действия', type: 'checkbox', badge: 'MOBILE' },
          { key: 'pullRefresh', label: 'Обновление жестом', type: 'select', badge: 'MOBILE', options: ['off', 'simple', 'branded'] }
        ]
      },
      {
        title: 'Карточки, фон и порядок',
        fields: [
          { key: 'compactCards', label: 'Компактные карточки', type: 'checkbox', badge: 'MOBILE' },
          { key: 'cardFont', label: 'Шрифт карточек', type: 'select', badge: 'MOBILE', options: ['s', 'm', 'l'] },
          { key: 'highContrast', label: 'Высокий контраст', type: 'checkbox', badge: 'MOBILE' },
          { key: 'simpleBg', label: 'Упрощённый фон', type: 'select', badge: 'MOBILE', options: ['auto', 'off', 'minimal'] },
          { key: 'hideHero', label: 'Скрывать Hero', type: 'checkbox', badge: 'MOBILE' },
          { key: 'particles', label: 'Частицы', type: 'select', badge: 'MOBILE', options: ['off', 'low', 'high'] },
          { key: 'reorder', label: 'Порядок секций', type: 'reorder', badge: 'MOBILE' }
        ]
      },
      {
        title: 'Куб на телефоне',
        fields: [
          { key: 'cubeAnim', label: 'Анимация куба', type: 'select', badge: 'MOBILE', options: ['spin', 'slow-orbit', 'tumble', 'wobble', 'flip', 'bounce', 'spiral', 'pulse', 'tilt-sway', 'zoom-spin', 'gyro', 'glitch'] },
          { key: 'cubeSpeed', label: 'Скорость куба', type: 'range', min: 0.2, max: 3, step: 0.1, badge: 'MOBILE' },
          { key: 'cubeGlow', label: 'Свечение куба (%)', type: 'range', min: 0, max: 200, step: 5, badge: 'MOBILE' },
          { key: 'cubeMaterial', label: 'Материал куба', type: 'select', badge: 'MOBILE', options: ['glass', 'neon', 'matte', 'image'] }
        ]
      }
    ]
  };

  function clone(v) {
    return JSON.parse(JSON.stringify(v));
  }

  function mergeSite(base, patch) {
    var out = clone(base);
    ['common', 'pc', 'mobile'].forEach(function (sec) {
      if (patch && patch[sec]) {
        Object.keys(patch[sec]).forEach(function (k) {
          out[sec][k] = Array.isArray(patch[sec][k]) ? patch[sec][k].slice() : patch[sec][k];
        });
      }
    });
    return out;
  }

  function loadCustomPresets() {
    try {
      var raw = localStorage.getItem(PRESETS_KEY);
      var parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function saveCustomPresets(list) {
    try {
      localStorage.setItem(PRESETS_KEY, JSON.stringify(list));
    } catch (_) {}
  }

  function getSavedToken() {
    try {
      return localStorage.getItem(TOKEN_LOCAL_KEY) || sessionStorage.getItem(TOKEN_SESSION_KEY) || '';
    } catch (_) {
      return '';
    }
  }

  function init(opts) {
    opts = opts || {};
    var panel = document.getElementById('designPanel');
    if (!panel) return;

    var DS = global.DesignSystem;
    var toast = typeof opts.toast === 'function' ? opts.toast : function () {};
    var log = typeof opts.log === 'function' ? opts.log : function () {};
    var getBaseConfig = typeof opts.getBaseConfig === 'function' ? opts.getBaseConfig : function () { return {}; };
    var download = typeof opts.download === 'function'
      ? opts.download
      : function (name, text, type) {
          var blob = new Blob([text], { type: type || 'application/json' });
          var a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = name;
          a.click();
          URL.revokeObjectURL(a.href);
        };
    var copy = typeof opts.copy === 'function'
      ? opts.copy
      : function (text) {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text);
          }
        };

    var defaults = DS ? DS.DEFAULTS : { common: {}, pc: {}, mobile: {} };
    var baseRaw = getBaseConfig() || {};
    var working = mergeSite(defaults, baseRaw.site || baseRaw);
    if (DS && typeof DS.getEffective === 'function') {
      working = mergeSite(working, DS.getEffective());
    }

    var activeTab = 'common';
    var statusEl = document.getElementById('designStatus');

    function setStatus(msg) {
      if (statusEl) statusEl.textContent = msg || '';
    }

    function buildFullSettings() {
      var base = getBaseConfig() || {};
      var copyBase = clone(base);
      copyBase.site = clone(working);
      return copyBase;
    }

    function currentPreviewScope() {
      if (activeTab === 'pc' || activeTab === 'mobile') return activeTab;
      return DS && DS.isMobile() ? 'mobile' : 'pc';
    }

    function applyPreview() {
      if (DS && typeof DS.preview === 'function') {
        DS.preview(currentPreviewScope(), working);
      }
    }

    function switchTab(tab) {
      activeTab = tab;
      panel.querySelectorAll('[data-design-tab]').forEach(function (btn) {
        btn.classList.toggle('is-active', btn.getAttribute('data-design-tab') === tab);
      });
      var map = { common: 'designCommon', pc: 'designPc', mobile: 'designMobile', publish: 'designPublish' };
      Object.keys(map).forEach(function (k) {
        var el = document.getElementById(map[k]);
        if (el) el.classList.toggle('is-active', k === tab);
      });
    }

    function onControlChanged() {
      applyPreview();
      var autoCb = document.getElementById('dsAutoPublish');
      if (autoCb && autoCb.checked) {
        publishToGitHub();
      }
    }

    function renderReorder(field, scope) {
      var listEl = document.createElement('div');
      listEl.className = 'ds-reorder-list';
      listEl.dataset.scope = scope;
      listEl.dataset.key = field.key;

      function redraw() {
        listEl.innerHTML = '';
        var arr = Array.isArray(working[scope][field.key]) ? working[scope][field.key] : [];
        arr.forEach(function (item, idx) {
          var row = document.createElement('div');
          row.className = 'ds-reorder-item';
          var label = document.createElement('span');
          label.textContent = item;
          var btns = document.createElement('span');
          var up = document.createElement('button');
          up.type = 'button';
          up.textContent = '↑';
          up.disabled = idx === 0;
          up.addEventListener('click', function () {
            var tmp = arr[idx - 1];
            arr[idx - 1] = arr[idx];
            arr[idx] = tmp;
            redraw();
            log('design_reorder', scope + '.' + field.key);
            onControlChanged();
          });
          var down = document.createElement('button');
          down.type = 'button';
          down.textContent = '↓';
          down.disabled = idx === arr.length - 1;
          down.addEventListener('click', function () {
            var tmp = arr[idx + 1];
            arr[idx + 1] = arr[idx];
            arr[idx] = tmp;
            redraw();
            log('design_reorder', scope + '.' + field.key);
            onControlChanged();
          });
          btns.appendChild(up);
          btns.appendChild(down);
          row.appendChild(label);
          row.appendChild(btns);
          listEl.appendChild(row);
        });
      }
      redraw();
      return listEl;
    }

    function renderField(field, scope) {
      var wrap = document.createElement('label');
      wrap.className = 'ds-field';

      var head = document.createElement('div');
      head.className = 'ds-field-head';
      var title = document.createElement('span');
      title.textContent = field.label;
      var badge = document.createElement('span');
      badge.className = 'ds-badge';
      badge.textContent = field.badge || scope.toUpperCase();
      head.appendChild(title);
      head.appendChild(badge);
      wrap.appendChild(head);

      var val = working[scope][field.key];

      if (field.type === 'reorder') {
        wrap.appendChild(renderReorder(field, scope));
        return wrap;
      }

      if (field.type === 'select') {
        var sel = document.createElement('select');
        sel.dataset.scope = scope;
        sel.dataset.key = field.key;
        field.options.forEach(function (optVal) {
          var o = document.createElement('option');
          o.value = optVal;
          o.textContent = optVal;
          if (String(val) === String(optVal)) o.selected = true;
          sel.appendChild(o);
        });
        sel.addEventListener('change', function () {
          working[scope][field.key] = sel.value;
          onControlChanged();
        });
        wrap.appendChild(sel);
        return wrap;
      }

      if (field.type === 'range') {
        var row = document.createElement('div');
        row.className = 'ds-range-row';
        var inp = document.createElement('input');
        inp.type = 'range';
        inp.min = field.min;
        inp.max = field.max;
        inp.step = field.step || 1;
        inp.value = val;
        inp.dataset.scope = scope;
        inp.dataset.key = field.key;
        var out = document.createElement('span');
        out.className = 'ds-range-val';
        out.textContent = String(val);
        inp.addEventListener('input', function () {
          var num = Number(inp.value);
          working[scope][field.key] = num;
          out.textContent = String(num);
          applyPreview();
        });
        inp.addEventListener('change', onControlChanged);
        row.appendChild(inp);
        row.appendChild(out);
        wrap.appendChild(row);
        return wrap;
      }

      if (field.type === 'checkbox') {
        var cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = Boolean(val);
        cb.dataset.scope = scope;
        cb.dataset.key = field.key;
        cb.addEventListener('change', function () {
          working[scope][field.key] = cb.checked;
          onControlChanged();
        });
        wrap.appendChild(cb);
        return wrap;
      }

      if (field.type === 'textarea') {
        var ta = document.createElement('textarea');
        ta.rows = 2;
        ta.value = val == null ? '' : String(val);
        ta.dataset.scope = scope;
        ta.dataset.key = field.key;
        ta.addEventListener('input', function () {
          working[scope][field.key] = ta.value;
          applyPreview();
        });
        ta.addEventListener('change', onControlChanged);
        wrap.appendChild(ta);
        return wrap;
      }

      var input = document.createElement('input');
      input.type = field.type === 'color' ? 'color' : 'text';
      input.value = val == null ? '' : String(val);
      input.dataset.scope = scope;
      input.dataset.key = field.key;
      input.addEventListener('input', function () {
        working[scope][field.key] = input.value;
        applyPreview();
      });
      input.addEventListener('change', onControlChanged);
      wrap.appendChild(input);
      return wrap;
    }

    function renderScopePane(scope, containerId) {
      var container = document.getElementById(containerId);
      if (!container) return;
      container.innerHTML = '';

      if (scope === 'common') {
        renderPresetsBar(container);
      }

      SCHEMA[scope].forEach(function (group) {
        var box = document.createElement('div');
        box.className = 'ds-group';
        var h = document.createElement('h4');
        h.className = 'ds-group-title';
        h.textContent = group.title;
        box.appendChild(h);

        var grid = document.createElement('div');
        grid.className = 'ds-grid';
        group.fields.forEach(function (field) {
          grid.appendChild(renderField(field, scope));
        });
        box.appendChild(grid);
        container.appendChild(box);
      });
    }

    function renderPresetsBar(container) {
      var box = document.createElement('div');
      box.className = 'ds-group';
      var h = document.createElement('h4');
      h.className = 'ds-group-title';
      h.textContent = 'Пресеты';
      box.appendChild(h);

      var grid = document.createElement('div');
      grid.className = 'ds-presets';

      var custom = loadCustomPresets();
      var all = BUILTIN_PRESETS.concat(custom);

      all.forEach(function (preset) {
        var card = document.createElement('button');
        card.type = 'button';
        card.className = 'ds-preset-card';
        if (working.common.preset === preset.id) card.classList.add('is-active');
        var nameEl = document.createElement('div');
        nameEl.textContent = preset.name;
        card.appendChild(nameEl);

        var sw = document.createElement('div');
        sw.className = 'ds-preset-swatches';
        var c1 = (preset.patch.common && preset.patch.common.accent) || working.common.accent;
        var c2 = (preset.patch.common && preset.patch.common.accent2) || working.common.accent2;
        var c3 = (preset.patch.common && preset.patch.common.bg) || working.common.bg;
        [c1, c2, c3].forEach(function (col) {
          var dot = document.createElement('span');
          dot.className = 'ds-preset-swatch';
          dot.style.background = col;
          sw.appendChild(dot);
        });
        card.appendChild(sw);

        card.addEventListener('click', function () {
          working = mergeSite(working, preset.patch);
          working.common.preset = preset.id;
          renderAllScopes();
          applyPreview();
          toast('Пресет «' + preset.name + '» применён', 'success');
          log('design_preset_apply', preset.id);
        });
        grid.appendChild(card);
      });

      box.appendChild(grid);

      var bar = document.createElement('div');
      bar.className = 'ds-actions';

      var saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.textContent = 'Сохранить как пресет';
      saveBtn.addEventListener('click', function () {
        var name = global.prompt('Название нового пресета:');
        if (!name || !name.trim()) return;
        var id = 'custom_' + Date.now();
        var list = loadCustomPresets();
        list.push({ id: id, name: name.trim(), patch: clone(working) });
        saveCustomPresets(list);
        working.common.preset = id;
        renderAllScopes();
        toast('Пресет «' + name.trim() + '» сохранён', 'success');
        log('design_preset_save', name.trim());
      });

      var delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.textContent = 'Удалить пресет';
      delBtn.addEventListener('click', function () {
        var list = loadCustomPresets();
        var next = list.filter(function (p) { return p.id !== working.common.preset; });
        if (next.length === list.length) {
          toast('Можно удалить только пользовательский пресет', 'warn');
          return;
        }
        saveCustomPresets(next);
        working.common.preset = 'neon';
        renderAllScopes();
        toast('Пользовательский пресет удалён', 'info');
        log('design_preset_delete', 'custom');
      });

      bar.appendChild(saveBtn);
      bar.appendChild(delBtn);
      box.appendChild(bar);
      container.appendChild(box);
    }

    function publishToGitHub() {
      var tokenInput = document.getElementById('dsGhToken');
      var rememberCb = document.getElementById('dsRememberToken');
      var token = (tokenInput && tokenInput.value.trim()) || getSavedToken();

      if (!token) {
        setStatus('Ошибка: укажите токен GitHub');
        toast('Укажите токен GitHub для публикации', 'error');
        return Promise.resolve(false);
      }

      try {
        if (rememberCb && rememberCb.checked) {
          localStorage.setItem(TOKEN_LOCAL_KEY, token);
          sessionStorage.removeItem(TOKEN_SESSION_KEY);
        } else {
          sessionStorage.setItem(TOKEN_SESSION_KEY, token);
          localStorage.removeItem(TOKEN_LOCAL_KEY);
        }
      } catch (_) {}

      setStatus('Публикация настроек дизайна...');
      var payload = {
        ref: 'main',
        inputs: {
          settings: JSON.stringify(buildFullSettings())
        }
      };

      return fetch(PUBLISH_URL, {
        method: 'POST',
        headers: {
          'Authorization': 'Bearer ' + token,
          'Accept': 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      })
        .then(function (res) {
          if (res.ok || res.status === 204) {
            setStatus('Опубликовано: GitHub Actions запущен (' + (opts.CLOUD ? 'cloud' : 'local') + ').');
            toast('Дизайн отправлен на публикацию', 'success');
            log('design_publish', 'workflow_dispatch_ok');
            return true;
          }
          return res.text().then(function (txt) {
            throw new Error('HTTP ' + res.status + (txt ? ': ' + txt.slice(0, 140) : ''));
          });
        })
        .catch(function (err) {
          var msg = err && err.message ? err.message : 'Сбой сети';
          setStatus('Ошибка публикации: ' + msg);
          toast('Ошибка публикации: ' + msg, 'error');
          log('design_publish_error', msg);
          return false;
        });
    }

    function renderPublishPane() {
      var pub = document.getElementById('designPublish');
      if (!pub) return;
      pub.innerHTML = '';

      var box = document.createElement('div');
      box.className = 'ds-group';
      var h = document.createElement('h4');
      h.className = 'ds-group-title';
      h.textContent = 'Публикация и экспорт';
      box.appendChild(h);

      var grid = document.createElement('div');
      grid.className = 'ds-grid';

      var tokenLabel = document.createElement('label');
      tokenLabel.className = 'ds-field';
      tokenLabel.textContent = 'Токен GitHub';
      var tokenInput = document.createElement('input');
      tokenInput.type = 'password';
      tokenInput.id = 'dsGhToken';
      tokenInput.autocomplete = 'off';
      tokenInput.placeholder = 'ghp_...';
      tokenInput.value = getSavedToken();
      tokenLabel.appendChild(tokenInput);
      grid.appendChild(tokenLabel);

      var remLabel = document.createElement('label');
      remLabel.className = 'ds-field';
      var remCb = document.createElement('input');
      remCb.type = 'checkbox';
      remCb.id = 'dsRememberToken';
      try {
        remCb.checked = Boolean(localStorage.getItem(TOKEN_LOCAL_KEY));
      } catch (_) {}
      remLabel.appendChild(remCb);
      remLabel.appendChild(document.createTextNode(' Запомнить токен'));
      grid.appendChild(remLabel);

      var autoLabel = document.createElement('label');
      autoLabel.className = 'ds-field';
      var autoCb = document.createElement('input');
      autoCb.type = 'checkbox';
      autoCb.id = 'dsAutoPublish';
      try {
        autoCb.checked = localStorage.getItem(AUTOPUB_KEY) === '1';
      } catch (_) {}
      autoCb.addEventListener('change', function () {
        try {
          localStorage.setItem(AUTOPUB_KEY, autoCb.checked ? '1' : '0');
        } catch (_) {}
      });
      autoLabel.appendChild(autoCb);
      autoLabel.appendChild(document.createTextNode(' Автопубликация после изменений'));
      grid.appendChild(autoLabel);

      box.appendChild(grid);

      var actions = document.createElement('div');
      actions.className = 'ds-actions';

      var btnLocal = document.createElement('button');
      btnLocal.type = 'button';
      btnLocal.textContent = 'Применить локально';
      btnLocal.addEventListener('click', function () {
        applyPreview();
        setStatus('Применено локально для профиля: ' + currentPreviewScope());
        toast('Применено локально', 'success');
        log('design_apply_local', currentPreviewScope());
      });

      var btnDownload = document.createElement('button');
      btnDownload.type = 'button';
      btnDownload.textContent = 'Скачать settings.json';
      btnDownload.addEventListener('click', function () {
        download('settings.json', JSON.stringify(buildFullSettings(), null, 2), 'application/json');
        toast('settings.json скачан', 'success');
        log('design_download_json', 'settings.json');
      });

      var btnCopy = document.createElement('button');
      btnCopy.type = 'button';
      btnCopy.textContent = 'Копировать JSON';
      btnCopy.addEventListener('click', function () {
        copy(JSON.stringify(buildFullSettings(), null, 2));
        toast('JSON скопирован в буфер', 'success');
        log('design_copy_json', 'clipboard');
      });

      var importLabel = document.createElement('label');
      importLabel.className = 'ds-tab-btn';
      importLabel.textContent = 'Импорт JSON';
      var importInput = document.createElement('input');
      importInput.type = 'file';
      importInput.accept = '.json,application/json';
      importInput.hidden = true;
      importInput.addEventListener('change', function () {
        var file = importInput.files && importInput.files[0];
        if (!file) return;
        var reader = new FileReader();
        reader.onload = function () {
          try {
            var parsed = JSON.parse(String(reader.result || '{}'));
            var site = parsed.site || parsed;
            working = mergeSite(defaults, site);
            renderAllScopes();
            applyPreview();
            setStatus('Импортирован файл: ' + file.name);
            toast('JSON импортирован', 'success');
            log('design_import_json', file.name);
          } catch (e) {
            toast('Некорректный JSON', 'error');
            log('design_import_error', e.message || 'parse_error');
          }
        };
        reader.readAsText(file);
        importInput.value = '';
      });
      importLabel.appendChild(importInput);

      var btnReset = document.createElement('button');
      btnReset.type = 'button';
      btnReset.textContent = 'Сбросить';
      btnReset.addEventListener('click', function () {
        if (DS && typeof DS.resetLocal === 'function') {
          DS.resetLocal();
        }
        var fresh = getBaseConfig() || {};
        working = mergeSite(defaults, fresh.site || fresh);
        renderAllScopes();
        setStatus('Локальные изменения сброшены.');
        toast('Настройки дизайна сброшены', 'info');
        log('design_reset', 'local');
      });

      var btnPublish = document.createElement('button');
      btnPublish.type = 'button';
      btnPublish.textContent = 'Опубликовать на сайт';
      btnPublish.addEventListener('click', publishToGitHub);

      actions.appendChild(btnLocal);
      actions.appendChild(btnDownload);
      actions.appendChild(btnCopy);
      actions.appendChild(importLabel);
      actions.appendChild(btnReset);
      actions.appendChild(btnPublish);
      box.appendChild(actions);

      pub.appendChild(box);
    }

    function renderAllScopes() {
      renderScopePane('common', 'designCommon');
      renderScopePane('pc', 'designPc');
      renderScopePane('mobile', 'designMobile');
    }

    panel.querySelectorAll('[data-design-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        switchTab(btn.getAttribute('data-design-tab'));
      });
    });

    renderAllScopes();
    renderPublishPane();
    switchTab('common');
    setStatus('Готово (' + (opts.CLOUD ? 'облако' : 'локально') + ')');
  }

  global.DesignAdmin = {
    init: init
  };
})(window);
