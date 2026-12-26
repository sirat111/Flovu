// Inhalte, die nie ins Repo gehören. Zwei Stellen prüfen damit: die Schreib-Sperre (pre-write-guard.mjs) vor dem
// Schreiben und die Kurzprüfung (tools/quick-check) vor dem Hochladen, gleich womit geschrieben wurde.
import { findSecrets, isEnvFile } from '../lib.mjs';

/**
 * Dateien, die unabhängig vom Inhalt nicht ins Repo gehören; sonst `null`.
 * @param {string} file
 */
export function forbiddenFile(file) {
  if (isEnvFile(file)) return '.env-Dateien gehören nicht ins Repo.';
  if (/\.(wav|mp3|ogg|m4a|flac|webm)$/i.test(file))
    return 'Audiodateien gehören nicht ins Repo (kein Audio speichern).';
  if (/\.(p12|pfx|jks|keystore|kdbx)$/i.test(file))
    return 'Schlüsselspeicher gehören nicht ins Repo.';
  return null;
}

/**
 * Verstöße in `text`, dem neuen Teil von `file` (Pfad im Repo, mit `/`). `wholeFile` heißt: `text` ist die ganze
 * Datei. Geheimnisse zählen überall, auch in `.claude/`, denn auch das geht nach GitHub; die übrigen Regeln gelten
 * für Code, nicht für Doku und das Betriebssystem der Agenten, die sie beschreiben.
 * @param {string} file
 * @param {string} text
 * @param {{ wholeFile?: boolean }} [options]
 */
