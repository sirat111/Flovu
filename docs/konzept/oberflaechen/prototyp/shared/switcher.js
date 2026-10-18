// Explorations-Leiste: schaltet die Zustaende und die Geraetegroesse. Gehoert nicht zum Design der
// Variante, deshalb bewusst neutral und klein. Ausblenden mit ?chrome=0 (so bettet index.html die
// Varianten ein, und so zeigt die Geraeteansicht die Seite im Rahmen).
// Eine Seite mit eigenen Zustaenden setzt vorher window.fluvoStates = [[key, text], …].
(function () {
  const p = new URLSearchParams(location.search);
  if (p.get('chrome') === '0') return;
  const states = window.fluvoStates || [['normal', 'Normal'], ['leer', 'Leer'], ['hinweis', 'Hinweis'], ['offline', 'Offline'], ['stoss', 'Stoßzeit']];
  const current = p.get('state') || states[0][0];
  // Geraete aus dem Markenbuch: Tablet quer 1280 (Hauptfall), Tablet hoch 800, Handy 390.
  const DEVICES = [
    ['', 'Volle Breite'],
    ['quer', 'Tablet quer', 1280, 800],
    ['hoch', 'Tablet hoch', 800, 1280],
    ['handy', 'Handy (iPhone)', 390, 844],
  ];
  const device = DEVICES.find(([k]) => k && k === p.get('device'));

  const link = (text, on, set) => {
    const a = document.createElement('a');
    const q = new URLSearchParams(location.search);
    set(q);
    a.href = `?${q}`;
    a.textContent = text;
    a.style.cssText = `color:${on ? '#111' : '#eee'};background:${on ? '#eee' : 'transparent'};padding:2px 8px;border-radius:3px;text-decoration:none;border:1px solid #555`; // taste-skill-ignore: Explorations-Leiste, nicht Teil des Systems
    if (on) a.setAttribute('aria-current', 'page');
    return a;
  };
  const label = (text) => Object.assign(document.createElement('span'), { textContent: text });

  const bar = document.createElement('nav');
  bar.setAttribute('aria-label', 'Explorations-Leiste');
  bar.style.cssText = 'position:sticky;top:0;z-index:9999;display:flex;gap:4px;align-items:center;flex-wrap:wrap;padding:4px 8px;background:#111;color:#eee;font:12px/1.4 system-ui,sans-serif';
  bar.append(label('Zustand:'));
  for (const [key, text] of states) bar.append(link(text, key === current, (q) => q.set('state', key)));
  const sep = label('Gerät:');
  sep.style.marginLeft = '12px';
  bar.append(sep);
  for (const [key, text] of DEVICES)
    bar.append(link(text, key === (device ? device[0] : ''), (q) => (key ? q.set('device', key) : q.delete('device'))));
  // Thema zur Vorschau. Im Produkt wählt man es in den Einstellungen, nicht im Kopf jeder Seite
  // (Sirat 2026-10-18). Gleicher Schlüssel wie die Seiten, die ihn beim Laden lesen.
  const THEME_KEY = 'fluvo-theme';
  const readTheme = () => {
    try {
      return localStorage.getItem(THEME_KEY) || 'auto';
    } catch {
      return 'auto';
    }
  };
  // Mit theme-switching, sonst bleiben Knopf-Hintergründe im alten Thema hängen (Audit 2026-10-18).
  const applyTheme = (doc, t) => {
    const root = doc.documentElement;
    root.classList.add('theme-switching');
    if (t === 'auto') delete root.dataset.theme;
    else root.dataset.theme = t;
    requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('theme-switching')));
  };
  const themeLabel = label('Thema:');
  themeLabel.style.marginLeft = '12px';
  bar.append(themeLabel);
  const themeButtons = [
    ['auto', 'Auto'],
    ['light', 'Hell'],
    ['dark', 'Dunkel'],
  ].map(([key, text]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.dataset.theme = key;
    b.addEventListener('click', () => {
      try {
        localStorage.setItem(THEME_KEY, key);
      } catch {
        /* privater Modus: nur für diese Sitzung */
      }
      applyTheme(document, key);
      const inner = document.querySelector('iframe[data-vorschau]')?.contentDocument;
      if (inner) applyTheme(inner, key);
      mark();
    });
    bar.append(b);
    return b;
  });
  const mark = () => {
    const t = readTheme();
    for (const b of themeButtons) {
      const on = b.dataset.theme === t;
      b.setAttribute('aria-pressed', String(on));
      b.style.cssText = `font:inherit;cursor:pointer;color:${on ? '#111' : '#eee'};background:${on ? '#eee' : 'transparent'};padding:2px 8px;border-radius:3px;border:1px solid #555`; // taste-skill-ignore: Explorations-Leiste, nicht Teil des Systems
    }
  };
  mark();
  const back = Object.assign(document.createElement('a'), { href: '../index.html', textContent: '← Alle Seiten' });
  back.style.cssText = 'margin-left:auto;color:#eee';
  bar.append(back);
  document.body.prepend(bar);
  // Höhe der Leiste für Seitenblätter, die oben am Fenster beginnen; sonst verdeckt sie deren Kopf.
  const barHeight = () => document.documentElement.style.setProperty('--proto-bar', `${bar.getBoundingClientRect().height}px`);
  barHeight();
  addEventListener('resize', barHeight);
  if (!device) return;

  // Geraeteansicht: dieselbe Seite in einem Rahmen genau dieser Groesse, damit ihre eigenen
  // Breiten-Regeln greifen; passt der Rahmen nicht ins Fenster, wird er verkleinert (nicht beschnitten).
  const [, , w, h] = device;
  const inner = new URLSearchParams(location.search);
  inner.delete('device');
  inner.set('chrome', '0');
  document.getElementById('app').style.display = 'none';
  const stage = document.createElement('div');
  stage.style.cssText = 'position:fixed;inset:0;top:var(--bar-h,32px);display:grid;place-items:center;background:#2a2a2a;overflow:hidden'; // taste-skill-ignore: Explorations-Bühne, nicht Teil des Systems
  const box = document.createElement('div');
  const frame = document.createElement('iframe');
  frame.title = `Vorschau ${device[1]}`;
  frame.dataset.vorschau = '';
  frame.src = `${location.pathname}?${inner}`;
  // Handy: iPhone-artiges Gehäuse (390 × 844 wie iPhone 14/15). Als installierte App liegt die Seite
  // zwischen Statusleiste (47 px) und Home-Balken (34 px), also 390 × 763.
  const phone = device[0] === 'handy';
  const TOP = 47;
  const BOTTOM = 34;
  const BEZEL = 12;
  const frameH = phone ? h - TOP - BOTTOM : h;
  frame.style.cssText = `display:block;flex:none;width:${w}px;height:${frameH}px;border:0;background:#fff`; // taste-skill-ignore: Geraeterahmen
  let home = null;

  // Bildschirmtastatur: erscheint, sobald in der Seite ein Eingabefeld den Fokus hat, und nimmt ihr
  // unten Platz weg (so verhält sich eine installierte App auf Android mit interactive-widget=
  // resizes-content; iOS legt die Tastatur darüber). Ziffernblock bei inputmode numeric/tel.
  // Höhen ungefähr wie Gboard/iOS: Tablet quer 330, hoch 320, Handy 290 (mit Home-Bereich).
  const KB_H = { quer: 330, hoch: 320, handy: 290 }[device[0]];
  const LAYOUT = {
    text: [
      ['q', 'w', 'e', 'r', 't', 'z', 'u', 'i', 'o', 'p', 'ü'],
      ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'ö', 'ä'],
      ['⇧', 'y', 'x', 'c', 'v', 'b', 'n', 'm', '⌫'],
      ['123', ',', ' ', '.', '⏎'],
    ],
    sym: [
      ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
      ['-', '/', ':', ';', '(', ')', '€', '&', '@', '"'],
      ['#', '+', '.', ',', '?', '!', "'", '⌫'],
      ['ABC', ' ', '⏎'],
    ],
    num: [
      ['1', '2', '3'],
      ['4', '5', '6'],
      ['7', '8', '9'],
      ['+', '0', '⌫'],
      [' ', '⏎'],
    ],
  };
  const WIDE = { ' ': 5, '⇧': 1.5, '⌫': 1.5, '123': 1.5, ABC: 1.5, '⏎': 2 };
  const kb = document.createElement('div');
  kb.setAttribute('aria-hidden', 'true'); // nur Anschauung; Tastaturnutzer tippen direkt
  let kbMode = 'text';
  let kbShift = false;
  const kbTheme = () => {
    try {
      const [r, g, b] = getComputedStyle(frame.contentDocument.body).backgroundColor.match(/\d+/g).map(Number);
      return 0.299 * r + 0.587 * g + 0.114 * b > 140 ? 'light' : 'dark';
    } catch {
      return 'light';
    }
  };
  const drawKb = () => {
    const dark = kbTheme() === 'dark';
    const narrow = kbMode === 'num' && !phone;
    kb.style.cssText = `display:flex;flex:none;flex-direction:column;gap:8px;height:${KB_H}px;padding:10px ${narrow ? Math.round(w * 0.3) : 6}px ${phone ? 30 : 12}px;background:${dark ? '#202124' : '#d1d3d9'};font:500 ${phone ? 20 : 22}px/1 system-ui,-apple-system,sans-serif;user-select:none`; // taste-skill-ignore: Geraeterahmen
    kb.innerHTML = '';
    for (const row of LAYOUT[kbMode]) {
      const r = document.createElement('div');
      r.style.cssText = 'display:flex;gap:6px;flex:1;justify-content:center';
      for (const k of row) {
        const key = document.createElement('div');
        const special = k.length > 1 || '⇧⌫⏎'.includes(k);
        key.textContent = k === ' ' ? '' : kbShift && k.length === 1 && !special ? k.toUpperCase() : k;
        key.dataset.key = k;
        key.style.cssText = `flex:${WIDE[k] ?? 1};display:grid;place-items:center;border-radius:7px;cursor:pointer;background:${special ? (dark ? '#3c4043' : '#abb0bc') : dark ? '#5f6368' : '#fff'};color:${dark ? '#fff' : '#000'};box-shadow:0 1px 0 rgb(0 0 0 / .35);font-size:${special ? '0.8em' : '1em'}${k === '⇧' && kbShift ? ';outline:2px solid currentColor' : ''}`; // taste-skill-ignore: Geraeterahmen
        r.append(key);
      }
      kb.append(r);
    }
  };
  const showKb = (el) => {
    const mode = ['numeric', 'tel', 'decimal'].includes(el.inputMode) || el.type === 'tel' ? 'num' : 'text';
    if (kb.style.display === 'flex' && mode === kbMode) return;
    kbMode = mode;
    kbShift = false;
    drawKb();
    frame.style.height = `${frameH - KB_H + (phone ? BOTTOM : 0)}px`;
    if (home) home.style.display = 'none';
    // Wie auf dem Gerät: das Feld rutscht über die Tastatur.
    requestAnimationFrame(() => el.scrollIntoView({ block: 'nearest' }));
  };
  const hideKb = () => {
    kb.style.display = 'none';
    frame.style.height = `${frameH}px`;
    if (home) home.style.display = 'grid';
  };
  hideKb();
  // Die Tastatur darf den Fokus nicht aus der Seite nehmen, sonst schlösse sie sich beim Tippen.
  kb.addEventListener('mousedown', (e) => e.preventDefault());
  kb.addEventListener('click', (e) => {
    const k = e.target.closest('[data-key]')?.dataset.key;
    const win = frame.contentWindow;
    const el = frame.contentDocument.activeElement;
    if (!k || !el || !('value' in el)) return;
    if (k === '⇧') kbShift = !kbShift;
    else if (k === '123') kbMode = 'sym';
    else if (k === 'ABC') kbMode = 'text';
    else if (k === '⏎') {
      el.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      if (el.tagName === 'TEXTAREA') el.setRangeText('\n', el.selectionStart, el.selectionEnd, 'end');
      else return;
    } else {
      const s = el.selectionStart;
      const t = el.selectionEnd;
      if (k === '⌫') el.setRangeText('', s === t ? Math.max(0, s - 1) : s, t, 'end');
      else el.setRangeText(kbShift ? k.toUpperCase() : k, s, t, 'end');
      kbShift = false;
      el.dispatchEvent(new win.Event('input', { bubbles: true }));
    }
    drawKb();
  });

  // Tablet und Handy haben schwebende Bildlaufleisten; eine feste Leiste würde dem Rahmen 15 px Breite
  // stehlen, die das echte Gerät hat. Dazu: Tastatur bei Fokus in einem Eingabefeld.
  frame.addEventListener('load', () => {
    const doc = frame.contentDocument;
    doc.documentElement.style.scrollbarWidth = 'none';
    hideKb();
    const isField = (t) => t?.matches?.('textarea, input:not([type=button]):not([type=checkbox]):not([type=radio])');
    doc.addEventListener('focusin', (e) => {
      if (isField(e.target)) showKb(e.target);
    });
    doc.addEventListener('focusout', () =>
      setTimeout(() => {
        if (!isField(doc.activeElement)) hideKb();
      }, 0),
    );
    if (isField(doc.activeElement)) showKb(doc.activeElement);
  });

  let shell;
  let outerW = w;
  let outerH = h;
  if (!phone) {
    shell = document.createElement('div');
    shell.style.cssText = `width:${w}px;height:${h}px;border-radius:18px;overflow:hidden;display:flex;flex-direction:column;background:#fff;transform-origin:0 0`; // taste-skill-ignore: Geraeterahmen
    shell.append(frame, kb);
  } else {
    shell = document.createElement('div');
    outerW = w + 2 * BEZEL;
    outerH = h + 2 * BEZEL;
    shell.style.cssText = `width:${outerW}px;height:${outerH}px;padding:${BEZEL}px;border-radius:60px;background:#1c1c1e;box-shadow:inset 0 0 0 2px #3a3a3c,0 30px 60px rgb(0 0 0 / .5);transform-origin:0 0`; // taste-skill-ignore: Geraeterahmen
    const screen = document.createElement('div');
    screen.style.cssText = `position:relative;width:${w}px;height:${h}px;border-radius:48px;overflow:hidden;display:flex;flex-direction:column;background:#fff`; // taste-skill-ignore: Geraeterahmen
    const status = document.createElement('div');
    status.style.cssText = `height:${TOP}px;flex:none;display:flex;align-items:center;justify-content:space-between;padding:0 30px 0 44px;font:600 16px/1 system-ui,-apple-system,sans-serif`; // taste-skill-ignore: Geraeterahmen
    status.innerHTML =
      '<span>19:42</span><svg width="68" height="13" viewBox="0 0 68 13" fill="currentColor" aria-hidden="true"><rect x="0" y="8" width="3" height="5" rx="1"/><rect x="5" y="5.5" width="3" height="7.5" rx="1"/><rect x="10" y="3" width="3" height="10" rx="1"/><rect x="15" y="0.5" width="3" height="12.5" rx="1"/><path d="M30 3.2a10 10 0 0 1 13 0l-1.4 1.5a8 8 0 0 0-10.2 0zM32.4 5.8a6.4 6.4 0 0 1 8.2 0l-1.5 1.5a4.3 4.3 0 0 0-5.2 0zM36.5 10.6l-1.9-1.9a2.6 2.6 0 0 1 3.8 0z"/><rect x="45.5" y="1" width="20" height="11" rx="3.2" fill="none" stroke="currentColor" stroke-opacity=".4"/><rect x="47.5" y="3" width="14" height="7" rx="1.6"/><rect x="66.3" y="4.5" width="1.5" height="4" rx=".7" fill-opacity=".4"/></svg>';
    const island = document.createElement('div');
    island.style.cssText = 'position:absolute;top:11px;left:50%;transform:translateX(-50%);width:124px;height:36px;border-radius:20px;background:#000'; // taste-skill-ignore: Geraeterahmen
    home = document.createElement('div');
    home.style.cssText = `height:${BOTTOM}px;flex:none;display:grid;place-items:center`; // taste-skill-ignore: Geraeterahmen
    const homeBar = document.createElement('span');
    homeBar.style.cssText = 'width:134px;height:5px;border-radius:3px;background:currentColor'; // taste-skill-ignore: Geraeterahmen
    home.append(homeBar);
    screen.append(status, frame, kb, home, island);
    shell.append(screen);
    // Status- und Home-Bereich in der Grundfarbe der Seite, Schrift hell oder dunkel je nach Thema.
    const sync = () => {
      try {
        const bg = getComputedStyle(frame.contentDocument.body).backgroundColor;
        const [r, g, b] = bg.match(/\d+/g).map(Number);
        const ink = 0.299 * r + 0.587 * g + 0.114 * b > 140 ? '#000' : '#fff';
        for (const el of [status, home]) {
          el.style.background = bg;
          el.style.color = ink;
        }
      } catch {
        /* Seite lädt noch */
      }
    };
    setInterval(sync, 400);
  }
  box.append(shell);
  stage.append(box);
  document.body.append(stage);
  const fit = () => {
    const barH = bar.getBoundingClientRect().height;
    stage.style.top = `${barH}px`;
    const s = Math.min(1, (innerWidth - 32) / outerW, (innerHeight - barH - 32) / outerH);
    shell.style.transform = `scale(${s})`;
    box.style.cssText = `width:${outerW * s}px;height:${outerH * s}px`;
  };
  fit();
  addEventListener('resize', fit);
})();
