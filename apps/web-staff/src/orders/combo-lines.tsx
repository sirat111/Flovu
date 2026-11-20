// Kombi in Positionslisten (ADR 0065, Nachtrag 2026-11-19), gemeinsam für das Detail und den Stand für den Ausfall:
// Eine Kombi steht als Block an der Stelle ihrer ersten Position, wie auf dem Bon; ihre Teile folgen darin, auch wenn
// eine Position ohne Kombi zwischen ihnen liegt. Dass jede Position zu höchstens einer Gruppe gehört und jede Position
// einer Gruppe in der Liste steht, prüft das Schema an der Grenze (`refineComboMembership`); hier wird es vorausgesetzt.

export type PositionEntry<P, G> =
  | { readonly kind: 'single'; readonly position: P }
  | { readonly kind: 'combo'; readonly group: G; readonly parts: readonly P[] };

export function withComboGroups<P extends { readonly position_no: number }, G>(
  positions: readonly P[],
  groups: readonly G[],
  positionNosOf: (group: G) => readonly number[],
): PositionEntry<P, G>[] {
  const entries: PositionEntry<P, G>[] = [];
  const placed = new Set<G>();
  for (const position of positions) {
    const group = groups.find((candidate) =>
      positionNosOf(candidate).includes(position.position_no),
    );
    if (group === undefined) {
      entries.push({ kind: 'single', position });
    } else if (!placed.has(group)) {
      placed.add(group);
      const members = positionNosOf(group);
      entries.push({
        kind: 'combo',
        group,
        parts: positions.filter((candidate) => members.includes(candidate.position_no)),
      });
    }
  }
  return entries;
}

// „(inkl.)“ an einem inklusiven Belag. Ein Vorleser läse die Abkürzung buchstabiert; er hört „inklusive“.
export function IncludedMark() {
  return (
    <>
      {' '}
      <span aria-hidden="true">(inkl.)</span>
      <span className="visually-hidden">(inklusive)</span>
    </>
  );
}
