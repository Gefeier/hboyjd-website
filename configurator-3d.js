(() => {
  'use strict';
  function initConfigurator3d() {
    const data = window.OYJD_3D;
    const definition = data?.models?.JDV9382TDP;
    const panel = document.getElementById('configurator3d');
    if (!definition || !panel || !data.paints?.length) return;
    const byId = id => document.getElementById(id);
    const stage = byId('vehicleStage');
    const poster = byId('cfg3dPoster');
    const start = byId('cfg3dStart');
    const status = byId('cfg3dStatus');
    const photo = byId('cfg3dPhoto');
    const palette = byId('cfg3dPaints');
    const customColor = byId('cfg3dCustomColor');
    const customHex = byId('cfg3dCustomHex');
    const screenColor = byId('customScreenColor');
    const checked = name => document.querySelector(`input[name="${name}"]:checked`)?.value || '';
    const english = document.documentElement.lang.startsWith('en');
    let photoMode = false;
    let eligible = false;

    function currentPaint() {
      const hex = checked('color') === '其他' && data.normalizeColor(screenColor?.value);
      if (hex) return {id: 'custom', name: '其他', label: english ? 'Custom colour' : '自由配色', hex};
      return data.paints.find(paint => paint.name === checked('color')) || null;
    }
    function matchesModel() {
      const axles = checked('axles');
      const ladder = checked('ladder');
      return byId('modelDirect')?.value === 'JDV9382TDP'
        && checked('vehicleType') === '高低平板'
        && checked('variant') === '三轴低平板'
        && (!axles || axles === '3轴')
        && (!ladder || ladder === '机械爬梯');
    }
    function viewerUrl() {
      const params = new URLSearchParams();
      if (english) params.set('lang', 'en');
      const paint = currentPaint();
      if (paint) params.set('paint', paint.id);
      if (paint?.id === 'custom') params.set('customColor', paint.hex.slice(1));
      return '/showroom/jdv9382tdp/' + (params.size ? '?' + params.toString() : '');
    }
    function update() {
      eligible = matchesModel();
      panel.hidden = !eligible;
      stage.classList.toggle('has-lowbed-preview', eligible);
      document.body.classList.toggle('has-configurator-3d', eligible);
      byId('cfg3dUnavailable').hidden = eligible || byId('modelDirect')?.value !== 'JDV9382TDP';
      if (!eligible) return;
      const paint = currentPaint();
      const customChosen = checked('color') === '其他';
      byId('cfg3dPaintName').textContent = paint?.id === 'custom' ? paint.label + ' · ' + paint.hex.toUpperCase() : paint ? paint.label : (english ? 'Other colour · confirm the paint card' : '其他颜色 · 请确认色卡');
      palette.querySelectorAll('button').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.paint === paint?.id)));
      poster.src = (photoMode ? definition.photoUrl : definition.posterUrl) || definition.posterUrl;
      poster.alt = photoMode ? 'JDV9382TDP low-bed trailer reference photo' : 'JDV9382TDP 3D assembly showcase poster';
      photo.setAttribute('aria-pressed', String(photoMode));
      photo.textContent = photoMode ? (english ? '3D poster' : '3D 拼装图') : (english ? 'Real vehicle photo' : '实车参考');
      start.disabled = !eligible;
      byId('cfg3dFull').href = viewerUrl();
      status.textContent = customChosen && !paint
        ? (english ? 'Enter a valid HEX colour, or choose one of the RAL colours.' : '先输入有效的 HEX 色值，或从 RAL 色板中选择。')
        : (english ? 'Static image · open the assembly showcase to see the selected colour.' : '静态图不随色板变化；进入拼装展示可查看所选配色。');
    }
    function applyCustomColor(value) {
      const hex = data.normalizeColor(value);
      customHex.setAttribute('aria-invalid', String(!hex));
      byId('cfg3dColorError').hidden = Boolean(hex);
      if (!hex) return;
      screenColor.value = hex;
      const radio = Array.from(document.querySelectorAll('input[name="color"]')).find(input => input.value === '其他');
      if (radio) { radio.checked = true; radio.dispatchEvent(new Event('change', {bubbles: true})); }
    }
    data.paints.forEach(paint => {
      const button = document.createElement('button');
      button.type = 'button'; button.dataset.paint = paint.id;
      button.style.setProperty('--paint', paint.hex); button.title = paint.name;
      button.setAttribute('aria-label', paint.name); button.setAttribute('aria-pressed', 'false');
      button.addEventListener('click', () => {
        const radio = Array.from(document.querySelectorAll('input[name="color"]')).find(input => input.value === paint.name);
        if (!radio) return;
        radio.checked = true; radio.dispatchEvent(new Event('change', {bubbles: true}));
      });
      palette.append(button);
    });
    start.addEventListener('click', () => { if (eligible) window.location.href = viewerUrl(); });
    photo.addEventListener('click', () => { photoMode = !photoMode; update(); });
    poster.addEventListener('error', () => {
      if (!photoMode && definition.photoUrl) { photoMode = true; update(); }
      else status.textContent = english ? 'Preview image unavailable. Continue to the assembly showcase.' : '预览图暂时无法显示，可直接进入拼装展示。';
    });
    customColor?.addEventListener('input', () => applyCustomColor(customColor.value));
    customHex?.addEventListener('input', () => { if (data.normalizeColor(customHex.value)) applyCustomColor(customHex.value); else customHex.setAttribute('aria-invalid', 'true'); });
    customHex?.addEventListener('change', () => applyCustomColor(customHex.value));
    customHex?.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); applyCustomColor(customHex.value); } });
    document.addEventListener('change', event => {
      if (!event.target.matches('#modelDirect, input[name="vehicleType"], input[name="variant"], input[name="axles"], input[name="ladder"], input[name="color"]')) return;
      if (event.target.name === 'color' && checked('color') !== '其他' && screenColor) screenColor.value = '';
      photoMode = false;
      update();
    });
    update();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initConfigurator3d, {once: true});
  else initConfigurator3d();
})();
