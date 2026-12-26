import { delimiter } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scriptSearchPath } from './bash.mjs';

// Unter Windows startet `#!/usr/bin/env bash` die erste Bash im Suchpfad. Aus PowerShell ist das oft die
// WSL-Bash aus System32 — die falschen Programme und die Skripte brauchen aber die Git-Bash.
describe('scriptSearchPath', () => {
  it('puts the folder of Git Bash right after the own folders under Windows', () => {
    const path = scriptSearchPath({
      platform: 'win32',
      bash: String.raw`C:\Programme\Git\usr\bin\bash.exe`,
      first: [String.raw`C:\tmp\bin`],
      base: String.raw`C:\Windows\System32;C:\Programme\Git\cmd`,
    });
    expect(path.split(';')).toEqual([
      String.raw`C:\tmp\bin`,
      String.raw`C:\Programme\Git\usr\bin`,
      String.raw`C:\Windows\System32`,
      String.raw`C:\Programme\Git\cmd`,
    ]);
  });

  it('adds nothing but the own folders elsewhere', () => {
    const path = scriptSearchPath({
      platform: 'linux',
      bash: 'bash',
      first: ['/tmp/bin'],
      base: '/usr/bin:/bin',
    });
    expect(path.split(':')).toEqual(['/tmp/bin', '/usr/bin', '/bin']);
  });

  it('leaves no empty entry when the inherited search path is empty', () => {
    const path = scriptSearchPath({
      platform: 'linux',
      bash: 'bash',
      first: ['/tmp/bin'],
      base: '',
    });
    expect(path).toBe('/tmp/bin');
  });

  it('defaults to this machine and its search path', () => {
    const path = scriptSearchPath({ first: ['first-folder'] });
    expect(path.split(delimiter)[0]).toBe('first-folder');
    expect(path.split(delimiter)).not.toContain('.');
  });
});
