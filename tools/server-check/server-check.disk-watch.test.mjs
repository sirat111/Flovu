// Plattenwarnung auf dem Host: Unit-Dateien für systemd und ihre Einrichtung durch setup-host.sh, statisch
// geprüft. Das Verhalten des Skripts selbst prüft tools/deploy-check/disk-watch.test.mjs.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { diskWatchSetupFindings, diskWatchUnitFindings } from './disk-watch-check.mjs';
import { expectOnly } from './findings.test-support.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const HOST = join(ROOT, 'deploy', 'server', 'host');
const read = (name) => readFileSync(join(HOST, name), 'utf8');

const SERVICE = [
  '[Unit]',
  'Description=Plattenwarnung (erfunden)',
  '',
  '[Service]',
  'Type=oneshot',
  'User=flovu',
  'Group=flovu',
  'ExecStart=/usr/local/bin/flovu-disk-watch',
  'NoNewPrivileges=yes',
  'ProtectSystem=strict',
  '',
].join('\n');

const TIMER = [
  '[Unit]',
  'Description=Plattenwarnung stündlich (erfunden)',
  '',
  '[Timer]',
  'OnCalendar=hourly',
  'Persistent=true',
  '',
  '[Install]',
  'WantedBy=timers.target',
  '',
].join('\n');

const units = (service = SERVICE, timer = TIMER) => ({ service, timer });

describe('diskWatchUnitFindings', () => {
  it('gute Units ergeben keinen Befund', () => {
    expect(diskWatchUnitFindings(units())).toEqual([]);
  });

  it.each([
    ['root', 'User=root'],
    ['fehlendem Nutzer', ''],
  ])('meldet einen Dienst mit %s', (_label, line) => {
    expectOnly(diskWatchUnitFindings(units(SERVICE.replace('User=flovu', line))), 'User');
  });

  it('meldet einen Nutzer außerhalb von [Service]', () => {
    const moved = SERVICE.replace('User=flovu\n', '').replace('[Service]', 'User=flovu\n[Service]');
    expectOnly(diskWatchUnitFindings(units(moved)), 'User');
  });

  it.each([
    ['NoNewPrivileges', 'NoNewPrivileges=yes', 'NoNewPrivileges=no'],
    ['NoNewPrivileges', 'NoNewPrivileges=yes', ''],
    ['ProtectSystem', 'ProtectSystem=strict', 'ProtectSystem=no'],
    ['ProtectSystem', 'ProtectSystem=strict', ''],
  ])('meldet die fehlende Härtung %s (%s → %s)', (key, from, to) => {
    expectOnly(diskWatchUnitFindings(units(SERVICE.replace(from, to))), key);
  });

  it('meldet einen Dienst, der nicht das installierte Skript startet', () => {
    const other = SERVICE.replace('/usr/local/bin/flovu-disk-watch', '/tmp/disk-watch.sh');
    expectOnly(diskWatchUnitFindings(units(other)), 'ExecStart');
  });

  it.each([
    ['Environment', 'Environment=FLOVU_DISK_WATCH_URL=https://hc-ping.flovu.test/erfunden-3a1f'],
    ['ExecStart', 'ExecStartPre=/usr/bin/curl https://hc-ping.flovu.test/erfunden-3a1f'],
  ])('meldet eine Adresse in der Unit (%s), ohne sie zu nennen', (_label, line) => {
    const findings = diskWatchUnitFindings(units(`${SERVICE}${line}\n`));
    expectOnly(findings, 'Adresse');
    expect(findings.join('\n')).not.toContain('erfunden-3a1f');
  });

  it('meldet eine Adresse im Timer', () => {
    expectOnly(
      diskWatchUnitFindings(units(SERVICE, `${TIMER}# https://hc-ping.flovu.test/x\n`)),
      'timer',
      'Adresse',
    );
  });

  it('meldet Zeilenenden mit \\r', () => {
    expectOnly(diskWatchUnitFindings(units(SERVICE.replaceAll('\n', '\r\n'))), 'service', '\\\\r');
    expectOnly(
      diskWatchUnitFindings(units(SERVICE, TIMER.replaceAll('\n', '\r\n'))),
      'timer',
      '\\\\r',
    );
  });

  it.each([
    ['OnCalendar', 'OnCalendar=hourly', 'OnCalendar=daily'],
    ['OnCalendar', 'OnCalendar=hourly', ''],
    ['Persistent', 'Persistent=true', 'Persistent=false'],
    ['WantedBy', 'WantedBy=timers.target', 'WantedBy=multi-user.target'],
  ])('meldet einen Timer mit %s (%s → %s)', (key, from, to) => {
    expectOnly(diskWatchUnitFindings(units(SERVICE, TIMER.replace(from, to))), key);
  });

  it('nimmt einen Takt von höchstens einer Stunde auch als OnCalendar-Ausdruck an', () => {
    expect(
      diskWatchUnitFindings(
        units(SERVICE, TIMER.replace('OnCalendar=hourly', 'OnCalendar=*-*-* *:00:00')),
      ),
    ).toEqual([]);
  });
});

