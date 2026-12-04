// Simulations-Tests für einen Ablauf in retell-ai/flow/<name>/ und Ablage der Ergebnisse.
//
//   node retell-ai/werkzeuge/simulieren.mjs pizzeria-testa                    alle Fälle einmal (alte Form)
//   node retell-ai/werkzeuge/simulieren.mjs bestellung --variante A --prio 1 --runs 3 --max 60
//   node retell-ai/werkzeuge/simulieren.mjs bestellung --variante B --only V1,V4 --dry-run
//   node retell-ai/werkzeuge/simulieren.mjs bestellung --variante A --job <id>  vorhandenen Lauf nur abholen
//
// Optionen
//   --variante A|B|N   Teil aus ids.json ({A:{conversation_flow_id}, …}); ohne: alte Form {conversation_flow_id}
//   --prio 1 | 1,2     nur Fälle dieser Priorität (faelle.mjs: FAELLE[].prio)
//   --only V1,V2       nur diese Kennungen      --ohne V1,V2   diese Kennungen weglassen
//   --gruppe G,C,Z     nur Fälle, deren Kennung mit diesen Buchstaben beginnt
//   --runs N           Läufe (Quote statt Einzellauf, L6)
//   --max N            harte Obergrenze für Fälle × Läufe (Vorgabe 30); darüber startet nichts
//   --stopp-unter P    nach einem Lauf abbrechen, wenn weniger als P % bestanden (Abbruchregel laufplan.md)
//   --dry-run          nur zeigen, was liefe, und die Kosten schätzen: liest keinen Schlüssel, kein Netz
//
// Ablage: ergebnisse/<name>/<zeit>-<variante>-<batch>.md (in Git), Quote über mehrere Läufe in
// ergebnisse/<name>/<zeit>-<variante>-quote.md, Verläufe in transkripte/<name>/<variante>/<batch>/ (nicht in Git).
// Neben der KI-Bewertung prüft das Werkzeug selbst, was im Verlauf messbar ist (faelle.mjs: lokal).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const BASE = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flowName = args[0];
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const out = (s) => process.stdout.write(s + '\n');
if (!flowName || flowName.startsWith('--')) {
  out('Aufruf: node retell-ai/werkzeuge/simulieren.mjs <ablauf> [--variante A] [--prio 1] [--only V1,V2] [--ohne V3] [--gruppe G,C] [--runs N] [--max N] [--stopp-unter P] [--dry-run] [--job id]');
  process.exit(1);
}
const dryRun = args.includes('--dry-run');
const variante = opt('--variante')?.toUpperCase();
const runs = Number(opt('--runs') || 1);
const max = Number(opt('--max') || 30);
const stoppUnter = opt('--stopp-unter') !== undefined ? Number(opt('--stopp-unter')) : null;
const flowDir = join(BASE, 'flow', flowName);
const teil = variante || 'alle';

// Kostenannahme je Simulation (laufplan.md §3): Agent gpt-4.1 je KI-Nachricht, Gast gpt-4.1-mini, Bewertung unbekannt.
const KOSTEN_JE_SIM = { min: 0.1, max: 0.35 };

// Nur die Felder der API (create-test-case-definition.md); faelle.mjs trägt mehr (prio, lokal, erwartet …).
const API_FELDER = ['name', 'user_prompt', 'metrics', 'dynamic_variables', 'tool_mocks', 'llm_model'];
const nurApi = (c) => Object.fromEntries(Object.entries(c).filter(([k]) => API_FELDER.includes(k)));

const faelleModul = await import(pathToFileURL(join(flowDir, 'faelle.mjs')).href);
const meta = new Map((faelleModul.FAELLE || []).map((f) => [f.id, f]));
const kennung = (name) => String(name).split(' ')[0];

function auswahl() {
  let cases = faelleModul.definitionen && variante ? faelleModul.definitionen(variante) : faelleModul.CASES;
  if (!cases) throw new Error('faelle.mjs exportiert weder definitionen() noch CASES');
  const prio = opt('--prio')?.split(',').map(Number);
  if (prio) cases = cases.filter((c) => prio.includes(meta.get(kennung(c.name))?.prio));
  const only = opt('--only')?.split(',');
  if (only) cases = cases.filter((c) => only.includes(kennung(c.name)));
  const gruppe = opt('--gruppe')?.toUpperCase().split(',');
  if (gruppe) cases = cases.filter((c) => gruppe.includes(kennung(c.name).replace(/\d.*$/, '')));
  const ohne = opt('--ohne')?.split(',');
  if (ohne) cases = cases.filter((c) => !ohne.includes(kennung(c.name)));
  return cases;
}

