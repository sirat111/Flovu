// Browser-Prüfdurchgang für eine Variante: lädt jeden Zustand in jeder Breite in einen unsichtbaren
// Rahmen und meldet horizontalen Überlauf, Tippziele unter 44 px und Text unter WCAG AA (gegen den
// tatsächlich gemalten Hintergrund). Optional mit Thema und mit einer aufgeklappten Bestellung.
// Nutzung in der Browser-Konsole der Vorschau (Startbefehl „design-system“):
//   const { audit } = await import('/pruefung/audit.mjs');
//   await audit('referenz/annahme-uebersicht', { theme: 'dark' });
const parse = (c) => {
  const m = c.match(/rgba?\(([^)]+)\)/);
  if (!m) return null;
  const p = m[1]
    .split(/[ ,/]+/)
    .filter(Boolean)
    .map(Number);
  return { r: p[0], g: p[1], b: p[2], a: p[3] === undefined ? 1 : p[3] };
};
const lum = ({ r, g, b }) => {
  const f = (c) => {
    const x = c / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const ratio = (a, b) => {
  const x = lum(a);
  const y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
const bgOf = (el, w) => {
  for (let e = el; e; e = e.parentElement) {
    const c = parse(w.getComputedStyle(e).backgroundColor);
    if (c && c.a > 0.5) return c;
  }
  return (
    parse(w.getComputedStyle(el.ownerDocument.body).backgroundColor) ?? { r: 255, g: 255, b: 255 }
  );
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function audit(
  variant,
  {
    theme = null,
    states = ['normal', 'leer', 'hinweis', 'offline', 'stoss'],
    widths = [
      [1280, 800],
      [800, 1280],
      [390, 844],
      [360, 740],
    ],
  } = {},
) {
  const issues = [];
  let runs = 0;
  // Übergänge (z. B. 140 ms Hintergrund) erst ausklingen lassen, sonst misst man Zwischenfarben.
  const settle = theme ? 320 : 120;
  for (const s of states)
    for (const [wd, hh] of widths) {
      const f = document.createElement('iframe');
      f.style.cssText = `position:absolute;left:-5000px;top:0;width:${wd}px;height:${hh}px;border:0`;
      document.body.append(f);
      await new Promise((res) => {
        f.onload = res;
        f.src = `/${variant}/index.html?state=${s}&chrome=0&t=${Date.now()}`;
      });
      const d = f.contentDocument;
      const w = f.contentWindow;
      // Ohne Überblendungen messen: das Prüfskript schaltet das Thema direkt, nicht über die Seite.
      const still = d.createElement('style');
      still.textContent = '*,*::before,*::after{transition:none!important}';
      d.head.append(still);
      if (theme) d.documentElement.dataset.theme = theme;
      await wait(settle);
      for (const pass of [0, 1]) {
        if (pass) {
          const o = d.querySelector(
            '.row__open, .card [data-act="select"], .row__select, .dep__select, .blk__pick, .ticket__toggle',
          );
          if (!o) continue;
          o.click();
          await wait(settle);
        }
        runs++;
        const tag = `${s} ${wd}${theme ? ` ${theme}` : ''}${pass ? ' offen' : ''}`;
        const ov = d.documentElement.scrollWidth - wd;
        if (ov > 1) issues.push(`${tag}: Überlauf ${ov}px`);
        for (const b of d.querySelectorAll(
          'button:not(.scrim):not(.row__open):not(.row__select):not(.dep__select):not(.blk__pick), summary, .lage a',
        )) {
          const r = b.getBoundingClientRect();
          if (r.width && r.height < 44)
            issues.push(
              `${tag}: Tippziel ${Math.round(r.height)}px „${b.textContent.trim().slice(0, 18)}“`,
            );
        }
        const sheet = d.querySelector('.sheet');
        const walker = d.createTreeWalker(d.getElementById('app') ?? d.body, NodeFilter.SHOW_TEXT);
        const seen = new Set();
        while (walker.nextNode()) {
          const el = walker.currentNode.parentElement;
          if (
            !walker.currentNode.textContent.trim() ||
            seen.has(el) ||
            el.closest('.visually-hidden')
          )
            continue;
          seen.add(el);
          if (sheet && !sheet.contains(el)) continue; // hinter dem Schleier
          const cs = w.getComputedStyle(el);
          const size = parseFloat(cs.fontSize);
          const large = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700);
          const r = ratio(parse(cs.color), bgOf(el, w));
          if (r < (large ? 3 : 4.5))
            issues.push(
              `${tag}: Kontrast ${r.toFixed(2)}:1 „${walker.currentNode.textContent.trim().slice(0, 22)}“`,
            );
        }
      }
      f.remove();
    }
  return { variant, theme, runs, issues: [...new Set(issues)] };
}
