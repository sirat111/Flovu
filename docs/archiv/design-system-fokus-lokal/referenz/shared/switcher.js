// Explorations-Leiste: schaltet die Zustaende. Gehoert nicht zum Design der Variante, deshalb bewusst
// neutral und klein. Ausblenden mit ?chrome=0 (so bettet index.html die Varianten ein).
(function () {
  const p = new URLSearchParams(location.search);
  if (p.get('chrome') === '0') return;
  const current = p.get('state') || 'normal';
  const bar = document.createElement('nav');
  bar.setAttribute('aria-label', 'Explorations-Leiste');
  bar.style.cssText = 'position:sticky;top:0;z-index:9999;display:flex;gap:4px;align-items:center;flex-wrap:wrap;padding:4px 8px;background:#111;color:#eee;font:12px/1.4 system-ui,sans-serif';
  bar.append(Object.assign(document.createElement('span'), { textContent: 'Zustand:' }));
  for (const [key, text] of [['normal', 'Normal'], ['leer', 'Leer'], ['hinweis', 'Hinweis'], ['offline', 'Offline'], ['stoss', 'Stoßzeit']]) {
    const a = document.createElement('a');
    const q = new URLSearchParams(location.search);
    q.set('state', key);
    a.href = `?${q}`;
    a.textContent = text;
    const on = key === current;
    a.style.cssText = `color:${on ? '#111' : '#eee'};background:${on ? '#eee' : 'transparent'};padding:2px 8px;border-radius:3px;text-decoration:none;border:1px solid #555`; // taste-skill-ignore: Explorations-Leiste, nicht Teil des Systems
    if (on) a.setAttribute('aria-current', 'page');
    bar.append(a);
  }
  const back = Object.assign(document.createElement('a'), { href: '../../index.html', textContent: '← Design-System' });
  back.style.cssText = 'margin-left:auto;color:#eee';
  bar.append(back);
  document.body.prepend(bar);
})();
