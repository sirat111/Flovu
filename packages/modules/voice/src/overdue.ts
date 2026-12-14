// Wie oft ein Rueckstand gemeldet wird, ohne jeden Lauf zu fluten: zuerst, sobald er `afterMs` erreicht, danach je
// weitere `everyMs`, gezaehlt ab `since`. Ein Lauf meldet nur, wenn er eine Stufe erreicht, die der vorige Lauf
// (`previous`) noch nicht erreicht hatte; ein voriger Lauf vor `since` zaehlt als keiner.
export function reachedNewOverdueStep(
  since: Date,
  previous: Date | null,
  now: Date,
  afterMs: number,
  everyMs: number,
): boolean {
  const stepAt = (time: Date): number => {
    const age = time.getTime() - since.getTime();
    return age < afterMs ? -1 : Math.floor((age - afterMs) / everyMs);
  };
  const before = previous === null || previous.getTime() <= since.getTime() ? -1 : stepAt(previous);
  return stepAt(now) > before;
}
