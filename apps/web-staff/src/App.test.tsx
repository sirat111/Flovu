import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { AuthApi } from './api/auth';
import { App } from './App';

// Rauchtest der Werkzeugkette: die App rendert und hat genau einen Hauptbereich (<main>). Seit der
// Anmeldung braucht die App eine hereingereichte API und beginnt asynchron auf dem
// Einrichtungs-/Anmeldeweg; jeder Zustand hat genau einen <main>.
const unauthenticatedApi: AuthApi = {
  async getSession() {
    return { status: 'unauthenticated' };
  },
  async listPeople() {
    return { status: 'device_unknown' };
  },
  async login() {
    return { status: 'invalid' };
  },
  async logout() {
    return { status: 'unauthenticated' };
  },
};

describe('App', () => {
  it('rendert genau einen Hauptbereich', async () => {
    render(<App api={unauthenticatedApi} />);
    // Ohne Geräte-Code und ohne Sitzung: der Einrichtungsbildschirm.
    await screen.findByRole('heading', { name: /Tablet einrichten/i });
    expect(screen.queryAllByRole('main')).toHaveLength(1);
  });
});