describe('diskWatchSetupFindings', () => {
  const STEP = [
    '#!/bin/bash',
    'set -euo pipefail',
    'echo "--- 7 Plattenwarnung"',
    'id flovu >/dev/null',
    "tr -d '\\r' < disk-watch.sh > /usr/local/bin/flovu-disk-watch",
    'chown root:root /usr/local/bin/flovu-disk-watch',
    'chmod 755 /usr/local/bin/flovu-disk-watch',
    "tr -d '\\r' < flovu-disk-watch.service > /etc/systemd/system/flovu-disk-watch.service",
    "tr -d '\\r' < flovu-disk-watch.timer > /etc/systemd/system/flovu-disk-watch.timer",
    'chmod 644 /etc/systemd/system/flovu-disk-watch.service /etc/systemd/system/flovu-disk-watch.timer',
    'systemctl daemon-reload',
    'systemctl enable --now flovu-disk-watch.timer',
    'echo "HOST-FERTIG"',
    '',
  ].join('\n');

  it('guter Schritt ergibt keinen Befund', () => {
    expect(diskWatchSetupFindings(STEP)).toEqual([]);
  });

  it.each([
    ['Skript', "tr -d '\\r' < disk-watch.sh > /usr/local/bin/flovu-disk-watch\n"],
    [
      'service',
      "tr -d '\\r' < flovu-disk-watch.service > /etc/systemd/system/flovu-disk-watch.service\n",
    ],
    [
      'timer',
      "tr -d '\\r' < flovu-disk-watch.timer > /etc/systemd/system/flovu-disk-watch.timer\n",
    ],
    ['daemon-reload', 'systemctl daemon-reload\n'],
    ['enable', 'systemctl enable --now flovu-disk-watch.timer\n'],
    ['755', 'chmod 755 /usr/local/bin/flovu-disk-watch\n'],
    ['root', 'chown root:root /usr/local/bin/flovu-disk-watch\n'],
  ])('meldet den fehlenden Teil %s', (term, line) => {
    expectOnly(diskWatchSetupFindings(STEP.replace(line, '')), term);
  });

  it('meldet eine Kopie ohne Entfernen von \\r', () => {
    const copied = STEP.replace(
      "tr -d '\\r' < flovu-disk-watch.timer > /etc/systemd/system/flovu-disk-watch.timer",
      'cp flovu-disk-watch.timer /etc/systemd/system/flovu-disk-watch.timer',
    );
    expectOnly(diskWatchSetupFindings(copied), 'timer');
  });

  it('meldet den Timer, wenn er nach HOST-FERTIG erst eingeschaltet wird', () => {
    const late = STEP.replace('systemctl enable --now flovu-disk-watch.timer\n', '').replace(
      'echo "HOST-FERTIG"\n',
      'echo "HOST-FERTIG"\nsystemctl enable --now flovu-disk-watch.timer\n',
    );
    expectOnly(diskWatchSetupFindings(late), 'enable');
  });
});

describe('Plattenwarnung im Repo', () => {
  it('Units und Einrichtung in deploy/server/host', () => {
    expect(
      diskWatchUnitFindings({
        service: read('flovu-disk-watch.service'),
        timer: read('flovu-disk-watch.timer'),
      }),
    ).toEqual([]);
    expect(diskWatchSetupFindings(read('setup-host.sh'))).toEqual([]);
  });

  it('Skript, Units und Einrichtung ohne \\r', () => {
    for (const name of [
      'disk-watch.sh',
      'flovu-disk-watch.service',
      'flovu-disk-watch.timer',
      'setup-host.sh',
    ]) {
      expect(read(name), name).not.toContain('\r');
    }
  });

  it('Beispiel-Einstellungsdatei nennt alle drei Namen ohne Werte', () => {
    const text = readFileSync(
      join(ROOT, 'deploy', 'server', 'secrets.example', 'disk-watch.env'),
      'utf8',
    );
    const names = text
      .split(/\r?\n/)
      .filter((line) => line.trim() !== '' && !line.trimStart().startsWith('#'));
    expect(names.sort()).toEqual([
      'FLOVU_DISK_WATCH_FAIL_URL=',
      'FLOVU_DISK_WATCH_MAX_PERCENT=',
      'FLOVU_DISK_WATCH_URL=',
    ]);
  });
});
