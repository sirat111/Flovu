import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  OVH_ACTIONS,
  backupPolicyFindings,
  restorePolicyFindings,
} from './storage-policy-check.mjs';
import { expectOnly } from './findings.test-support.mjs';

// Nutzer-Richtlinien für den zweiten Sicherungsort (ADR 0062, Nachtrag OVH): Bei OVH greift für den
// Eigentümer des Speichers kein stilles Verbot. Deshalb steht jede Aktion aus dem Katalog von OVH in jeder
// Richtlinie entweder in einem Allow oder in einem Deny — nichts dazwischen, nichts außerhalb des
// Katalogs, keine Platzhalter. Der Zugang des Servers legt nur an; der Lese-Zugang liest nur.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (file) => readFileSync(join(ROOT, 'deploy', 'server', 'backup', file), 'utf8');

const BUCKET = 'arn:aws:s3:::flovu-backup-prod';
const OBJECTS = `${BUCKET}/*`;

const RESTORE_ALLOW = ['s3:GetObject', 's3:ListBucket'];
const RESTORE_DENY = OVH_ACTIONS.filter((action) => !RESTORE_ALLOW.includes(action));
const BACKUP_ALLOW = [
  's3:PutObject',
  's3:PutObjectRetention',
  's3:GetBucketObjectLockConfiguration',
];
const BACKUP_DENY = OVH_ACTIONS.filter((action) => !BACKUP_ALLOW.includes(action));

const without = (actions, action) => actions.filter((entry) => entry !== action);

describe('OVH_ACTIONS', () => {
  it('holds the 49 distinct actions of the OVH schema, without placeholders', () => {
    expect(OVH_ACTIONS).toHaveLength(49);
    expect(new Set(OVH_ACTIONS).size).toBe(49);
    for (const action of OVH_ACTIONS) expect(action).toMatch(/^s3:[A-Za-z]+$/);
  });
});

function restorePolicy({
  objectActions = ['s3:GetObject'],
  bucketActions = ['s3:ListBucket'],
  deny = RESTORE_DENY,
  denyResources = [BUCKET, OBJECTS],
  extra = [],
} = {}) {
  return JSON.stringify({
    Version: '2012-10-17',
    Statement: [
      { Sid: 'Read', Effect: 'Allow', Action: objectActions, Resource: [OBJECTS] },
      { Sid: 'List', Effect: 'Allow', Action: bucketActions, Resource: [BUCKET] },
      { Sid: 'Deny', Effect: 'Deny', Action: deny, Resource: denyResources },
      ...extra,
    ],
  });
}

describe('restorePolicyFindings', () => {
  it('finds nothing in the policy of the read access in the repository', () => {
    expect(restorePolicyFindings(read('ovh-backup-restore-user-policy.json'))).toEqual([]);
  });

  it('finds nothing in a read-only policy that denies every other catalogue action', () => {
    expect(restorePolicyFindings(restorePolicy())).toEqual([]);
  });

  it.each([
    ['s3:PutObject', { objectActions: ['s3:GetObject', 's3:PutObject'] }],
    ['s3:DeleteObject', { objectActions: ['s3:GetObject', 's3:DeleteObject'] }],
    ['s3:PutBucketVersioning', { bucketActions: ['s3:ListBucket', 's3:PutBucketVersioning'] }],
    ['s3:\\*', { objectActions: ['s3:GetObject', 's3:*'] }],
    ['s3:Get\\*', { objectActions: ['s3:GetObject', 's3:Get*'] }],
    ['\\*', { bucketActions: ['s3:ListBucket', '*'] }],
  ])('refuses an allowed %s', (action, options) => {
    expectOnly(restorePolicyFindings(restorePolicy(options)), action);
  });

  it('refuses allowing more, even when the action is no longer denied', () => {
    expectOnly(
      restorePolicyFindings(
        restorePolicy({
          objectActions: ['s3:GetObject', 's3:PutObject'],
          deny: without(RESTORE_DENY, 's3:PutObject'),
        }),
      ),
      's3:PutObject',
    );
  });

  it.each(['s3:GetObjectVersion', 's3:DeleteObjectVersion'])(
    'refuses %s in an allow, because OVH does not know the action',
    (action) => {
      expectOnly(
        restorePolicyFindings(restorePolicy({ objectActions: ['s3:GetObject', action] })),
        action,
      );
    },
  );

  it.each(['s3:DeleteObjectVersion', 's3:PutBucketPolicy', 's3:ReplicateObject'])(
    'refuses %s in a deny, because OVH does not know the action',
    (action) => {
      expectOnly(restorePolicyFindings(restorePolicy({ deny: [...RESTORE_DENY, action] })), action);
    },
  );

  it.each([
    ['s3:Delete\\*', 's3:Delete*'],
    ['s3:\\*', 's3:*'],
    ['\\*', '*'],
  ])('refuses the placeholder %s in a deny', (term, action) => {
    expectOnly(restorePolicyFindings(restorePolicy({ deny: [...RESTORE_DENY, action] })), term);
  });

  it('refuses a placeholder in place of the listed denies', () => {
    expect(restorePolicyFindings(restorePolicy({ deny: ['s3:*'] }))).toContainEqual(
      expect.stringContaining('s3:*'),
    );
  });

  it('refuses an allowed action on a resource beyond the bucket', () => {
    const findings = restorePolicyFindings(
      restorePolicy({
        extra: [{ Effect: 'Allow', Action: ['s3:GetObject'], Resource: ['arn:aws:s3:::other/*'] }],
      }),
    );
    expectOnly(findings, 'arn:aws:s3:::other');
  });

  it('refuses listing on the objects instead of the bucket', () => {
    expectOnly(
      restorePolicyFindings(
        restorePolicy({
          extra: [{ Effect: 'Allow', Action: ['s3:ListBucket'], Resource: [OBJECTS] }],
        }),
      ),
      's3:ListBucket',
    );
  });

  it.each([
    ['s3:GetObject', { objectActions: [] }],
    ['s3:ListBucket', { bucketActions: [] }],
  ])('names a missing allowance for %s, without which fetch cannot work', (action, options) => {
    expect(restorePolicyFindings(restorePolicy(options))).toContainEqual(
      expect.stringContaining(action),
    );
  });

  it.each(RESTORE_DENY)('requires an explicit deny of the catalogue action %s', (action) => {
    expectOnly(
      restorePolicyFindings(restorePolicy({ deny: without(RESTORE_DENY, action) })),
      action,
    );
  });

  it('requires the deny on the bucket and on its objects', () => {
    expectOnly(restorePolicyFindings(restorePolicy({ denyResources: [OBJECTS] })), BUCKET);
  });

  it.each(RESTORE_ALLOW)('refuses %s both allowed and denied', (action) => {
    expectOnly(restorePolicyFindings(restorePolicy({ deny: [...RESTORE_DENY, action] })), action);
  });

  it.each([
    ['NotAction', { Effect: 'Allow', NotAction: ['s3:DeleteObject'], Resource: [OBJECTS] }],
    ['NotResource', { Effect: 'Deny', Action: ['s3:DeleteObject'], NotResource: [BUCKET] }],
    ['Effect', { Effect: 'Maybe', Action: ['s3:GetObject'], Resource: [OBJECTS] }],
  ])('refuses a statement with %s', (key, statement) => {
    expectOnly(restorePolicyFindings(restorePolicy({ extra: [statement] })), key);
  });

  it.each([
    ['no JSON', 'not json', 'JSON'],
    ['the wrong version', JSON.stringify({ Version: '2008-10-17', Statement: [] }), 'Version'],
    ['no statements', JSON.stringify({ Version: '2012-10-17' }), 'Statement'],
  ])('refuses %s', (_case, text, term) => {
    expect(restorePolicyFindings(text)).toContainEqual(expect.stringContaining(term));
  });
});

