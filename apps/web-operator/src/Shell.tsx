import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AREAS, type AppArea } from './areas';
import { Brand, ErrorIcon, UsersIcon } from './icons';
import { LateNoteList, useLateNotes } from './late-notes';
import { useLeaveQuestion } from './leave-question';
import { PageHooksContext, type PageHooks } from './page-hooks';
import { HomePath, Link, replacePath, usePathname } from './router';
import { signOut, type SignOutResult } from './session/api';
import { Sidebar } from './Sidebar';
import { useDocumentTitle } from './title';
import { combined, hasUnsavedInput, watchSaves, type InputFate } from './unsaved-input';

const SIGN_OUT_FAILED = {
  title: 'Abmelden nicht möglich.',
  text: 'Bitte erneut versuchen.',
} as const;

const SHELL_TITLE = 'Betreiber-Bereich';
const NOT_FOUND = 'Seite nicht gefunden';

// Ein unerwarteter Fehler beim Abmelden heißt: Die Sitzung gilt nicht als beendet.
const FAILED: () => SignOutResult = () => 'failed';

type Speak = (text: string) => void;
const NO_SAY = (): void => undefined;

// Unterseite eines Bereichs: das Stück der Adresse hinter dem Bereich.
type Detail = NonNullable<AppArea['detail']>;

// Was unter einer Adresse steht: ein Bereich, der Leerzustand der Startseite (solange kein Bereich sichtbar ist) oder
// „Seite nicht gefunden“. Auch die Adresse eines ausgeblendeten Bereichs gilt als nicht gefunden.
type Page =
  | { readonly kind: 'area'; readonly area: AppArea }
  | {
      readonly kind: 'detail';
      readonly area: AppArea;
      readonly detail: Detail;
      readonly rest: string;
    }
  | { readonly kind: 'start' }
  | { readonly kind: 'not-found' };

// Ein Schrägstrich am Ende ändert die Seite nicht: `/kunden/` ist `/kunden`.
function withoutTrailingSlash(path: string): string {
  const trimmed = path.replace(/\/+$/, '');
  return trimmed === '' ? '/' : trimmed;
}

function pageAt(rawPath: string, visible: readonly AppArea[]): Page {
  const path = withoutTrailingSlash(rawPath);
  if (path === '/') {
    const first = visible[0];
    return first === undefined ? { kind: 'start' } : { kind: 'area', area: first };
  }
  const area = visible.find((candidate) => candidate.path === path);
  if (area !== undefined) return { kind: 'area', area };
  for (const parent of visible) {
    if (parent.detail !== undefined && path.startsWith(`${parent.path}/`)) {
      const rest = path.slice(parent.path.length + 1);
      return { kind: 'detail', area: parent, detail: parent.detail, rest };
    }
  }
  return { kind: 'not-found' };
}

function headingOf(page: Page): string {
  if (page.kind === 'area') return page.area.label;
  if (page.kind === 'detail') {
    const { heading } = page.detail;
    return typeof heading === 'string' ? heading : heading(page.rest);
  }
  if (page.kind === 'not-found') return NOT_FOUND;
  return SHELL_TITLE;
}

// Kennung der Seite: Ein Adresswechsel zur selben Seite ist kein Seitenwechsel.
function keyOf(page: Page): string {
  if (page.kind === 'area') return `area:${page.area.id}`;
  if (page.kind === 'detail') return `detail:${page.area.id}/${page.rest}`;
  return page.kind;
}

function titleOf(page: Page): string {
  return page.kind === 'start'
    ? `flovu · ${SHELL_TITLE}`
    : `flovu · Betreiber · ${headingOf(page)}`;
}

