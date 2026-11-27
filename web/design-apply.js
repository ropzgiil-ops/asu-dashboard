// web/design-apply.js
(function (global) {
  'use strict';

  var STORAGE_KEY = 'asu_design_local_v1';
  var CUBE_ANIM_KEY = 'dashboard_cube_anim';

  var DEFAULTS = {
    common: {
      theme: 'dark',
      font: 'system',
      fontScale: 100,
      radius: 16,
      density: 'normal',
      accent: '#8b5cf6',
      accent2: '#ec4899',
      bg: '#0a0614',
      surface: 0.62,
      title: 'АСУ.HOMEWORK',
      subtitle: 'задания, оценки и посещения портала',
      group: '2.510-2',
      showCubeGifs: true,
      showSparkles: true,
      pageRefreshSeconds: 60,
      cardAnim: 'none',
      numberAnim: true,
      ringAnim: 'smooth',
      preset: 'neon'
    },
    pc: {
      background: 'orbs',
      bgIntensity: 100,
      blur: 20,
      cursorGlow: true,
      cursorSize: 180,
      tilt: 60,
      hover: 'lift',
      scrollbar: 'thin',
      contentWidth: 1480,
      side: 'right',
      heroCube: 'show',
      heroCubeSize: 120,
      particles: 'low',
      reveal: 'fade',
      focusMode: false,
      heroBg: 'gradient',
      heroBgUrl: '',
      cubeAnim: 'spin',
      cubeSpeed: 1,
      cubeGlow: 100,
      cubeMaterial: 'glass',
      sound: false
    },
    mobile: {
      nav: 'glass',
      navSize: 'normal',
      compactCards: true,
      cardFont: 'm',
      tapSize: 'normal',
      stickyFilters: true,
      simpleBg: 'auto',
      hideHero: true,
      reorder: ['summary', 'important', 'attendance'],
      swipeActions: false,
      pullRefresh: 'off',
      tapFeedback: true,
      highContrast: false,
      cubeAnim: 'slow-orbit',
      cubeSpeed: 1,
      cubeGlow: 100,
      cubeMaterial: 'glass',
      particles: 'off'
    }
  };

  var lastBaseConfig = null;
  var currentEffective = null;
  var pointerBound = false;
  var themeMediaQuery = null;

  function isPlainObject(val) {
    return val && typeof val === 'object' && !Array.isArray(val);
  }

  function deepClone(obj) {
    if (Array.isArray(obj)) return obj.map(deepClone);
    if (isPlainObject(obj)) {
      var out = {};
      Object.keys(obj).forEach(function (k) {
        out[k] = deepClone(obj[k]);
      });
      return out;
    }
    return obj;
  }

  function deepMerge(target, source) {
    var out = deepClone(target);
    if (!isPlainObject(source)) return out;
    Object.keys(source).forEach(function (key) {
      var sv = source[key];
      if (Array.isArray(sv)) {
        out[key] = sv.slice();
      } else if (isPlainObject(sv) && isPlainObject(out[key])) {
        out[key] = deepMerge(out[key], sv);
      } else if (sv !== undefined) {
        out[key] = deepClone(sv);
      }
    });
    return out;
  }

  function unwrapSiteConfig(cfg) {
    if (!isPlainObject(cfg)) return {};
    if (isPlainObject(cfg.site)) return cfg.site;
    return cfg;
  }

  function readLocalOverride() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return {};
      var parsed = JSON.parse(raw);
      return unwrapSiteConfig(parsed);
    } catch (_) {
      return {};
    }
  }

  function isMobile() {
    if (document.body && document.body.classList.contains('mobile-page')) return true;
    return typeof window.matchMedia === 'function' && window.matchMedia('(max-width:760px)').matches;
  }

  function resolveAutoTheme() {
    if (!themeMediaQuery && typeof window.matchMedia === 'function') {
      themeMediaQuery = window.matchMedia('(prefers-color-scheme: light)');
      var onChange = function () {
        if (document.body && document.body.dataset.theme === 'auto') {
          document.body.dataset.themeResolved = themeMediaQuery.matches ? 'light' : 'dark';
        }
      };
      if (themeMediaQuery.addEventListener) {
        themeMediaQuery.addEventListener('change', onChange);
      } else if (themeMediaQuery.addListener) {
        themeMediaQuery.addListener(onChange);
      }
    }
    return themeMediaQuery && themeMediaQuery.matches ? 'light' : 'dark';
  }

  function bindPointerGlow() {
    if (pointerBound) return;
    pointerBound = true;
    window.addEventListener('pointermove', function (e) {
      if (!document.body || document.body.dataset.cursorGlow !== 'true') return;
      document.documentElement.style.setProperty('--cursor-x', e.clientX + 'px');
      document.documentElement.style.setProperty('--cursor-y', e.clientY + 'px');
    }, { passive: true });
  }

  function applyResolved(effective, scopeOverride, isPreviewMode) {
    var root = document.documentElement;
    var body = document.body;
    if (!root || !body) return;

    var profileName = (scopeOverride === 'pc' || scopeOverride === 'mobile')
      ? scopeOverride
      : (isMobile() ? 'mobile' : 'pc');

    var c = effective.common;
    var p = effective.pc;
    var m = effective.mobile;
    var active = profileName === 'mobile' ? m : p;

    root.style.setProperty('--accent', String(c.accent || DEFAULTS.common.accent));
    root.style.setProperty('--accent-2', String(c.accent2 || DEFAULTS.common.accent2));
    root.style.setProperty('--bg', String(c.bg || DEFAULTS.common.bg));
    root.style.setProperty('--surface-alpha', String(Number(c.surface) || DEFAULTS.common.surface));
    root.style.setProperty('--radius', (Number(c.radius) || 0) + 'px');
    root.style.setProperty('--font-scale', String((Number(c.fontScale) || 100) / 100));
    root.style.setProperty('--content-width', (Number(p.contentWidth) || DEFAULTS.pc.contentWidth) + 'px');
    root.style.setProperty('--glow-strength', String((Number(active.cubeGlow) || 100) / 100));
    root.style.setProperty('--cube-speed', String(Number(active.cubeSpeed) || 1));
    root.style.setProperty('--cube-glow', String((Number(active.cubeGlow) || 100) / 100));
    root.style.setProperty('--cursor-size', (Number(p.cursorSize) || DEFAULTS.pc.cursorSize) + 'px');
    root.style.setProperty('--tilt-amount', ((Number(p.tilt) || 0) / 10) + 'deg');
    root.style.setProperty('--bg-intensity', String((Number(p.bgIntensity) || 100) / 100));
    root.style.setProperty('--blur', (Number(p.blur) || 0) + 'px');
    root.style.setProperty('--hero-cube-size', (Number(p.heroCubeSize) || 120) + 'px');
    root.style.setProperty('--hero-bg-url', p.heroBgUrl ? 'url("' + String(p.heroBgUrl).replace(/"/g, '\\"') + '")' : 'none');

    body.dataset.profile = profileName;
    body.dataset.theme = c.theme || 'dark';
    body.dataset.themeResolved = c.theme === 'auto' ? resolveAutoTheme() : (c.theme || 'dark');
    body.dataset.density = c.density || 'normal';
    body.dataset.font = c.font || 'system';
    body.dataset.cardAnim = c.cardAnim || 'none';
    body.dataset.numberAnim = String(Boolean(c.numberAnim));
    body.dataset.ringAnim = c.ringAnim || 'smooth';
    body.dataset.showCubeGifs = String(Boolean(c.showCubeGifs));
    body.dataset.showSparkles = String(Boolean(c.showSparkles));

    body.dataset.pcBg = p.background || 'orbs';
    body.dataset.hover = p.hover || 'none';
    body.dataset.scrollbar = p.scrollbar || 'thin';
    body.dataset.side = p.side || 'right';
    body.dataset.heroCube = p.heroCube || 'show';
    body.dataset.heroBg = p.heroBg || 'gradient';
    body.dataset.reveal = p.reveal || 'none';
    body.dataset.focus = String(Boolean(p.focusMode));
    body.dataset.cursorGlow = String(profileName === 'pc' && Boolean(p.cursorGlow));

    body.dataset.nav = m.nav || 'glass';
    body.dataset.navSize = m.navSize || 'normal';
    body.dataset.compactCards = String(Boolean(m.compactCards));
    body.dataset.cardFont = m.cardFont || 'm';
    body.dataset.tapSize = m.tapSize || 'normal';
    body.dataset.stickyFilters = String(Boolean(m.stickyFilters));
    body.dataset.simpleBg = m.simpleBg || 'auto';
    body.dataset.hideHero = String(Boolean(m.hideHero));
    body.dataset.swipeActions = String(Boolean(m.swipeActions));
    body.dataset.pullRefresh = m.pullRefresh || 'off';
    body.dataset.tapFeedback = String(Boolean(m.tapFeedback));
    body.dataset.highContrast = String(Boolean(m.highContrast));

    body.dataset.particles = active.particles || 'off';
    body.dataset.cubeMaterial = active.cubeMaterial || 'glass';

    if (!isPreviewMode) {
  var userSelected = false;
  var savedCube = null;
  try {
    userSelected = localStorage.getItem('dashboard_cube_anim_user') === '1';
    savedCube = localStorage.getItem(CUBE_ANIM_KEY);
  } catch (_) {}

  var targetCube = (userSelected && savedCube) ? savedCube : (active.cubeAnim || 'spin');
  if (!userSelected || !savedCube) {
    try {
      localStorage.setItem(CUBE_ANIM_KEY, targetCube);
    } catch (_) {}
  }
  body.dataset.cubeAnim = targetCube;
}

    if (profileName === 'pc' && p.cursorGlow) {
      bindPointerGlow();
    }
  }

  function apply(cfg) {
    if (cfg !== undefined) {
      lastBaseConfig = unwrapSiteConfig(cfg);
    }
    var merged = deepMerge(DEFAULTS, lastBaseConfig || {});
    merged = deepMerge(merged, readLocalOverride());
    currentEffective = merged;
    applyResolved(merged, null, false);
    return deepClone(merged);
  }

  function preview(scope, cfg) {
    var base = unwrapSiteConfig(cfg || currentEffective || lastBaseConfig || {});
    var merged = deepMerge(DEFAULTS, base);
    currentEffective = merged;
    applyResolved(merged, scope, true);
    return deepClone(merged);
  }

  function resetLocal() {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (_) {}
    return apply(lastBaseConfig || {});
  }

  function getEffective() {
    if (!currentEffective) {
      var merged = deepMerge(DEFAULTS, lastBaseConfig || {});
      merged = deepMerge(merged, readLocalOverride());
      currentEffective = merged;
    }
    return deepClone(currentEffective);
  }

  global.DesignSystem = {
    DEFAULTS: DEFAULTS,
    STORAGE_KEY: STORAGE_KEY,
    apply: apply,
    getEffective: getEffective,
    resetLocal: resetLocal,
    preview: preview,
    isMobile: isMobile
  };
})(window);
