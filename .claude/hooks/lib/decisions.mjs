// Findet, wo ein Zweig in Sirats Namen entscheidet: Eine offene Frage verschwindet oder gilt als beantwortet, oder eine
// neue Zeile behauptet seine Entscheidung. Ob das stimmt, weiß nur er; deshalb wird zitiert, nicht bewertet.
// Freigaben („angesagt“, „Freigabe“, „Vorführung“) stehen in jedem Arbeitspaket und zählen dort nicht, in ADRs und Fragen schon.

/**
 * @import { Change, Question } from './branch.mjs'
 * @typedef {{ line: string, heading: string, sentence: string }} Entry
 */
const QUESTIONS = /^docs\/open-questions[^/]*\.md$/;
const ADRS = /^docs\/decisions\//;
const PACKAGES = /^docs\/arbeitspakete\//;
const DECISION_DOCS = /^docs\/(?:decisions|arbeitspakete)\/|^docs\/open-questions[^/]*\.md$/;
/** Hier liegt nur Beantwortetes. */
const ANSWERED_PLACE = /^docs\/(?:open-questions-erledigt\.md$|archiv\/)/;

const NOT = String.raw`(?<!\b(?:nicht|nichts|nie|noch) )`;
const WHOLLY = String.raw`${NOT}(?<!\b(?:teilweise|teils) )`;
const ANSWERED = String.raw`✅|${WHOLLY}\b(?:beantwortet|erledigt|entschieden|geklärt|gelöst|entfällt|entfallen|hinfällig)\b(?! hat)`;
const ANSWERED_MARK = new RegExp(ANSWERED, 'i');

const MONTH = String.raw`(?:Jan|Feb|März|Apr|Mai|Jun|Jul|Aug|Sep|Okt|Nov|Dez)`;
const DATE = String.raw`(?:\d{4}-\d{2}-\d{2}|\d{1,2}\.(?:\d{1,2}\.| ${MONTH}))`;
/** Name und Datum nah beieinander: „(Sirat, 2026-12-24)“, „Sirats Antwort vom 24.12.2026“, „(2026-12-24, Sirat)“. */
const NAMED = new RegExp(
  String.raw`\bSirat(?!s Rechner)s?\b.{0,30}?${DATE}|${DATE}.{0,10}?\bSirat(?:s (?:Antwort|Entscheidung|Ja|Wahl)\w*)?\b`,
);
const VERB = String.raw`${NOT}\b(?:entschieden|gewählt|beschlossen|festgelegt|zugestimmt|angenommen|akzeptierte?|beantwortet)\b(?! werden)`;
/** Ein Entscheidungswort bei einem Datum oder bei seinem Namen. */
const DECIDED = new RegExp(
  [
    String.raw`${VERB}.{0,15}?${DATE}|${DATE}[^;]{0,40}?${VERB}`,
    String.raw`${VERB}.*\bSirat\b|\b(?:Sirat hat|hat Sirat)\b(?:(?! hat ).)*${VERB}|\b(?:von|durch) Sirat\b.{0,60}?${VERB}`,
    String.raw`\bEntscheidung(?:en)? (?:von )?Sirats?\b(?: \([^)]*\))?:(?! (?:noch )?offen\b)`,
  ].join('|'),
  'i',
);
const ACCEPTED = new RegExp(
  String.raw`\bStatus\b[^:]{0,40}:.*${NOT}\b(?:angenommen|akzeptiert|entschieden|beschlossen)\b`,
  'i',
);
/** Im Text unter einer Frage, deren Überschrift bleibt: „Antwort (…): …“, „Stand: geklärt“. */
const ANSWER = new RegExp(
  String.raw`^(?:✅|(?:Antwort|Entscheidung)\b[^:]{0,60}:(?! (?:noch )?(?:offen|fehlt|steht (?:noch )?aus)\b)|(?:Stand|Status|Ergebnis)\b[^:]{0,40}:.*(?:${ANSWERED}))|${WHOLLY}\b(?:beantwortet|entschieden)\b`,
  'i',
);
/** Zeilen der Vorlage, in denen sein Name nur etwas freigibt. */
const APPROVAL_LINE = /^(?:6 · |Herkunft:|Entsteht Code\?|Ansage für ).*/;
/** „von Sirat freigegeben“, „Ansage Sirat“, „Vorführung bestätigt“: Name und Freigabe gehören erkennbar zusammen. */
const APPROVAL =
  /\bSirats?\b[^;:()]{0,40}\b(?:angesagt|Ansagen?|freigegeben|abgenommen)\b|\b(?:angesagt|Ansage|Freigabe|freigegeben|abgenommen|Auftrag)\b[^;:()]{0,30}\bSirat\b|(?:\bSirat hat die )?\bVorführung(?:en)?\b(?:: von Sirat)?[^:]{0,90}?\bbestätigt\b(?: \(Sirat[^)]*\))?/gi;