// Die Stimme der Hülle. Sie schweigt mit ihr: Nach dem Ende der Sitzung sagt allein die Anmelde-Seite, was ist, auch wenn
// eine Antwort erst dann kommt. Und sie wartet (`waiting`), solange die Rückfrage offen ist: Was außerhalb eines modalen
// Dialogs angesagt wird, hört ein Vorleser womöglich nicht. Danach kommt je Region das Letzte, mehr trägt sie nicht.
function useVoice(politely: Speak, urgently: Speak, waiting: boolean) {
  const mode = useRef<'silent' | 'waiting' | 'speaking'>('silent');
  const held = useRef(new Map<Speak, string>());
  useLayoutEffect(() => {
    mode.current = waiting ? 'waiting' : 'speaking';
    return () => {
      mode.current = 'silent';
    };
  }, [waiting]);
  useEffect(() => {
    if (waiting) return;
    for (const [speak, text] of held.current) speak(text);
    held.current.clear();
  }, [waiting]);
  const through = (speak: Speak, text: string): void => {
    if (mode.current === 'speaking') speak(text);
    else if (mode.current === 'waiting') held.current.set(speak, text);
  };
  const say = useCallback((text: string) => through(politely, text), [politely]);
  const shout = useCallback((text: string) => through(urgently, text), [urgently]);
  return { say, shout };
}

// Schlägt das Abmelden fehl, gilt die Sitzung nicht als beendet; die Hülle bleibt und sagt es.
function useSignOut(onSignedOut: (saves: () => InputFate) => void, shout: (text: string) => void) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const busyRef = useRef(false);
  const end = async (): Promise<void> => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    // Ein Speichern, das gerade läuft oder bis zur Antwort noch beginnt, hat niemand verworfen: Dann sagt die
    // Anmelde-Seite, was daraus wurde.
    const before = watchSaves();
    let result: SignOutResult;
    try {
      result = await signOut().catch(FAILED);
    } finally {
      busyRef.current = false;
    }
    if (result === 'signed-out') {
      const since = watchSaves();
      onSignedOut(() => combined([before(), since()]));
      return;
    }
    setBusy(false);
    setFailed(true);
    shout(`${SIGN_OUT_FAILED.title} ${SIGN_OUT_FAILED.text}`);
  };
  return { busy, failed, end };
}

function SignOutFailure() {
  return (
    <div className="notes">
      <div className="note note--error">
        <ErrorIcon />
        <div>
          <b>{SIGN_OUT_FAILED.title}</b>
          <span>{SIGN_OUT_FAILED.text}</span>
        </div>
      </div>
    </div>
  );
}

