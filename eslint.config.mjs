// Lint prüft nur, was Typen und Prettier nicht sehen: vergessene Promises, `any`, Typ-Behauptungen.
// Keine Stilregeln — Format macht Prettier. Bewusst kein `recommended`-Gesamtpaket, sondern eine
// gezielte Liste. `as` bleibt erlaubt; die Pflicht zum Begründungs-Kommentar
// (.claude/rules/typescript.md) kann ESLint nicht prüfen, das bleibt Sache des Reviews. Nur
// `{…} as T` ist verboten — dort ist `satisfies` die sichere Form.
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      '**/__fixtures__/**',
      'tools/*',
      // Das OSM-Werkzeug ist echter TypeScript-Code (AP-034) und laeuft durch dieselben Regeln.
      '!tools/osm-streets/',
      '.claude/**',
      'docs/**',
      'packages/db/migrations/meta/**',
    ],
  },
  {
    files: ['**/*.{ts,mts,cts}'],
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
    },
  },
);
