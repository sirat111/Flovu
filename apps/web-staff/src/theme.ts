import { ThemeChoiceSchema, type ThemeChoice } from '@fluvo/schemas';

// Thema dieses Geräts (tokens.css): `data-theme` an der Wurzel setzt hell oder dunkel fest, ohne den Wert folgt
// die App dem Gerät. Gespeichert wird nur die Wahl, wie der Geräte-Code im localStorage; was dort steht, wird
// geprüft, bevor es gilt. Der Speicher kann im privaten Modus werfen: Dann folgt die App dem Gerät.

export const THEME_STORAGE_KEY = 'fluvo.theme';

export function readThemeChoice(): ThemeChoice {
  let raw: string | null;
  try {
    raw = localStorage.getItem(THEME_STORAGE_KEY);
  } catch {
    return 'auto';
  }
  const parsed = ThemeChoiceSchema.safeParse(raw);
  return parsed.success ? parsed.data : 'auto';
}

// Gibt zurück, OB gespeichert werden konnte; die Oberfläche sagt es, wenn nicht.
export function saveThemeChoice(choice: ThemeChoice): boolean {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, choice);
    return true;
  } catch {
    return false;
  }
}

export function applyThemeChoice(
  choice: ThemeChoice,
  root: HTMLElement = document.documentElement,
): void {
  if (choice === 'auto') delete root.dataset['theme'];
  else root.dataset['theme'] = choice;
}