// Die Richtlinie des Servers aus dem Repository, mit einer Änderung an ihren Allow- oder Deny-Aktionen.
function backupPolicy(change) {
  const policy = JSON.parse(read('ovh-backup-user-policy.json'));
  const allow = policy.Statement.filter((statement) => statement.Effect === 'Allow');
  const deny = policy.Statement.find((statement) => statement.Effect === 'Deny');
  change({ allow, deny });
  return JSON.stringify(policy);
}

describe('backupPolicyFindings', () => {
  it('finds nothing in the policy of the server access in the repository', () => {
    expect(backupPolicyFindings(read('ovh-backup-user-policy.json'))).toEqual([]);
  });

  it('refuses reading with the access of the server', () => {
    const findings = backupPolicyFindings(
      backupPolicy(({ allow }) => allow[0].Action.push('s3:GetObject')),
    );
    expectOnly(findings, 's3:GetObject');
  });

  it('refuses allowing more, even when the action is no longer denied', () => {
    const findings = backupPolicyFindings(
      backupPolicy(({ allow, deny }) => {
        allow[0].Action.push('s3:DeleteObject');
        deny.Action = without(deny.Action, 's3:DeleteObject');
      }),
    );
    expectOnly(findings, 's3:DeleteObject');
  });

  it.each(BACKUP_ALLOW)(
    'names a missing allowance for %s, without which the upload fails',
    (action) => {
      const findings = backupPolicyFindings(
        backupPolicy(({ allow }) => {
          for (const statement of allow) statement.Action = without(statement.Action, action);
        }),
      );
      expectOnly(findings, action);
    },
  );

  it.each(BACKUP_DENY)('requires an explicit deny of the catalogue action %s', (action) => {
    const findings = backupPolicyFindings(
      backupPolicy(({ deny }) => {
        deny.Action = without(deny.Action, action);
      }),
    );
    expectOnly(findings, action);
  });

  it.each(['s3:DeleteObjectVersion', 's3:GetObjectVersion', 's3:PutBucketNotification'])(
    'refuses %s in the deny, because OVH does not know the action',
    (action) => {
      expectOnly(
        backupPolicyFindings(backupPolicy(({ deny }) => deny.Action.push(action))),
        action,
      );
    },
  );

  it('refuses a placeholder in an allow', () => {
    const findings = backupPolicyFindings(
      backupPolicy(({ allow }) => allow[0].Action.push('s3:Put*')),
    );
    expectOnly(findings, 's3:Put\\*');
  });

  it.each(BACKUP_ALLOW)('refuses %s both allowed and denied', (action) => {
    expectOnly(backupPolicyFindings(backupPolicy(({ deny }) => deny.Action.push(action))), action);
  });
});