// ---------- Prüfungen am Verlauf (kostenlos, deterministisch) ----------
function pruefeLokal(lokal, snap) {
  if (!lokal) return [];
  if (!snap?.transcript) return ['Verlauf fehlt: lokal nicht prüfbar'];
  const fehler = [];
  const tr = snap.transcript;
  const dv = snap.dynamicVariables || {};
  const knoten = tr.filter((t) => t.role === 'node_transition').map((t) => `${t.new_node_name || ''} ${t.new_node_id || ''}`);
  const aufrufe = tr.filter((t) => t.role === 'tool_call_invocation');
  const erstes = tr.find((t) => t.role === 'agent')?.content || '';
  if (lokal.ki_ansage && !erstes.trim().startsWith(lokal.ki_ansage)) fehler.push('erster Satz ist nicht die KI-Ansage');
  for (const [k, soll] of Object.entries(lokal.variablen || {})) {
    if (!(k in dv) && soll !== '') { fehler.push(`Variable ${k} fehlt`); continue; }
    const ist = String(dv[k] ?? '');
    if (!(Array.isArray(soll) ? soll : [soll]).includes(ist)) fehler.push(`Variable ${k} = „${ist}“`);
  }
  for (const [k, verboten] of Object.entries(lokal.variablen_ohne || {}))
    for (const v of verboten) if (String(dv[k] ?? '').toLowerCase().includes(v)) fehler.push(`Variable ${k} enthält „${v}“`);
  // Was der Server übernimmt (Zusammenfassung aus F4), nicht der Rohwert der KI: E29.
  if (lokal.hinweis_ohne) {
    const hinweise = tr.filter((t) => t.role === 'tool_call_result').flatMap((t) => {
      try { const s = JSON.parse(t.content)?.summary; return typeof s === 'string' ? (s.match(/Hinweis:[^.]*/g) || []) : []; } catch { return []; }
    }).join(' ').toLowerCase();
    for (const v of lokal.hinweis_ohne) if (hinweise.includes(v)) fehler.push(`Hinweis im Angebot enthält „${v}“`);
  }
  for (const w of lokal.werkzeuge_ja || []) if (!aufrufe.some((a) => a.name === w)) fehler.push(`${w} nicht aufgerufen`);
  for (const w of lokal.werkzeuge_nicht || []) if (aufrufe.some((a) => a.name === w)) fehler.push(`${w} aufgerufen`);
  for (const n of lokal.knoten_ja || []) if (!knoten.some((k) => k.includes(n))) fehler.push(`Knoten „${n}“ nicht erreicht`);
  for (const n of lokal.knoten_nicht || []) if (knoten.some((k) => k.includes(n))) fehler.push(`Knoten „${n}“ erreicht`);
  for (const a of lokal.argumente || []) {
    const texte = aufrufe.filter((x) => x.name === a.werkzeug).map((x) => JSON.stringify(x).toLowerCase());
    const passt = texte.some((t) => (a.enthaelt || []).every((s) => t.includes(s.toLowerCase())) && (!a.einer_von || a.einer_von.some((s) => t.includes(s.toLowerCase()))));
    if (!passt) fehler.push(`${a.werkzeug}: Argumente passen nicht (${[...(a.enthaelt || []), ...(a.einer_von || [])].join(', ')})`);
  }
  return fehler;
}

function readable(snapshot) {
  const lines = [];
  for (const t of snapshot?.transcript || []) {
    if (t.role === 'agent') lines.push(`KI:   ${t.content}`);
    else if (t.role === 'user') lines.push(`Gast: ${t.content}`);
    else if (t.role === 'node_transition') lines.push(`      [→ ${t.new_node_name}${t.transition_type === 'global' ? ' (global)' : ''}]`);
    else if (t.role === 'tool_call_invocation') lines.push(`      [Werkzeug: ${t.name}${t.arguments ? ' ' + t.arguments : ''}]`);
    else if (t.role === 'tool_call_result') lines.push(`      [Ergebnis: ${t.content}]`);
  }
  const dv = snapshot?.dynamicVariables;
  if (dv) lines.push('', 'Variablen am Ende:', JSON.stringify(dv, null, 2));
  return lines.join('\n');
}

