const CUBE_ANIMATIONS = [
  { id: 'spin', name: 'Классика', type: 'both', desc: 'Непрерывное вращение по X и Y' },
  { id: 'wobble', name: 'Маятник', type: 'both', desc: 'Плавное качание в пространстве' },
  { id: 'pulse', name: 'Пульс', type: 'both', desc: 'Ритмичное дыхание и легкий поворот' },
  { id: 'tumble', name: 'Кувырок', type: 'pc', desc: 'Сложное 3D-вращение по трем осям' },
  { id: 'spiral', name: 'Спираль', type: 'pc', desc: 'Ввинчивание с вылетом по оси Z' },
  { id: 'zoom-spin', name: 'Зум-оборот', type: 'pc', desc: 'Масштабирование с неоновой тенью' },
  { id: 'gyro', name: 'Гироскоп', type: 'pc', desc: 'Орбитальная прецессия по 3 плоскостям' },
  { id: 'glitch', name: 'Глитч', type: 'pc', desc: 'Резкие 3D-сдвиги и цветовой сбой' },
  { id: 'slow-orbit', name: 'Орбита', type: 'mobile', desc: 'Легкий горизонтальный облет' },
  { id: 'flip', name: 'Переворот', type: 'mobile', desc: 'Пошаговая демонстрация граней' },
  { id: 'bounce', name: 'Левитация', type: 'mobile', desc: 'Парение вверх-вниз с поворотом' },
  { id: 'tilt-sway', name: 'Обзор', type: 'mobile', desc: 'Диагональный наклон без нагрузки' }
];

const CUBE_ANIM_STORAGE_KEY = 'dashboard_cube_anim';

function getCubeAnim() {
  const saved = localStorage.getItem(CUBE_ANIM_STORAGE_KEY);
  const exists = CUBE_ANIMATIONS.some((item) => item.id === saved);
  return exists ? saved : 'spin';
}

function applyCubeAnim(id) {
  const validId = CUBE_ANIMATIONS.some((item) => item.id === id) ? id : 'spin';
  document.body.dataset.cubeAnim = validId;
  localStorage.setItem(CUBE_ANIM_STORAGE_KEY, validId);
  renderAnimList();
}

function createAnimCardHTML(anim, activeId) {
  const isActive = anim.id === activeId;
  const badgeText = anim.type === 'both' ? 'PC + Mobile' : anim.type.toUpperCase();

  return `
    <button
      type="button"
      class="anim-card ${isActive ? 'is-active' : ''}"
      data-anim-id="${anim.id}"
      aria-pressed="${isActive}"
    >
      <span class="anim-preview" data-preview-anim="${anim.id}" aria-hidden="true">
        <span class="mini-cube">
          <i class="mini-face f-front"></i>
          <i class="mini-face f-back"></i>
          <i class="mini-face f-right"></i>
          <i class="mini-face f-left"></i>
          <i class="mini-face f-top"></i>
          <i class="mini-face f-bottom"></i>
        </span>
      </span>
      <span class="anim-info">
        <span class="anim-title-row">
          <strong>${anim.name}</strong>
          <small class="anim-badge">${badgeText}</small>
        </span>
        <span class="anim-desc">${anim.desc}</span>
      </span>
    </button>
  `;
}

function renderAnimList() {
  const pcContainer = document.getElementById('animPcList');
  const mobileContainer = document.getElementById('animMobileList');
  if (!pcContainer || !mobileContainer) return;

  const activeId = document.body.dataset.cubeAnim || getCubeAnim();

  const pcItems = CUBE_ANIMATIONS.filter((a) => a.type === 'pc' || a.type === 'both');
  const mobileItems = CUBE_ANIMATIONS.filter((a) => a.type === 'mobile' || a.type === 'both');

  pcContainer.innerHTML = pcItems.map((item) => createAnimCardHTML(item, activeId)).join('');
  mobileContainer.innerHTML = mobileItems.map((item) => createAnimCardHTML(item, activeId)).join('');
}

document.addEventListener('DOMContentLoaded', () => {
  applyCubeAnim(getCubeAnim());

  const panel = document.getElementById('animPanel');
  if (!panel) return;

  panel.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-anim-id]');
    if (!btn) return;
    try { localStorage.setItem('dashboard_cube_anim_user', '1'); } catch (_) {}
    applyCubeAnim(btn.dataset.animId);
  });
});
