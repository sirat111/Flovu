import { act, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AppArea } from './areas';
import { navigate } from './router';
import { Shell } from './Shell';

// Unterseiten eines Bereichs in der Hülle: Ein Bereich kann unter seiner Adresse weitere Seiten haben
// (`<path>/<rest>`), mit eigener Überschrift. Probe-Bereiche, damit der Test nicht vom Inhalt echter Bereiche abhängt.

function ProbeIcon() {
  return <svg className="icon" aria-hidden="true" focusable="false" />;
}

function ProbeDetail({ rest }: { readonly rest: string }) {
  return <p>Eintrag {rest}</p>;
}

const WITH_DETAIL: AppArea = {
  id: 'probe-eins',
  path: '/probe-eins',
  label: 'Probe eins',
  icon: ProbeIcon,
  visible: true,
  Page: () => <p>Liste von Probe eins</p>,
  detail: { heading: 'Probe-Eintrag', Page: ProbeDetail },
};
const WITHOUT_DETAIL: AppArea = {
  id: 'probe-zwei',
  path: '/probe-zwei',
  label: 'Probe zwei',
  icon: ProbeIcon,
  visible: true,
  Page: () => <p>Liste von Probe zwei</p>,
};
const HIDDEN: AppArea = { ...WITH_DETAIL, id: 'probe-drei', path: '/probe-drei', visible: false };
const AREAS: readonly AppArea[] = [WITH_DETAIL, WITHOUT_DETAIL, HIDDEN];

function show(path: string): void {
  window.history.replaceState(null, '', path);
  render(
    <Shell
      focusHeading={false}
      onSignedOut={() => undefined}
      shout={() => undefined}
      areas={AREAS}
    />,
  );
}

function currentOf(label: string): string | null {
  const nav = screen.getByRole('navigation', { name: 'Bereiche' });
  return within(nav).getByRole('link', { name: label }).getAttribute('aria-current');
}

beforeEach(() => {
  document.title = '';
});

describe('sub-pages of an area', () => {
  it('shows the sub-page with its own heading and the rest of the path, as after a reload', () => {
    show('/probe-eins/abc');

    expect(screen.getByRole('heading', { level: 1, name: 'Probe-Eintrag' })).toBeTruthy();
    expect(screen.getByText('Eintrag abc')).toBeTruthy();
    expect(screen.queryByText('Liste von Probe eins')).toBeNull();
    expect(currentOf('Probe eins')).toBe('page');
    expect(currentOf('Probe zwei')).toBeNull();
    expect(document.title).toBe('flovu · Betreiber · Probe-Eintrag');
    expect(document.activeElement).toBe(document.body);
  });

  it('hands deeper paths to the sub-page unchanged and ignores a trailing slash', () => {
    show('/probe-eins/abc/def/');

    expect(screen.getByText('Eintrag abc/def')).toBeTruthy();
  });

  it('moves focus to the heading when switching between area, sub-page and another sub-page', async () => {
    show('/probe-eins');

    act(() => navigate('/probe-eins/abc'));
    const heading = screen.getByRole('heading', { level: 1, name: 'Probe-Eintrag' });
    expect(document.activeElement).toBe(heading);

    heading.blur();
    act(() => navigate('/probe-eins/xyz'));
    expect(screen.getByText('Eintrag xyz')).toBeTruthy();
    expect(document.activeElement).toBe(
      screen.getByRole('heading', { level: 1, name: 'Probe-Eintrag' }),
    );

    act(() => window.history.back());
    await waitFor(() => expect(screen.getByText('Eintrag abc')).toBeTruthy());
    act(() => window.history.back());
    await waitFor(() => expect(screen.getByText('Liste von Probe eins')).toBeTruthy());
    expect(document.activeElement).toBe(
      screen.getByRole('heading', { level: 1, name: 'Probe eins' }),
    );
  });

  it('shows the not-found state below an area without sub-pages', () => {
    show('/probe-zwei/abc');
    expect(screen.getByRole('heading', { level: 1, name: 'Seite nicht gefunden' })).toBeTruthy();
    expect(screen.queryByText('Liste von Probe zwei')).toBeNull();
  });

  it('shows the not-found state below a hidden area', () => {
    show('/probe-drei/abc');

    expect(screen.getByRole('heading', { level: 1, name: 'Seite nicht gefunden' })).toBeTruthy();
  });
});
