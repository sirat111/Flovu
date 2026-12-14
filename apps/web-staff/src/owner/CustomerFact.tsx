// Eine Angabe der Auskunft; was fehlt, steht nicht da.
export function CustomerFact({
  label,
  value,
}: {
  readonly label: string;
  readonly value: string | null;
}) {
  if (value === null || value === '') return null;
  return (
    <>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </>
  );
}