// Hülle nach der Anmeldung: Kopf mit Abmelden, darunter die Seitenleiste mit den sichtbaren Bereichen und die Seite
// der aktuellen Adresse. Solange kein Bereich sichtbar ist, bleibt es beim Kopf und dem ehrlichen Leerzustand.
// Ist in der Seite etwas getippt, fragt die Hülle vor jedem Weg hinaus nach.
export function Shell({
  focusHeading,
  onSignedOut,
  onSessionLost,
  say: speakPolitely = NO_SAY,
  shout: speakUrgently,
  areas = AREAS,
}: {
  readonly focusHeading: boolean;
  // `saves`: was aus dem Speichern wurde, das beim Abmelden lief.
  readonly onSignedOut: (saves: () => InputFate) => void;
  // Ein Weg eines Bereichs hat 401 bekommen: Der Server kennt die Sitzung nicht mehr.
  readonly onSessionLost?: PageHooks['sessionLost'];
  // Höfliche Ansage; ohne Angabe sagt die Hülle nichts höflich an.
  readonly say?: (text: string) => void;
  readonly shout: (text: string) => void;
  readonly areas?: readonly AppArea[];
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const toHeading = useCallback((): void => headingRef.current?.focus(), []);
  const { leave, ask, asking, question } = useLeaveQuestion(toHeading);
  const { say, shout } = useVoice(speakPolitely, speakUrgently, asking);
  const { busy, failed, end } = useSignOut(onSignedOut, shout);
  const late = useLateNotes(shout, toHeading);
  const path = usePathname();

  const visible = areas.filter((area) => area.visible);
  const page = pageAt(path, visible);
  const heading = headingOf(page);
  const pageKey = keyOf(page);
  const shownPage = useRef(pageKey);
  useDocumentTitle(titleOf(page));

  // Die Startseite ist der erste sichtbare Bereich; die Adresse nennt ihn, ohne neuen Eintrag im Verlauf.
  const firstPath = visible[0]?.path;
  useLayoutEffect(() => {
    if (path === '/' && firstPath !== undefined) replacePath(firstPath);
  }, [path, firstPath]);

  useEffect(() => {
    if (focusHeading) headingRef.current?.focus();
  }, [focusHeading]);

  // Nach einem Seitenwechsel, auch über Zurück im Browser, springt der Fokus auf die Überschrift der neuen Seite; der
  // Vorleser liest sie damit vor, eine eigene Ansage käme doppelt. Die erste Seite nach dem Laden nimmt den Fokus
  // nicht.
  useEffect(() => {
    if (shownPage.current === pageKey) return;
    shownPage.current = pageKey;
    headingRef.current?.focus();
  }, [pageKey]);

  const hooks = useMemo<PageHooks>(
    () => ({
      leave,
      ask,
      say,
      shout,
      sessionLost: onSessionLost ?? (() => undefined),
      lateFailure: late.add,
      newAttempt: late.newAttempt,
      focusHeading: toHeading,
    }),
    [leave, ask, say, shout, onSessionLost, late.add, late.newAttempt, toHeading],
  );

  // Die Hauptüberschrift ist die der Seite; nur der Leerzustand der Startseite hat keine eigene, dann trägt der
  // Kopf sie wie bisher.
  const headerHeading =
    page.kind === 'start' ? (
      <h1 ref={headingRef} className="top__meta" tabIndex={-1}>
        {SHELL_TITLE}
      </h1>
    ) : (
      <p className="top__meta">{SHELL_TITLE}</p>
    );

  const main = (
    <main className={visible.length > 0 ? 'op-main op-content' : 'op-main'}>
      {failed ? <SignOutFailure /> : null}
      <LateNoteList late={late} />
      {page.kind === 'start' ? (
        <div className="empty">
          <UsersIcon />
          <h2>Hier entsteht die Kundenübersicht.</h2>
          <p>Noch gibt es in diesem Bereich nichts zu tun.</p>
        </div>
      ) : null}
      {page.kind === 'not-found' ? (
        <div className="empty">
          <h1 ref={headingRef} tabIndex={-1}>
            {NOT_FOUND}
          </h1>
          <p>Diese Adresse gibt es im Betreiber-Bereich nicht.</p>
          <p>
            <Link to="/">Zur Startseite</Link>
          </p>
        </div>
      ) : null}
      {page.kind === 'area' || page.kind === 'detail' ? (
        <>
          <h1 ref={headingRef} tabIndex={-1}>
            {heading}
          </h1>
          {page.kind === 'area' ? <page.area.Page /> : <page.detail.Page rest={page.rest} />}
        </>
      ) : null}
    </main>
  );

  return (
    <PageHooksContext.Provider value={hooks}>
      <HomePath path={firstPath ?? null}>
        <header className="top" inert={asking}>
          <Brand />
          {headerHeading}
          <div className="top__right">
            <button
              type="button"
              className="btn"
              aria-disabled={busy ? true : undefined}
              aria-busy={busy ? true : undefined}
              onClick={() => {
                if (!busy) leave(hasUnsavedInput(), () => void end(), 'sign-out');
              }}
            >
              {busy ? 'Wird abgemeldet …' : 'Abmelden'}
            </button>
          </div>
        </header>
        {visible.length > 0 ? (
          <div className="op-body with-sidenav" inert={asking}>
            <Sidebar
              areas={visible}
              current={page.kind === 'area' || page.kind === 'detail' ? page.area : null}
            />
            {main}
          </div>
        ) : (
          main
        )}
        {question}
      </HomePath>
    </PageHooksContext.Provider>
  );
}
