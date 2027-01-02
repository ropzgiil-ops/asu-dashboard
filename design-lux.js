// web/design-lux.js
(function (global) {
  'use strict';

  var VALUE_MAP = {
    dark: 'Тёмная',
    amoled: 'AMOLED',
    light: 'Светлая',
    auto: 'Авто',
    system: 'Системный',
    inter: 'Inter',
    serif: 'С засечками',
    mono: 'Моно',
    compact: 'Компактная',
    normal: 'Обычная',
    spacious: 'Просторная',
    none: 'Нет',
    fade: 'Проявление',
    slide: 'Скольжение',
    scale: 'Масштаб',
    smooth: 'Плавно',
    bounce: 'Пружина',
    orbs: 'Сферы',
    aurora: 'Аврора',
    grid: 'Сетка',
    mesh: 'Сетка-градиент',
    static: 'Статичный',
    low: 'Мало',
    medium: 'Средне',
    high: 'Много',
    off: 'Выкл',
    on: 'Вкл',
    glow: 'Свечение',
    lift: 'Подъём',
    tilt: 'Наклон',
    border: 'Контур',
    thin: 'Тонкий',
    neon: 'Неоновый',
    right: 'Справа',
    left: 'Слева',
    hidden: 'Скрыта',
    show: 'Показывать',
    hide: 'Скрывать',
    stagger: 'Каскад',
    gradient: 'Градиент',
    url: 'Своё изображение',
    spin: 'Вращение',
    'slow-orbit': 'Орбита',
    tumble: 'Кувырок',
    wobble: 'Маятник',
    flip: 'Переворот',
    spiral: 'Спираль',
    pulse: 'Пульс',
    'tilt-sway': 'Покачивание',
    'zoom-spin': 'Зум',
    gyro: 'Гироскоп',
    glitch: 'Глитч',
    glass: 'Стекло',
    matte: 'Матовый',
    image: 'Изображение',
    solid: 'Сплошная',
    minimal: 'Минимал',
    pill: 'Капсула',
    large: 'Крупный',
    s: 'Маленький',
    m: 'Средний',
    l: 'Крупный',
    simple: 'Простой',
    branded: 'С брендом'
  };

  var BADGE_MAP = {
    BOTH: 'ВСЕ',
    PC: 'ПК',
    MOBILE: 'ТЕЛЕФОН'
  };

  var TEXT_REPLACEMENTS = [
    ['URL фона Hero', 'URL фона шапки'],
    ['Куб в Hero', 'Куб в шапке'],
    ['Макет и Hero ПК', 'Макет и шапка ПК'],
    ['Hero', 'Шапка'],
    ['Hover', 'Наведение'],
    ['Neon', 'Неон'],
    ['Glass', 'Стекло'],
    ['Minimal', 'Минимал'],
    ['Contrast', 'Контраст'],
    ['Aurora', 'Аврора']
  ];

  var isPolishing = false;
  var observer = null;
  var pointerInit = false;

  function prefersReducedMotion() {
    return typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function translateText(str) {
    var next = str;
    for (var i = 0; i < TEXT_REPLACEMENTS.length; i++) {
      var from = TEXT_REPLACEMENTS[i][0];
      var to = TEXT_REPLACEMENTS[i][1];
      if (next.indexOf(from) !== -1) {
        next = next.split(from).join(to);
      }
    }
    return next;
  }

  function polish(root) {
    var panel = root || document.getElementById('designPanel');
    if (!panel || isPolishing) return;

    isPolishing = true;
    try {
      panel.querySelectorAll('option').forEach(function (opt) {
        if (opt.dataset.lux === '1') return;
        var val = opt.value;
        var select = opt.parentElement;
        if (val === 'bounce' && select && select.dataset.key === 'cubeAnim') {
          opt.textContent = 'Прыжок';
        } else if (Object.prototype.hasOwnProperty.call(VALUE_MAP, val)) {
          opt.textContent = VALUE_MAP[val];
        }
        opt.dataset.lux = '1';
      });

      panel.querySelectorAll('.ds-badge').forEach(function (badge) {
        if (badge.dataset.lux === '1') return;
        var raw = badge.textContent.trim();
        if (Object.prototype.hasOwnProperty.call(BADGE_MAP, raw)) {
          badge.textContent = BADGE_MAP[raw];
        }
        badge.dataset.lux = '1';
      });

      var walker = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT, null);
      var node;
      while ((node = walker.nextNode())) {
        var parent = node.parentElement;
        if (!parent || parent.dataset.lux === '1') continue;
        var tag = parent.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'OPTION' || tag === 'SELECT' || tag === 'INPUT' || tag === 'TEXTAREA') {
          continue;
        }
        var orig = node.nodeValue;
        if (!orig || !orig.trim()) continue;
        var updated = translateText(orig);
        if (updated !== orig) {
          node.nodeValue = updated;
          parent.dataset.lux = '1';
        }
      }

      bindLuxInteractions(panel);
    } finally {
      isPolishing = false;
    }
  }

  function bindLuxInteractions(panel) {
    if (!pointerInit) {
      pointerInit = true;
      panel.addEventListener('pointermove', function (e) {
        var rect = panel.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        var x = ((e.clientX - rect.left) / rect.width) * 100;
        var y = ((e.clientY - rect.top) / rect.height) * 100;
        panel.style.setProperty('--mx', x.toFixed(2) + '%');
        panel.style.setProperty('--my', y.toFixed(2) + '%');
      }, { passive: true });
    }

    if (prefersReducedMotion()) return;

    panel.querySelectorAll('.ds-group').forEach(function (group) {
      if (group.dataset.luxTilt === '1') return;
      group.dataset.luxTilt = '1';

      group.addEventListener('pointermove', function (e) {
        if (prefersReducedMotion()) return;
        var rect = group.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        var nx = ((e.clientX - rect.left) / rect.width) - 0.5;
        var ny = ((e.clientY - rect.top) / rect.height) - 0.5;
        var rx = (-ny * 4).toFixed(2);
        var ry = (nx * 4).toFixed(2);
        group.style.transform = 'perspective(900px) rotateX(' + rx + 'deg) rotateY(' + ry + 'deg)';
      }, { passive: true });

      group.addEventListener('pointerleave', function () {
        group.style.transform = '';
      });
    });
  }

  function setupObserver() {
    var panel = document.getElementById('designPanel');
    if (!panel) return;
    polish(panel);

    if (observer) observer.disconnect();
    observer = new MutationObserver(function () {
      polish(panel);
    });
    observer.observe(panel, {
      childList: true,
      subtree: true,
      characterData: true
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', setupObserver);
  } else {
    setupObserver();
  }

  global.DesignLux = {
    polish: polish
  };
})(window);
