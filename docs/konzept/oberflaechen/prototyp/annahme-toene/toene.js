// Hörprobe: Töne als Zahlenreihen im Browser erzeugt, wie in apps/web-staff/src/live/tones.ts. Keine Datei.
const PERIOD = 3;
const TONES = [
  {
    key: 'heute',
    name: 'A · Heute',
    hint: 'Zwei kurze, aufsteigende Pieptöne.',
    notes: [
      { hertz: 880, from: 0, seconds: 0.2 },
      { hertz: 1175, from: 0.28, seconds: 0.28 },
    ],
  },
  {
    key: 'gong',
    name: 'B · Gong',
    hint: 'Ding-dong wie eine Ladenglocke, klingt weich aus.',
    notes: [
      { hertz: 659, from: 0, seconds: 0.9, decay: 3 },
      { hertz: 523, from: 0.45, seconds: 1.2, decay: 3 },
    ],
  },
  {
    key: 'dreiklang',
    name: 'C · Dreiklang',
    hint: 'Drei schnelle, aufsteigende Töne, hell und freundlich.',
    notes: [
      { hertz: 523, from: 0, seconds: 0.35, decay: 5 },
      { hertz: 659, from: 0.15, seconds: 0.35, decay: 5 },
      { hertz: 784, from: 0.3, seconds: 0.7, decay: 4 },
    ],
  },
  {
    key: 'telefon',
    name: 'D · Telefon',
    hint: 'Schnelles Trillern wie ein altes Telefon, zweimal. Am auffälligsten.',
    notes: trill(),
  },
  {
    key: 'kueche',
    name: 'E · Küchenglocke',
    hint: 'Ein heller Schlag, der lange nachklingt; zweimal.',
    notes: [
      { hertz: 1568, from: 0, seconds: 1.1, decay: 3.5 },
      { hertz: 1568, from: 1.2, seconds: 1.1, decay: 3.5 },
    ],
  },
  {
    key: 'rueckruf',
    name: 'Rückruf (bleibt so)',
    hint: 'Ein einzelner, tiefer Ton, nur einmal je neuem Zettel.',
    notes: [{ hertz: 440, from: 0, seconds: 0.45 }],
    once: true,
  },
];

function trill() {
  const notes = [];
  for (const start of [0, 0.7]) {
    for (let i = 0; i < 12; i += 1) {
      notes.push({ hertz: i % 2 ? 1250 : 1000, from: start + i * 0.04, seconds: 0.04, edge: 0.004 });
    }
  }
  return notes;
}

let context;
let loop;

function audio() {
  context ??= new AudioContext();
  return context;
}

function bufferOf(tone) {
  const ctx = audio();
  const seconds = tone.once ? 0.6 : PERIOD;
  const buffer = ctx.createBuffer(1, Math.round(seconds * ctx.sampleRate), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  const peak = 0.8 / 1.3;
  for (const note of tone.notes) {
    const start = Math.round(note.from * ctx.sampleRate);
    const count = Math.round(note.seconds * ctx.sampleRate);
    const edge = note.edge ?? 0.02;
    for (let i = 0; i < count && start + i < data.length; i += 1) {
      const at = i / ctx.sampleRate;
      const fade = Math.min(1, at / edge, (note.seconds - at) / edge);
      const decay = note.decay ? Math.exp(-note.decay * at) : 1;
      const angle = 2 * Math.PI * note.hertz * at;
      data[start + i] += peak * fade * decay * (Math.sin(angle) + 0.3 * Math.sin(3 * angle));
    }
  }
  return buffer;
}

function stop() {
  loop?.stop();
  loop = undefined;
  for (const button of document.querySelectorAll('[data-loop]')) button.textContent = 'Im Takt';
}

function play(tone, repeat) {
  stop();
  const source = audio().createBufferSource();
  source.buffer = bufferOf(tone);
  source.loop = repeat;
  source.connect(audio().destination);
  source.start();
  if (repeat) loop = source;
}

const list = document.getElementById('tones');
for (const tone of TONES) {
  const item = document.createElement('li');
  item.className = 'tone';
  item.innerHTML = `<div class="tone__text"><div class="tone__name"></div><div class="tone__hint"></div></div>`;
  item.querySelector('.tone__name').textContent = tone.name;
  item.querySelector('.tone__hint').textContent = tone.hint;
  const once = document.createElement('button');
  once.type = 'button';
  once.className = 'btn';
  once.textContent = 'Einmal';
  once.setAttribute('aria-label', `${tone.name} einmal abspielen`);
  once.addEventListener('click', () => play(tone, false));
  item.append(once);
  if (!tone.once) {
    const repeat = document.createElement('button');
    repeat.type = 'button';
    repeat.className = 'btn';
    repeat.dataset.loop = tone.key;
    repeat.textContent = 'Im Takt';
    repeat.addEventListener('click', () => {
      const running = repeat.textContent === 'Anhalten';
      stop();
      if (running) return;
      play(tone, true);
      repeat.textContent = 'Anhalten';
    });
    item.append(repeat);
  }
  list.append(item);
}

const ack = document.getElementById('ack');
document.getElementById('toggle').addEventListener('click', (event) => {
  const on = ack.classList.toggle('btn--ringing');
  event.currentTarget.textContent = on ? 'Leuchten aus' : 'Leuchten an';
});
