import { AlertIcon } from '../icons';

// Offener Pflicht-Hinweis (ADR 0022 Punkt 9) schon in der Liste: Warnzeichen und Wort, nie nur Farbe. Ob er offen ist,
// sagt der Server (`reprint_notice_open`); der Dialog dazu kommt erst im Detail.
export const REPRINT_NOTICE_MARK = 'Fahrer-Bon prüfen';

// `named`: Der Name des Öffnen-Knopfs der Zeile trägt das Wort schon; Vorleser hören es dann nicht ein zweites Mal.
export function ReprintNoticeMark({
  block = false,
  named,
}: {
  readonly block?: boolean;
  readonly named: boolean;
}) {
  return (
    <span className={block ? 'warn-note who__flag' : 'warn-note'} aria-hidden={named || undefined}>
      <AlertIcon />
      {REPRINT_NOTICE_MARK}
    </span>
  );
}