/** Steht das daneben, wurde nicht nur freigegeben. */
const DECISION = /(?<!\bohne (?:neue )?)\b(?:Antwort|Entscheidung|Empfehlung)/i;
const OPEN_ITEM = /^\s*[-*] \[ \]/;

const MAX_QUOTE = 240;

/**
 * Nur der Text: ohne Fettung, Aufzählungszeichen und Linkziele, damit Umformatieren nicht als neu gilt.
 * @param {string} line
 */
const plain = (line) =>
  line
    .replace(/\]\([^)]*\)/g, ']')
    .replace(/[*_`[\]]/g, '')
    .replace(/^\s*(?:(?:[-+>#]|\d+\.(?=\s))\s*)+(?:x )?/i, '')
    .replace(/\s+/g, ' ')
    .trim();
/** Eine Zeile ist in der Doku oft ein ganzer Absatz; gemeldet wird nur der Satz. Ein Datum beendet keinen. */
const SENTENCE_END = new RegExp(String.raw`(?<=[.!])(?<!\d\.\d{1,2}\.)\s+(?!${MONTH})|\s\|\s`);
/** @param {string} line */
const sentences = (line) => plain(line).split(SENTENCE_END);
/** @param {string} text */
const quote = (text) => `„${text.length > MAX_QUOTE ? `${text.slice(0, MAX_QUOTE)}…` : text}“`;

/** In ADRs steht sein Name oft ohne Datum hinter dem Satz. */
const SIGNED = /\(Sirat(?:\)|: „)/;
/**
 * Sein Name mit Datum; in Arbeitspaketen nicht, wo er nur etwas freigibt.
 * @param {Entry} entry
 * @param {string} path
 */
function isDated({ sentence }, path) {
  const mayApprove = PACKAGES.test(path) && !DECISION.test(sentence);
  return sentence
    .split('; ')
    .some((part) =>
      NAMED.test(mayApprove ? part.replace(APPROVAL_LINE, '').replace(APPROVAL, '') : part),
    );
}
/**
 * @param {string} sentence
 * @param {string} path
 */
const isDone = (sentence, path) =>
  ACCEPTED.test(sentence) ||
  DECIDED.test(sentence) ||
  (ADRS.test(path) && SIGNED.test(sentence)) ||
  (QUESTIONS.test(path) && ANSWER.test(sentence));
/**
 * Ein offenes Kästchen ohne Name und Datum ist nur ein Vorhaben.
 * @param {Entry} entry
 * @param {string} path
 */
const isClaim = (entry, path) =>
  isDated(entry, path) || (!OPEN_ITEM.test(entry.line) && isDone(entry.sentence, path));

const FORMULA = new RegExp(
  String.raw`\([^)]*\)|${DATE}|\b(?:Status|Entscheidung|Antwort\w*|Entschieden|angenommen|beantwortet|Sirats?|hat|am|vom|von|durch|des|Nachtrags?)\b`,
  'gi',
);
/**
 * „Status: angenommen (Sirat, …)“ steht in vielen ADRs; was entschieden ist, sagt nur die Überschrift darüber.
 * @param {string} sentence
 */
const isFormula = (sentence) =>
  (sentence.replace(FORMULA, ' ').match(/\p{L}{2,}/gu) ?? []).length < 3;

/**
 * Jeder Satz mit der Überschrift, die in derselben Stelle über ihm steht.
 * @param {string[]} lines
 */
function* sentencesUnder(lines) {
  let heading = '';
  for (const line of lines) {
    yield* sentences(line).map((sentence) => ({ line, heading, sentence }));
    if (/^#+ /.test(line)) heading = plain(line);
  }
}

/**
 * @param {Change[]} changes
 * @param {Set<string>} reported
 */
function newDecisions(changes, reported) {
  // Was schon anderswo als Entscheidung dastand, ist verschoben, nicht neu. Eine Formel aber nur mit ihrer Überschrift oder
  // an Ort und Stelle: Sonst deckt der ADR, der abgelöst wird, den neuen.
  /**
   * @param {number} index
   * @param {Entry} entry
   */
  const key = (index, { heading, sentence }) =>
    isFormula(sentence) ? `${heading || index}\n${sentence}` : sentence;
  const known = new Set();
  for (const [index, { path, removed }] of changes.entries()) {
    if (!DECISION_DOCS.test(path)) continue;
    for (const entry of sentencesUnder(removed))
      if (isClaim(entry, path)) known.add(key(index, entry));
  }
  const found = [];
  for (const [index, { path, added }] of changes.entries()) {
    if (!DECISION_DOCS.test(path)) continue;
    if (added.some((line) => line.includes('\0'))) {
      found.push({ path, text: 'Datei nicht als Text lesbar, Inhalt unbekannt' });
      continue;
    }
    for (const entry of sentencesUnder(added)) {
      if (!isClaim(entry, path) || known.has(key(index, entry)) || reported.has(plain(entry.line)))
        continue;
      found.push({
        path,
        text: `${entry.heading && `${quote(entry.heading)}: `}${quote(entry.sentence)}`,
      });
    }
  }
  return found;
}

/** @param {Question} question */
const numberOf = ({ text }) => /** @type {RegExpExecArray} */ (/^Q\d+/.exec(text))[0];
/** @param {Question} question */
const titleOf = ({ text }) =>
  text
    .replace(/^Q\d+\s*[·:–—-]?\s*/, '')
    .replace(/[\s(—-]*\**(?:✅|(?:teilweise )?beantwortet\b).*$/, '')
    .trim();
/** @param {Question} question */
const isOpen = ({ path, text }) => !ANSWERED_PLACE.test(path) && !ANSWERED_MARK.test(text);

/** @param {string} title */
const words = (title) => new Set(title.toLowerCase().match(/\p{L}{5,}/gu));
/**
 * Umformuliert ist eine Frage nur, wenn ein Wort bleibt; sonst steht unter ihrer Nummer eine andere.
 * @param {Question} before
 * @param {Question} after
 */
const isReworded = (before, after) =>
  numberOf(before) === numberOf(after) &&
  !words(titleOf(before)).isDisjointFrom(words(titleOf(after)));

/**
 * Fragen, die vorher offen waren und es nicht mehr sind. Neue Nummer, neue Überschrift oder neuer Ort zählen nicht.
 * @param {Question[]} before
 * @param {Question[]} after
 */
function closedQuestions(before, after) {
  const openBefore = before.filter(isOpen);
  const known = new Set(openBefore.map(titleOf));
  const openAfter = after.filter(isOpen);
  const titles = new Set(openAfter.map(titleOf));
  const added = openAfter.filter((question) => !known.has(titleOf(question)));
  return openBefore.filter(
    (question) =>
      !titles.has(titleOf(question)) && !added.some((other) => isReworded(question, other)),
  );
}

/**
 * Alle Stellen als `{ path, text }`. `questionsBefore` und `questionsAfter` sind die Überschriften der Fragen auf `main`
 * und im Zweig, `changes` die geänderten Dateien (branch.mjs).
 * @param {{ questionsBefore: Question[], questionsAfter: Question[], changes: Change[] }} input
 */
export function decisionClaims({ questionsBefore, questionsAfter, changes }) {
  const reported = new Set();
  const before = new Set(questionsBefore.map(({ text }) => text));
  const newlyAnswered = questionsAfter.filter(
    (question) => !isOpen(question) && !before.has(question.text),
  );
  const closed = closedQuestions(questionsBefore, questionsAfter).map((question) => {
    const answered = newlyAnswered.find((other) => numberOf(other) === numberOf(question));
    if (answered === undefined)
      return { path: question.path, text: `Offene Frage gestrichen: ${quote(question.text)}` };
    reported.add(plain(answered.text));
    return {
      path: answered.path,
      text: `Frage ${numberOf(question)} gilt jetzt als beantwortet: ${quote(answered.text)}`,
    };
  });
  return [...closed, ...newDecisions(changes, reported)];
}
