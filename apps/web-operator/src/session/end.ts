import type { InputFate } from '../unsaved-input';

// Wie eine Sitzung zu Ende ging und was die Anmelde-Seite danach sagt, sichtbar und als Ansage. Die Eingabe selbst
// überlebt es nicht (ADR 0071); verschwiegen wird das nicht.

export interface SessionEnd {
  // `false`: Die Person hat sich selbst abgemeldet.
  readonly expired: boolean;
  // Was mit Getipptem ist; was jemand selbst verworfen hat, zählt als `none`.
  readonly input: InputFate;
}

const SENTENCES: Readonly<Record<InputFate, string | null>> = {
  none: null,
  saved: 'Deine Eingabe wurde noch gespeichert.',
  lost: 'Deine Eingabe wurde nicht gespeichert.',
  unclear:
    'Unklar, ob deine Eingabe noch gespeichert wurde. Sieh nach, bevor du sie noch einmal anlegst.',
};

// Was angesagt wird. Hat sich nur geklärt, was mit der Eingabe ist (`again`), genügt das: Das Ganze noch einmal klänge, als
// wäre noch eine Sitzung zu Ende.
export function endAnnouncement(ended: SessionEnd, again: boolean): string {
  const { title, text } = endNote(ended);
  if (again) return SENTENCES[ended.input] ?? title;
  return text === '' ? title : `${title} ${text}`;
}

export function endNote({ expired, input }: SessionEnd): {
  readonly title: string;
  readonly text: string;
} {
  const sentences = [
    expired ? 'Deine Sitzung ist abgelaufen oder wurde beendet.' : null,
    SENTENCES[input],
  ];
  return {
    title: expired ? 'Bitte neu anmelden.' : 'Abgemeldet.',
    text: sentences.filter((sentence) => sentence !== null).join(' '),
  };
}
