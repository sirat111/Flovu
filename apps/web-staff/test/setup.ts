// Ohne @testing-library/jest-dom (nicht freigegeben, Sirat 2026-10-19): nur der automatische Abbau
// des jsdom-Baums nach jedem Test, damit sich gerenderte Komponenten nicht zwischen Tests ueberlagern.
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(() => {
  cleanup();
});