export function forbiddenContent(file, text, { wholeFile = false } = {}) {
  const findings = findSecrets(text).map(
    (name) =>
      `${name} im Inhalt erkannt. Geheimnisse gehören in Umgebungsvariablen, nie ins Repo (rules/security.md).`,
  );
  if (/\.(md|mdx|txt)$/i.test(file) || file.startsWith('.claude/')) return findings;

  // 1) Event-Log ist unveränderlich (GoBD-Audit-Trail).
  //    Zeilen-Mutationen (UPDATE/DELETE/TRUNCATE/DROP TABLE) sind immer verboten. ALTER TABLE ist
  //    Struktur, keine Zeilenmutation: erlaubt sind ADD COLUMN, ADD/VALIDATE CONSTRAINT (z. B. der
  //    FK auf orders, AP-022/Q42) und ENABLE/FORCE ROW LEVEL SECURITY; jedes andere ALTER (DROP
  //    COLUMN, ALTER COLUMN, RENAME, DROP CONSTRAINT, SET UNLOGGED …) bleibt blockiert (Sirat 2026-10-08).
  const rowMutation =
    /\b(update|delete\s+from|truncate(\s+table)?|drop\s+table(\s+if\s+exists)?)\s+("?public"?\.)?"?order_events"?\b/i.test(
      text,
    ) || /\.(update|delete)\(\s*(schema\.)?orderEvents\s*\)/.test(text);
  if (rowMutation) {
    findings.push(
      'order_events darf nur per INSERT beschrieben werden — kein UPDATE/DELETE/TRUNCATE/DROP. Korrekturen sind neue Events (CLAUDE.md Regel 7).',
    );
  }
  const alterRe =
    /\balter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(?:"?public"?\.)?"?order_events"?\s*([^;]*)/gi;
  const allowedAlter =
    /^\s*(?:add\s+column|add\s+constraint|validate\s+constraint|(?:enable|force)\s+row\s+level\s+security)\b/i;
  const forbiddenAlter = [...text.matchAll(alterRe)].some(
    ([, rest]) => !allowedAlter.test(rest ?? ''),
  );
  if (forbiddenAlter) {
    findings.push(
      'ALTER TABLE order_events: erlaubt sind nur ADD COLUMN, ADD/VALIDATE CONSTRAINT und ENABLE/FORCE ROW LEVEL SECURITY. Spalten löschen/ändern oder Constraints entfernen würde den Audit-Trail antasten (CLAUDE.md Regel 7).',
    );
  }

  // 2) Modulgrenze: modules/<a> importiert nie modules/<b>
  const m = file.match(/^packages\/modules\/([^/]+)\//);
  if (m) {
    const own = m[1];
    const importRe = /(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"]([^'"]+)['"]/g;
    for (const [, spec] of text.matchAll(importRe)) {
      const pkg = spec.match(/^@fluvo\/module-([\w-]+)/);
      if (pkg && pkg[1] !== own)
        findings.push(
          `Modul "${own}" importiert Modul "${pkg[1]}" (${spec}). Module hängen nur von core, schemas, db ab — Logik in den Kern oder über ein Kern-Event lösen.`,
        );
      const rel = spec.match(/^(?:\.\.\/)+(?:modules\/)?([\w-]+)\//);
      if (
        rel &&
        spec.startsWith('../../') &&
        rel[1] !== own &&
        !['core', 'schemas', 'db'].includes(rel[1])
      ) {
        findings.push(
          `Modul "${own}" greift per relativem Pfad auf "${rel[1]}" zu (${spec}). Pakete nur über ihren Namen importieren, und nie ein anderes Modul.`,
        );
      }
    }
    if (file.endsWith('/package.json')) {
      for (const [, dep] of text.matchAll(/"@fluvo\/module-([\w-]+)"\s*:/g)) {
        if (dep !== own)
          findings.push(
            `package.json von Modul "${own}" trägt Modul "${dep}" als Abhängigkeit ein. Verboten (CLAUDE.md Regel 2).`,
          );
      }
    }
  }

  // 3) Neue Tabelle braucht tenant_id + RLS in derselben Migration (nur an der ganzen Datei prüfbar)
  if (wholeFile && /\.sql$/i.test(file)) {
    const exempt = new Set(['tenants']);
    for (const [, rawName, body] of text.matchAll(
      /create\s+table\s+(?:if\s+not\s+exists\s+)?([\w."]+)\s*\(([\s\S]*?)\)\s*;/gi,
    )) {
      const name = /** @type {string} */ (rawName.replace(/"/g, '').split('.').pop());
      if (exempt.has(name) || name.startsWith('pgboss')) continue;
      if (!/\btenant_id\b/i.test(body))
        findings.push(
          `Tabelle "${name}" hat keine Spalte tenant_id. Ausnahme nur mit ADR, dann den Namen in \`exempt\` (.claude/hooks/lib/forbidden-content.mjs) eintragen.`,
        );
      const rls = new RegExp(
        `alter\\s+table\\s+[\\w."]*"?${name}"?\\s+enable\\s+row\\s+level\\s+security`,
        'i',
      );
      const policy = new RegExp(`create\\s+policy\\s+[\\w"]+\\s+on\\s+[\\w."]*"?${name}"?\\b`, 'i');
      if (!rls.test(text))
        findings.push(
          `Tabelle "${name}": ENABLE (und FORCE) ROW LEVEL SECURITY fehlt in dieser Migration.`,
        );
      if (!policy.test(text))
        findings.push(
          `Tabelle "${name}": CREATE POLICY für die Mandantentrennung fehlt in dieser Migration.`,
        );
    }
  }

  // 4) RLS nie abschalten, Tenant nie ohne LOCAL setzen
  if (/disable\s+row\s+level\s+security|\bbypassrls\b/i.test(text)) {
    findings.push(
      'RLS wird abgeschaltet bzw. BYPASSRLS vergeben. Die Anwendung arbeitet immer mit aktiver RLS.',
    );
  }
  if (
    /\bset\s+(?!local\b)(session\s+)?app\.tenant_id\b/i.test(text) ||
    /set_config\(\s*'app\.tenant_id'\s*,[^)]*,\s*false\s*\)/i.test(text)
  ) {
    findings.push(
      'app.tenant_id wird ohne LOCAL gesetzt. Im Verbindungs-Pool leckt das zum nächsten Request — nur SET LOCAL bzw. set_config(…, true) in einer Transaktion (Skill fluvo-multi-tenant).',
    );
  }
  return findings;
}
