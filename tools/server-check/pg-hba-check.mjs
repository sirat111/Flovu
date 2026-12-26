// Zugang zur Datenbank des Servers (deploy/server/postgres/pg_hba.conf): welche Rolle sich aus welchem Netz anmelden darf.
// Eigene Datei neben server-check.mjs, weil pg_hba.conf eine eigene Sprache mit eigenem Zerleger ist. Rein, ohne Docker;
// Befunde nennen Zeile, Rolle und Netz.

const HOST_TYPES = new Set(['host', 'hostssl', 'hostnossl', 'hostgssenc', 'hostnogssenc']);
const ALLOWED_METHODS = new Set(['scram-sha-256', 'peer', 'reject']);
// Rolle → Netze, aus denen sie sich anmelden darf; jede Kombination braucht ihre Zeile. Der Migrator nur aus
// seinem eigenen Netz, nie aus dem des Programms. Die Betreiber-Skripte im Umbau-Netz lesen zusätzlich als
// Laufzeitrolle (withTenant), deshalb fluvo_app auch aus migrate. Die Betreiber-Rolle nur aus dem Netz des
// Programms, in dem Betreiber-Bereich und Konto-Befehl laufen (ADR 0071 Punkt 1).
const ROLE_NETWORKS = {
  fluvo_app: ['database', 'migrate'],
  fluvo_migrator: ['migrate'],
  fluvo_backup: ['backup'],
  fluvo_operator: ['database'],
};
// Rollen, die nur die Datenbank der Anwendung erreichen dürfen (compose.yml, PGDATABASE). Die Betreiber-Rolle
// braucht weder `postgres` noch eine später angelegte Datenbank.
const ROLE_DATABASES = { fluvo_operator: 'fluvo' };

function hbaEntries(text) {
  return text.split(/\r?\n/).flatMap((raw, index) => {
    const tokens = raw.replace(/#.*$/, '').trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return [];
    const [type, database, user] = tokens;
    const line = index + 1;
    if (type === 'local') return [{ line, type, database, user, method: tokens[3] }];
    if (!HOST_TYPES.has(type)) return [{ line, type, tokens }];
    // Adresse mit Präfix (a.b.c.d/n) oder Schlüsselwort; sonst folgt die Maske als eigenes Feld.
    const address = tokens[3];
    const withMask =
      address !== undefined && /^[\d.]+$|^[0-9a-f:]+$/i.test(address) && !address.includes('/');
    const method = tokens[withMask ? 5 : 4];
    return [
      {
        line,
        type,
        database,
        user,
        address: withMask ? `${address} ${tokens[4]}` : address,
        method,
      },
    ];
  });
}

const isRejectAll = (entry) =>
  entry.method === 'reject' && entry.database === 'all' && entry.user === 'all';

/** Zugang zur Datenbank: Rollen nur aus ihrem Netz per scram-sha-256, postgres nur lokal, am Ende reject. */
export function pgHbaFindings(text, subnets) {
  const findings = [];
  const entries = hbaEntries(text);
  const seen = new Set();
  for (const entry of entries) {
    const where = `pg_hba Zeile ${entry.line}`;
    if (entry.type.startsWith('include')) {
      findings.push(`${where}: eingebundene Datei (${entry.type}) nicht erlaubt`);
      continue;
    }
    if (entry.tokens !== undefined) {
      findings.push(`${where}: unbekannte Zeilenart`);
      continue;
    }
    const user = entry.user ?? '';
    const networks = ROLE_NETWORKS[user];
    const network = networks?.find((net) => entry.address === subnets?.[net]);
    // Eine Zeile mit falschem Verfahren zählt als vorhanden: gemeldet wird das Verfahren, nicht ihr Fehlen.
    if (network !== undefined && entry.method !== 'reject') seen.add(`${user}@${network}`);
    if (!ALLOWED_METHODS.has(entry.method)) {
      findings.push(`${where}: Verfahren ${entry.method ?? '(keins)'} nicht erlaubt`);
      continue;
    }
    if (entry.method === 'reject') continue;
    if (entry.type === 'local') {
      if (user !== 'postgres') findings.push(`${where}: local nur für postgres, nicht ${user}`);
      continue;
    }
    if (user === 'postgres') {
      findings.push(`${where}: postgres nur über den Socket, nicht über das Netz`);
      continue;
    }
    if (networks === undefined) {
      findings.push(`${where}: Rolle ${user} nicht einzeln benannt oder nicht vorgesehen`);
      continue;
    }
    if (network === undefined) {
      findings.push(`${where}: ${user} nur aus dem Netz ${networks.join(' oder ')}`);
    }
    const database = ROLE_DATABASES[user];
    if (database !== undefined && entry.database !== database) {
      findings.push(`${where}: ${user} nur für die Datenbank ${database}, nicht ${entry.database}`);
    }
  }
  for (const [role, networks] of Object.entries(ROLE_NETWORKS)) {
    for (const net of networks) {
      if (!seen.has(`${role}@${net}`))
        findings.push(`pg_hba: Zeile für ${role} aus dem Netz ${net} fehlt`);
    }
  }

  const first = entries.findIndex((entry) => entry.method !== undefined && isRejectAll(entry));
  const tail = first === -1 ? [] : entries.slice(first);
  if (tail.some((entry) => entry.method !== 'reject')) {
    findings.push('pg_hba: erlaubende Zeile nach den Ablehnungen (reject)');
  }
  const rejects = tail.filter(isRejectAll);
  const covers = (type, addresses) =>
    rejects.some(
      (entry) => entry.type === type && (type === 'local' || addresses.includes(entry.address)),
    );
  if (!covers('host', ['0.0.0.0/0', 'all']))
    findings.push('pg_hba: Ablehnung (reject) für IPv4 am Ende fehlt');
  if (!covers('host', ['::/0', 'all']))
    findings.push('pg_hba: Ablehnung (reject) für IPv6 am Ende fehlt');
  if (!covers('local', [])) findings.push('pg_hba: Ablehnung (reject) für local am Ende fehlt');
  return findings;
}
