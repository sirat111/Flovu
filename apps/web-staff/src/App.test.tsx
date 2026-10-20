import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from './App';

// Werkzeugkette fuer .tsx (Schritt 2): die App rendert und hat genau einen Hauptbereich (<main>).
// Mehr pruefen die Shell-Tests in App.shell.test.tsx (Schritt 3).
describe('App', () => {
  it('rendert genau einen Hauptbereich', () => {
    render(<App />);
    expect(screen.queryAllByRole('main')).toHaveLength(1);
  });
});
