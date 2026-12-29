// Lint prüft nur, was Typen und Prettier nicht sehen: vergessene Promises, `any`, Typ-Behauptungen.
// Keine Stilregeln — Format macht Prettier. Bewusst kein `recommended`-Gesamtpaket, sondern eine
// gezielte Liste. `as` bleibt erlaubt; die Pflicht zum Begründungs-Kommentar
// (.claude/rules/typescript.md) kann ESLint nicht prüfen, das bleibt Sache des Reviews. Nur
// `{…} as T` ist verboten — dort ist `satisfies` die sichere Form.
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';
import reactPlugin from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import { codeRulesConfig } from './tools/lint-limits/code-rules.mjs';
import { FROZEN_LIMITS } from './tools/lint-limits/frozen-limits.mjs';
import { frozenOverrides, sizeLimitConfig } from './tools/lint-limits/lint-limits.mjs';
import { testClockConfig } from './tools/lint-limits/test-clocks.mjs';

// Die Oberflaechen-Apps apps/web-staff und apps/web-operator bringen ihre eigenen Regeln mit: React-Hooks (richtiger
// Umgang mit Hooks) und jsx-a11y (Barrierefreiheit). Der Rest des Repos bleibt bei der gezielten TypeScript-Liste. Hinweis: eslint-plugin-react und -jsx-a11y nennen
// ESLint 10 noch nicht in ihrem peer-Bereich (nur bis ^9); sie laufen aber gegen das installierte
// ESLint 10.12.0 (eine einzige ESLint-Fassung) — bei Unstimmigkeiten anhalten und berichten.
const APP_FILES = ['apps/web-staff/**/*.{ts,tsx}', 'apps/web-operator/**/*.{ts,tsx}'];

export default defineConfig(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      '**/__fixtures__/**',
      // Von Astro erzeugte Typen der Website (apps/site); `.astro`-Dateien selbst liest ESLint ohne Plugin nicht.
      '**/.astro/**',
      // Arbeitsordner anderer Sitzungen: ganze Kopien des Repos.
      '.claude/worktrees/**',
      'docs/**',
      'packages/db/migrations/meta/**',
    ],
  },
  {
    // `.tsx` zusaetzlich: die Oberflaeche braucht dieselben typbasierten Regeln (vergessene Promises,
    // `any`, Typ-Behauptungen). projectService findet pro Datei die passende tsconfig.
    files: ['**/*.{ts,mts,cts,tsx}'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: { '@typescript-eslint': tseslint.plugin },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/await-thenable': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-assertions': [
        'error',
        { assertionStyle: 'as', objectLiteralTypeAssertions: 'never' },
      ],
      // Erlaubt bleibt allein `@ts-expect-error` mit Grund: Der meldet sich, sobald der Fehler weg ist.
      '@typescript-eslint/ban-ts-comment': [
        'error',
        { 'ts-ignore': true, 'ts-nocheck': true, 'ts-expect-error': 'allow-with-description' },
      ],
      '@typescript-eslint/no-non-null-assertion': 'error',
      // Ein leerer Block bleibt erlaubt, wenn sein Grund als Kommentar darin steht.
      'no-empty': 'error',
    },
  },
  // Werkzeuge und Hooks prueft die Typpruefung nicht ueberall (tsconfig.tools.json nimmt einige Ordner aus): Einen vertippten Namen faende dort sonst niemand vor dem Lauf.
  {
    files: ['tools/**/*.mjs', '.claude/**/*.mjs'],
    languageOptions: {
      globals: Object.fromEntries(
        Object.getOwnPropertyNames(globalThis).map((name) => [name, 'readonly']),
      ),
    },
    rules: {
      'no-undef': 'error',
      'no-const-assign': 'error',
      'no-dupe-keys': 'error',
      'no-unreachable': 'error',
      'no-self-assign': 'error',
      'no-empty': 'error',
      'no-empty-pattern': 'error',
      'no-unsafe-finally': 'error',
      'no-async-promise-executor': 'error',
    },
  },
  // React, Hooks und Barrierefreiheit nur fuer die Oberflaechen-App.
  { ...reactPlugin.configs.flat.recommended, files: APP_FILES },
  // jsx-runtime: kein `import React` noetig (automatic runtime, jsx: 'react-jsx').
  { ...reactPlugin.configs.flat['jsx-runtime'], files: APP_FILES },
  { ...jsxA11y.flatConfigs.recommended, files: APP_FILES },
  // eslint-plugin-react-hooks liefert in `recommended-latest` die Plugins noch als String-Liste
  // (altes Format). Darum das Plugin hier selbst als Objekt registrieren und nur die Regeln uebernehmen.
  {
    files: APP_FILES,
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs['recommended-latest'].rules,
  },
  {
    files: APP_FILES,
    // Feste React-Version statt 'detect': die Auto-Erkennung von eslint-plugin-react@7.37.5 ruft
    // context.getFilename() auf, das ESLint 10 entfernt hat, und wuerde abstuerzen. Mit fester
    // Version wird dieser Pfad uebersprungen.
    settings: { react: { version: '19.3' } },
  },
  // Verschluckte Ablehnungen und Geld mit Kommazahl, nur im Code (tools/lint-limits/code-rules.mjs).
  codeRulesConfig(),
  // Eine Uhr je Test: keine Frist am Kindprozess, keine gemessene Dauer (tools/lint-limits/test-clocks.mjs).
  testClockConfig(),
  // Größenbremse: Verzweigung und Länge je Funktion im Quellcode, Tests ausgenommen. Dateien, die
  // bei Einführung darüber lagen, sind auf ihrem Wert eingefroren (tools/lint-limits). Die
  // eingefrorenen Dateien stehen zuletzt, damit ihr Wert die allgemeine Grenze überschreibt.
  sizeLimitConfig(),
  ...frozenOverrides(FROZEN_LIMITS),
);
