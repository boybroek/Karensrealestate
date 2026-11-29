// Listing detail page: photo lightbox, "read more" for long descriptions, map loaded on request.

// ---------- lightbox ----------
const gallery = document.querySelector<HTMLElement>('[data-gallery]');
const box = document.querySelector<HTMLDialogElement>('[data-lightbox]');
if (gallery && box && typeof box.showModal === 'function') {
  let photos: string[] = [];
  try { photos = JSON.parse(gallery.dataset.photos ?? '[]'); } catch { /* keep links working */ }
  photos = photos.filter((u) => typeof u === 'string' && u.startsWith('https://pararius-office-prod.global.ssl.fastly.net/'));
  const img = box.querySelector<HTMLImageElement>('[data-lb-img]')!;
  const cap = box.querySelector<HTMLElement>('[data-lb-cap]')!;
  let i = 0;
  const show = (n: number) => {
    i = (n + photos.length) % photos.length;
    img.src = photos[i];
    cap.textContent = (cap.dataset.template ?? '{n} / {total}').replace('{n}', String(i + 1)).replace('{total}', String(photos.length));
    // Preload the next one for a snappy feel.
    const next = new Image(); next.src = photos[(i + 1) % photos.length];
  };
  const open = (n: number) => { show(n); box.showModal(); };

  gallery.addEventListener('click', (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-index], [data-open]');
    if (!t || !photos.length) return;
    e.preventDefault();
    open(Number(t.dataset.index ?? t.dataset.open ?? 0));
  });
  box.querySelector('[data-close]')?.addEventListener('click', () => box.close());
  box.querySelector('[data-prev]')?.addEventListener('click', () => show(i - 1));
  box.querySelector('[data-next]')?.addEventListener('click', () => show(i + 1));
  box.addEventListener('click', (e) => { if (e.target === box) box.close(); });
  box.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') show(i - 1);
    if (e.key === 'ArrowRight') show(i + 1);
  });
  let x0: number | null = null;
  box.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
  box.addEventListener('touchend', (e) => {
    if (x0 === null) return;
    const dx = e.changedTouches[0].clientX - x0;
    if (Math.abs(dx) > 40) show(i + (dx < 0 ? 1 : -1));
    x0 = null;
  });
}

// ---------- read more ----------
for (const desc of document.querySelectorAll<HTMLElement>('[data-clamp]')) {
  if (desc.scrollHeight < 420) continue;
  desc.classList.add('is-clamped');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'ld-desc__toggle';
  btn.textContent = desc.dataset.more ?? 'Lees verder';
  btn.setAttribute('aria-expanded', 'false');
  btn.addEventListener('click', () => {
    const open = desc.classList.toggle('is-clamped') === false;
    btn.textContent = open ? desc.dataset.less ?? '' : desc.dataset.more ?? '';
    btn.setAttribute('aria-expanded', String(open));
  });
  desc.after(btn);
}

// ---------- map on request (no third-party request before the visitor asks) ----------
for (const map of document.querySelectorAll<HTMLElement>('.ld-map[data-map-src]')) {
  map.querySelector('button')?.addEventListener('click', () => {
    const f = document.createElement('iframe');
    f.src = map.dataset.mapSrc!;
    f.title = map.dataset.mapTitle ?? '';
    f.referrerPolicy = 'no-referrer';
    map.replaceChildren(f);
  }, { once: true });
}
