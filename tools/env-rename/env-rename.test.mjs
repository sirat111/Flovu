import {
  chmodSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { renameEnvFile, renameEnvText } from './env-rename.mjs';

// Umstellen einer Umgebungsdatei auf die neuen Einstellungsnamen (ADR 0063). Die Datei enthält
// Passwörter: Das Skript nennt nur Namen und Anzahl, nie einen Wert. Alle Dateien hier sind erfunden.

const SECRET = 'value-marker-c4f912';

describe('renameEnvText', () => {
  it('renames the keys from the list and keeps every value byte for byte', () => {
    const result = renameEnvText(
      `FLUVO_APP_USER=fluvo_app\nFLUVO_APP_PASSWORD=${SECRET}\nPGHOST=localhost\n`,
    );
    expect(result).toEqual({
      ok: true,
      text: `FLOVU_APP_USER=fluvo_app\nFLOVU_APP_PASSWORD=${SECRET}\nPGHOST=localhost\n`,
      renamed: ['FLUVO_APP_PASSWORD', 'FLUVO_APP_USER'],
    });
  });

  it('keeps Windows line endings, spaces around the sign and an export prefix', () => {
    const result = renameEnvText('FLUVO_PORT = 3000\r\nexport FLUVO_HOST=127.0.0.1\r\n');
    expect(result.ok && result.text).toBe('FLOVU_PORT = 3000\r\nexport FLOVU_HOST=127.0.0.1\r\n');
  });

  it('renames every line of a file with old Mac line endings, not only the first', () => {
    const result = renameEnvText('FLUVO_PORT=3000\rFLUVO_HOST=127.0.0.1\r');
    expect(result).toEqual({
      ok: true,
      text: 'FLOVU_PORT=3000\rFLOVU_HOST=127.0.0.1\r',
      renamed: ['FLUVO_HOST', 'FLUVO_PORT'],
    });
  });

  it('never touches a value, even one that looks like an old name', () => {
    const result = renameEnvText('FLUVO_CORS_ORIGINS=FLUVO_PORT\n');
    expect(result.ok && result.text).toBe('FLOVU_CORS_ORIGINS=FLUVO_PORT\n');
  });

  it('renames old names in comment lines as well', () => {
    const result = renameEnvText('# FLUVO_TRANSPORT: direct oder proxy\n# FLUVO_PORT=3000\n');
    expect(result.ok && result.text).toBe(
      '# FLOVU_TRANSPORT: direct oder proxy\n# FLOVU_PORT=3000\n',
    );
    expect(result.ok && result.renamed).toEqual([]);
  });

  it('leaves names that are not on the list alone', () => {
    const text = 'FLUVO_BUSINESS_BRAIN=C:/vault\nFLUVO_UNRELATED=x\n';
    expect(renameEnvText(text)).toEqual({ ok: true, text, renamed: [] });
  });

  it('refuses a file that holds the old and the new name of one setting', () => {
    expect(renameEnvText(`FLUVO_PORT=3000\nFLOVU_PORT=3001\nFLUVO_HOST=${SECRET}\n`)).toEqual({
      ok: false,
      conflicts: ['FLUVO_PORT'],
    });
  });

  it('changes nothing on a second run', () => {
    const first = renameEnvText('FLUVO_PORT=3000\n');
    const second = renameEnvText(first.ok ? first.text : '');
    expect(second).toEqual({ ok: true, text: 'FLOVU_PORT=3000\n', renamed: [] });
  });
});

describe('renameEnvFile', () => {
  const dirs = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function fileWith(name, text) {
    const dir = mkdtempSync(join(tmpdir(), 'env-rename-'));
    dirs.push(dir);
    const path = join(dir, name);
    writeFileSync(path, text);
    return { dir, path };
  }

  function run(path) {
    const lines = [];
    const code = renameEnvFile(path, { out: (line) => lines.push(line) });
    return { code, output: lines.join('\n') };
  }

  it('rewrites the file, keeps a backup next to it and prints only names and the count', () => {
    const original = `FLUVO_APP_PASSWORD=${SECRET}\nFLUVO_PORT=3000\n`;
    const { dir, path } = fileWith('.env', original);
    const { code, output } = run(path);
    expect(code).toBe(0);
    expect(readFileSync(path, 'utf8')).toBe(`FLOVU_APP_PASSWORD=${SECRET}\nFLOVU_PORT=3000\n`);
    expect(readFileSync(join(dir, '.env.bak-flovu'), 'utf8')).toBe(original);
    expect(output).toContain('2');
    expect(output).toContain('FLUVO_APP_PASSWORD');
    expect(output).toContain('FLOVU_PORT');
    expect(output).not.toContain(SECRET);
  });

  it('gives the backup the access rights of the original, which holds passwords', () => {
    const { dir, path } = fileWith('.env', 'FLUVO_APP_PASSWORD=x\n');
    chmodSync(path, 0o600);
    expect(run(path).code).toBe(0);
    const rights = (file) => statSync(file).mode & 0o777;
    expect(rights(join(dir, '.env.bak-flovu'))).toBe(rights(path));
  });

  it('writes nothing and makes no backup when there is nothing to rename', () => {
    const { dir, path } = fileWith('.env', 'FLOVU_PORT=3000\n');
    expect(run(path).code).toBe(0);
    expect(readdirSync(dir)).toEqual(['.env']);
  });

  it('makes no backup of the checked-in example, which holds names only', () => {
    const { dir, path } = fileWith('.env.example', 'FLUVO_PORT=\n');
    expect(run(path).code).toBe(0);
    expect(readFileSync(path, 'utf8')).toBe('FLOVU_PORT=\n');
    expect(readdirSync(dir)).toEqual(['.env.example']);
  });

  it('stops on a conflict, names it and leaves the file untouched', () => {
    const original = `FLUVO_PORT=${SECRET}\nFLOVU_PORT=3001\n`;
    const { dir, path } = fileWith('.env', original);
    const { code, output } = run(path);
    expect(code).toBe(1);
    expect(output).toContain('FLUVO_PORT');
    expect(output).not.toContain(SECRET);
    expect(readFileSync(path, 'utf8')).toBe(original);
    expect(readdirSync(dir)).toEqual(['.env']);
  });

  it('refuses a file whose name does not start with .env, so the backup stays ignored by Git', () => {
    const original = 'FLUVO_PORT=3000\n';
    const { path } = fileWith('settings.txt', original);
    expect(run(path).code).toBe(1);
    expect(readFileSync(path, 'utf8')).toBe(original);
  });

  it('refuses to overwrite an earlier backup', () => {
    const { dir, path } = fileWith('.env', 'FLUVO_PORT=3000\n');
    writeFileSync(join(dir, '.env.bak-flovu'), 'earlier');
    expect(run(path).code).toBe(1);
    expect(readFileSync(join(dir, '.env.bak-flovu'), 'utf8')).toBe('earlier');
    expect(readFileSync(path, 'utf8')).toBe('FLUVO_PORT=3000\n');
  });

  it('reports a missing file by name only', () => {
    const { code, output } = run(join(tmpdir(), 'env-rename-missing', '.env'));
    expect(code).toBe(1);
    expect(output).toContain('.env');
  });
});