// ---------- Trockenlauf: kein Import von retell.mjs, kein Netz ----------
const cases = opt('--job') ? [] : auswahl();
const gesamt = cases.length * runs;
if (!opt('--job')) {
  out(`${flowName} · Variante ${teil}: ${cases.length} Fälle × ${runs} Läufe = ${gesamt} Simulationen (Obergrenze ${max})`);
  out(`  Fälle: ${cases.map((c) => kennung(c.name)).join(', ') || '—'}`);
  out(`  Kosten geschätzt: ${(gesamt * KOSTEN_JE_SIM.min).toFixed(2)}–${(gesamt * KOSTEN_JE_SIM.max).toFixed(2)} $ (Annahme ${KOSTEN_JE_SIM.min}–${KOSTEN_JE_SIM.max} $ je Simulation, laufplan.md §3)`);
  if (gesamt > max) {
    out(`  ABBRUCH: ${gesamt} > --max ${max}. Obergrenze bewusst anheben oder Auswahl verkleinern.`);
    process.exit(1);
  }
  if (!cases.length) process.exit(1);
}
if (dryRun) {
  for (const c of cases) {
    const fehlend = ['name', 'user_prompt', 'metrics'].filter((k) => !c[k] || (Array.isArray(c[k]) && !c[k].length));
    if (fehlend.length) out(`  ${kennung(c.name)}: fehlt ${fehlend.join(', ')}`);
    JSON.stringify(nurApi(c)); // muss serialisierbar sein
  }
  out('Trockenlauf: kein Schlüssel gelesen, kein Netzaufruf.');
  process.exit(0);
}

// ---------- Ab hier echte Läufe (kosten Geld; nur mit Sirats Freigabe) ----------
const { call, listOf } = await import('./retell.mjs');
const idsAlle = JSON.parse(readFileSync(join(flowDir, 'ids.json'), 'utf8'));
const ids = variante ? idsAlle[variante] : idsAlle;
if (!ids?.conversation_flow_id) {
  out(`ids.json hat keinen Ablauf${variante ? ` für Variante ${variante}` : ''}.`);
  process.exit(1);
}
const engine = { type: 'conversation-flow', conversation_flow_id: ids.conversation_flow_id };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = () => new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');

async function fetchAndStore(jobId) {
  let job = await call('GET', `/get-batch-test/${jobId}`);
  for (let i = 0; i < 80 && job.status !== 'complete'; i++) {
    await wait(15000);
    job = await call('GET', `/get-batch-test/${jobId}`);
  }
  const testRuns = listOf(await call('GET', `/v2/list-test-runs/${jobId}?limit=100`));
  const tDir = join(BASE, 'transkripte', flowName, teil, jobId);
  mkdirSync(tDir, { recursive: true });
  const rows = [];
  for (const r of testRuns.sort((a, b) => String(a.test_case_definition_snapshot?.name).localeCompare(String(b.test_case_definition_snapshot?.name)))) {
    const name = r.test_case_definition_snapshot?.name || r.test_case_definition_id;
    const id = kennung(name);
    const lokal = pruefeLokal(meta.get(id)?.lokal, r.transcript_snapshot);
    writeFileSync(join(tDir, `${id}.json`), JSON.stringify(r, null, 2));
    writeFileSync(join(tDir, `${id}.txt`), `${name}: ${r.status}\nLokal: ${lokal.length ? lokal.join('; ') : 'ok'}\n\n${readable(r.transcript_snapshot)}\n`);
    rows.push({ id, name, status: r.status, lokal, why: String(r.result_explanation || '').replace(/\s*\n\s*/g, ' ') });
  }
  const created = job.creation_timestamp ? new Date(job.creation_timestamp) : new Date();
  const zeit = created.toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
  const lokalOk = rows.filter((x) => !x.lokal.length).length;
  const head =
    `# ${flowName} · Variante ${teil} · Simulation ${jobId}\n\n` +
    `Zeit: ${created.toISOString()} · Ablauf ${ids.conversation_flow_id}\n\n` +
    `**Bewerter: ${job.pass_count} bestanden · ${job.fail_count} durchgefallen · ${job.error_count} Fehler · ${job.total_count} gesamt · lokal: ${lokalOk}/${rows.length} ok**\n\n` +
    `Verläufe: \`retell-ai/transkripte/${flowName}/${teil}/${jobId}/\` (nur lokal)\n\n` +
    `| Fall | Bewerter | Lokal | Begründung des Prüfers |\n|---|---|---|---|\n`;
  const body = rows.map((x) => `| ${x.name} | ${x.status} | ${x.lokal.length ? x.lokal.join('; ').replace(/\|/g, '/') : 'ok'} | ${x.why.replace(/\|/g, '/')} |`).join('\n');
  const rDir = join(BASE, 'ergebnisse', flowName);
  mkdirSync(rDir, { recursive: true });
  const rFile = join(rDir, `${zeit}-${teil}-${jobId}.md`);
  writeFileSync(rFile, head + body + '\n\n## Notizen\n\n');
  out(`${jobId}: ${job.pass_count}/${job.total_count} bestanden · lokal ${lokalOk}/${rows.length} ok`);
  for (const x of rows) if (x.status !== 'pass' || x.lokal.length) out(`  ${x.name}: ${x.status}${x.lokal.length ? ' · lokal: ' + x.lokal.join('; ') : ''} – ${x.why.slice(0, 200)}`);
  out(`  Ergebnis: ${rFile}`);
  return { job, rows };
}

