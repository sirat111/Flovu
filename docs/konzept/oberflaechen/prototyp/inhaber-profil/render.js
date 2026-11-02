// Prototyp K10 · Inhaber · Profil. Ziel des Personen-Symbols in der Leiste: Wer ist angemeldet, Thema dieses
// Geräts, Abmelden. Die Inhaber-Anmeldung selbst ist noch nicht entschieden (E-Mail-Link oder PIN plus Gerät).
(function () {
  const I = window.fluvoIcon;
  const O = window.fluvoOwner;

  window.fluvoStates = [['normal', 'Normal']];

  const readTheme = () => {
    try {
      return localStorage.getItem('fluvo-theme') || 'auto';
    } catch {
      return 'auto';
    }
  };
  const ui = { sheet: null, theme: readTheme() };

  const person = () => `
    <section class="panel" aria-labelledby="h-person">
      <h2 id="h-person">Angemeldet</h2>
      <div class="setrow setrow--icon">
        <span class="setrow__ic">${I('user')}</span>
        <div class="setrow__main"><b>Sven</b><span>Inhaber · Pizzeria Beispiel</span></div>
      </div>
      <div>${O.btn({ label: 'Abmelden', act: 'logout' })}</div>
    </section>`;

  const theme = () => `
    <section class="panel" aria-labelledby="h-theme">
      <h2 id="h-theme">Thema</h2>
      <div class="seg" role="group" aria-labelledby="h-theme">${[
        ['auto', 'Auto'],
        ['light', 'Hell'],
        ['dark', 'Dunkel'],
      ]
        .map(([k, l]) => `<button type="button" class="btn" data-act="theme" data-key="${k}" data-focus-key="theme-${k}" aria-pressed="${ui.theme === k}">${ui.theme === k ? I('check') : ''}${l}</button>`)
        .join('')}</div>
      <p class="panel__hint">Gilt nur für dieses Gerät.</p>
    </section>`;

  const render = () => `
    ${O.head({ title: 'Profil' })}
    <main class="page">
      <div class="page__grid">
        ${person()}
        ${theme()}
      </div>
    </main>`;

  const app = O.mount({
    ui,
    render,
    current: 'profil',
    acts: {
      theme({ key, focusKey }) {
        ui.theme = key;
        const root = document.documentElement;
        root.classList.add('theme-switching');
        try {
          localStorage.setItem('fluvo-theme', key);
        } catch {
          /* privater Modus */
        }
        if (key === 'auto') delete root.dataset.theme;
        else root.dataset.theme = key;
        requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('theme-switching')));
        return focusKey;
      },
      logout() {
        app.toast('Prototyp: Hier endet die Sitzung. Danach braucht es eine neue Anmeldung.');
      },
    },
  });
})();
