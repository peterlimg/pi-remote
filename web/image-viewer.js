export function createImageViewer({ reducedMotion, preloadImage }) {
  const $ = id => document.getElementById(id);
  const viewer = $('image-viewer'), stage = $('image-stage'), fullImage = viewer.querySelector('img');
  const pointers = new Map();
  let zoom = 1, x = 0, y = 0, pull, gallery, tap, lastTap;

  function resetPull() {
    pull = undefined; viewer.style.transform = ''; stage.style.transform = '';
  }

  function position(nextZoom = zoom, nextX = x, nextY = y) {
    fullImage.getAnimations().forEach(animation => animation.cancel());
    zoom = Math.max(1, Math.min(8, nextZoom));
    const fit = Math.min(stage.clientWidth / (fullImage.naturalWidth || 1), stage.clientHeight / (fullImage.naturalHeight || 1));
    const limitX = Math.max(0, (fullImage.naturalWidth * fit * zoom - stage.clientWidth) / 2);
    const limitY = Math.max(0, (fullImage.naturalHeight * fit * zoom - stage.clientHeight) / 2);
    x = Math.max(-limitX, Math.min(limitX, nextX)); y = Math.max(-limitY, Math.min(limitY, nextY));
    fullImage.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`;
    stage.classList.toggle('zoomed', zoom > 1);
    $('image-zoom-reset').textContent = Math.round(zoom * 100) + '%';
    $('image-zoom-out').disabled = zoom <= 1; $('image-zoom-in').disabled = zoom >= 8;
  }

  function zoomTo(target, originX = 0, originY = 0) {
    const from = getComputedStyle(fullImage).transform;
    const next = Math.max(1, Math.min(8, target)), ratio = next / zoom;
    position(next, originX - (originX - x) * ratio, originY - (originY - y) * ratio);
    if (!reducedMotion()) fullImage.animate({ transform: [from, fullImage.style.transform] },
      { duration: 260, easing: 'cubic-bezier(.16, 1, .3, 1)' });
  }

  function fitZoom() {
    const width = stage.clientWidth / (fullImage.naturalWidth || 1), height = stage.clientHeight / (fullImage.naturalHeight || 1);
    const fit = Math.min(width, height);
    return matchMedia('(max-width: 700px)').matches && fit ? Math.min(8, width / fit) : 1;
  }

  const galleryItems = () => [...(gallery?.querySelectorAll('[data-image-key], #attachments a') ?? [])];
  const galleryHref = item => item?.href ?? item?.querySelector('a')?.href;

  function show(href) {
    resetPull(); pointers.clear(); tap = lastTap = undefined;
    fullImage.src = href; position(1, 0, 0);
    const items = galleryItems(), index = items.findIndex(item => galleryHref(item) === href);
    $('image-position').textContent = `${index + 1} / ${items.length}`;
    $('image-position').hidden = index < 0 || items.length < 2;
    if (index >= 0) for (const item of [items[index - 1], items[index + 1]]) if (item?.dataset.imageKey) preloadImage(item.dataset.imageKey);
  }

  function open(event) {
    event.preventDefault();
    gallery = event.currentTarget.closest('#transcript, #attachments, #coordinator-log');
    viewer.showModal(); show(event.currentTarget.href); viewer.focus();
  }

  function step(delta) {
    const items = galleryItems(), index = items.findIndex(item => galleryHref(item) === fullImage.src);
    const href = index >= 0 && galleryHref(items[index + delta]);
    if (href) show(href);
  }

  function gesture() {
    const [a, b = a] = [...pointers.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.hypot(a.x - b.x, a.y - b.y) };
  }

  $('image-close').addEventListener('click', () => viewer.close());
  $('image-zoom-in').addEventListener('click', () => zoomTo(zoom * 2));
  $('image-zoom-out').addEventListener('click', () => zoomTo(zoom / 2));
  $('image-zoom-reset').addEventListener('click', () => position(1, 0, 0));
  fullImage.addEventListener('load', () => {
    if (!viewer.open) return;
    const width = stage.clientWidth / fullImage.naturalWidth, height = stage.clientHeight / fullImage.naturalHeight;
    const fit = Math.min(width, height);
    if (!fit) return;
    const target = fitZoom();
    const top = Math.max(0, (fullImage.naturalHeight * fit * target - stage.clientHeight) / 2);
    position(target, 0, top);
  });
  new ResizeObserver(() => { if (viewer.open) position(); }).observe(stage);
  viewer.addEventListener('close', () => {
    fullImage.getAnimations().forEach(animation => animation.cancel());
    pointers.clear(); tap = lastTap = undefined; resetPull();
  });
  viewer.addEventListener('keydown', event => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (['+', '='].includes(event.key)) zoomTo(zoom * 2);
    else if (event.key === '-') zoomTo(zoom / 2);
    else if (event.key === '0') position(1, 0, 0);
    else if (event.key.startsWith('Arrow')) position(zoom,
      x + (event.key === 'ArrowLeft' ? 50 : event.key === 'ArrowRight' ? -50 : 0),
      y + (event.key === 'ArrowUp' ? 50 : event.key === 'ArrowDown' ? -50 : 0));
    else return;
    event.preventDefault();
  });
  stage.addEventListener('pointerdown', event => {
    if (event.button !== 0 || pointers.size >= 2) return;
    if (fullImage.getAnimations().length) {
      const transform = new DOMMatrix(getComputedStyle(fullImage).transform);
      position(transform.a, transform.e, transform.f);
    }
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    tap = pointers.size === 1 ? { x: event.clientX, y: event.clientY, time: event.timeStamp, pointerType: event.pointerType } : undefined;
    if (!tap) lastTap = undefined;
    resetPull();
    if (event.pointerType === 'touch' && pointers.size === 1) {
      const fit = Math.min(stage.clientWidth / (fullImage.naturalWidth || 1), stage.clientHeight / (fullImage.naturalHeight || 1));
      const width = fullImage.naturalWidth * fit * zoom;
      const top = y + (stage.clientHeight - fullImage.naturalHeight * fit * zoom) / 2;
      if (width <= stage.clientWidth + 1) pull = { x: event.clientX, y: event.clientY, distance: 0, canDismiss: top >= -1 };
    }
    if (event.pointerType === 'mouse') stage.setPointerCapture(event.pointerId);
  });
  stage.addEventListener('pointermove', event => {
    if (!pointers.has(event.pointerId)) return;
    if (tap && Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > 10) tap = lastTap = undefined;
    const before = gesture();
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pull) {
      const dx = event.clientX - pull.x, dy = event.clientY - pull.y;
      if (!pull.axis) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
        pull.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : pull.canDismiss && dy > 0 ? 'y' : undefined;
        if (!pull.axis) resetPull();
      }
      if (pull?.axis === 'x') {
        pull.distance = dx;
        stage.style.transform = `translateX(${dx}px)`;
        return;
      }
      if (pull) {
        pull.distance = Math.max(0, dy);
        viewer.style.transform = `translateY(${pull.distance}px)`;
        return;
      }
    }
    const after = gesture(), box = stage.getBoundingClientRect();
    const nextZoom = Math.max(1, Math.min(8, before.distance ? zoom * after.distance / before.distance : zoom));
    const originX = before.x - box.x - box.width / 2, originY = before.y - box.y - box.height / 2;
    const ratio = nextZoom / zoom;
    position(nextZoom, originX - (originX - x) * ratio + after.x - before.x, originY - (originY - y) * ratio + after.y - before.y);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) stage.addEventListener(type, event => {
    if (!pointers.has(event.pointerId)) return;
    const currentPull = type === 'pointerup' ? pull : undefined;
    const currentTap = type === 'pointerup' && tap && event.timeStamp - tap.time <= 350 &&
      Math.hypot(event.clientX - tap.x, event.clientY - tap.y) <= 10 ? tap : undefined;
    pointers.delete(event.pointerId); tap = undefined; resetPull();
    if (currentPull?.axis === 'y' && currentPull.distance >= 80) viewer.close();
    else if (currentPull?.axis === 'x' && Math.abs(currentPull.distance) >= 60) step(currentPull.distance < 0 ? 1 : -1);
    if (currentTap && lastTap && currentTap.pointerType === lastTap.pointerType && event.timeStamp - lastTap.time <= 350 &&
        Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) <= 24) {
      const box = stage.getBoundingClientRect(), fit = fitZoom();
      zoomTo(zoom > fit + 0.01 ? fit : fit * 2, event.clientX - box.x - box.width / 2, event.clientY - box.y - box.height / 2);
      lastTap = undefined;
    } else lastTap = currentTap ? { ...currentTap, time: event.timeStamp } : undefined;
  });

  return {
    open,
    isOpen: () => viewer.open,
    currentSrc: () => fullImage.src
  };
}