if (opt('--job')) {
  await fetchAndStore(opt('--job'));
} else {
  // Definitionen wiederverwenden (test-ids.json: Name → ID), sonst neu anlegen; so wachsen sie bei Retell nicht mit jedem Lauf.
  const tidsDatei = join(flowDir, 'test-ids.json');
  const tids = existsSync(tidsDatei) ? JSON.parse(readFileSync(tidsDatei, 'utf8')) : {};
  const defIds = [];
  for (const c of cases) {
    const body = { ...nurApi(c), response_engine: engine };
    const schluessel = `${teil}:${kennung(c.name)}`;
    let id = tids[schluessel];
    if (id) {
      try {
        await call('PUT', `/update-test-case-definition/${id}`, body);
      } catch (e) {
        out(`  ${schluessel}: Aktualisieren fehlgeschlagen (${String(e.message).slice(0, 80)}), lege neu an`);
        id = undefined;
      }
    }
    if (!id) {
      id = (await call('POST', '/create-test-case-definition', body)).test_case_definition_id;
      tids[schluessel] = id;
      writeFileSync(tidsDatei, JSON.stringify(tids, null, 2) + '\n');
    }
    defIds.push(id);
  }
  out(`${flowName} · Variante ${teil}: ${defIds.length} Fälle, ${runs} Lauf/Läufe · Beginn ${stamp()}`);
  const quote = new Map();
  let pass = 0;
  let total = 0;
  let gelaufen = 0;
  for (let i = 0; i < runs; i++) {
    const batch = await call('POST', '/create-batch-test', { test_case_definition_ids: defIds, response_engine: engine });
    const { job, rows } = await fetchAndStore(batch.test_case_batch_job_id);
    gelaufen++;
    pass += job.pass_count;
    total += job.total_count;
    for (const x of rows) {
      const q = quote.get(x.id) || { gruen: 0, laeufe: 0 };
      q.laeufe++;
      if (x.status === 'pass' && !x.lokal.length) q.gruen++;
      quote.set(x.id, q);
    }
    const anteil = (100 * job.pass_count) / Math.max(1, job.total_count);
    if (stoppUnter !== null && anteil < stoppUnter && i + 1 < runs) {
      out(`ABBRUCH nach Lauf ${i + 1}: ${Math.round(anteil)} % < ${stoppUnter} %. Erst Ursachen lesen (transkripte/).`);
      break;
    }
  }
  if (gelaufen > 1 || quote.size) {
    const zeilen = [...quote.entries()].sort().map(([id, q]) => {
      const f = meta.get(id);
      const ampel = q.gruen === q.laeufe ? 'grün' : q.gruen === 0 ? 'rot' : 'kippt';
      return `| ${id} | ${f?.prio ?? ''} | ${f?.ziel100 ? 'ja' : ''} | ${q.gruen}/${q.laeufe} | ${ampel} |`;
    });
    const qFile = join(BASE, 'ergebnisse', flowName, `${stamp()}-${teil}-quote.md`);
    writeFileSync(qFile,
      `# ${flowName} · Variante ${teil} · Quote über ${gelaufen} Läufe\n\nGrün zählt nur, wenn Bewerter **und** lokale Prüfung bestanden (L6).\n\n` +
      `| Fall | Prio | ziel100 | grün | Ampel |\n|---|---|---|---|---|\n${zeilen.join('\n')}\n`);
    out(`Quote über ${gelaufen} Läufe (Bewerter): ${pass}/${total} (${Math.round((100 * pass) / Math.max(1, total))} %) · Matrix: ${qFile}`);
  }
}
