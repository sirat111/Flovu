import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { backupPolicyFindings, restorePolicyFindings } from './storage-policy-check.mjs';
import { expectOnly } from './findings.test-support.mjs';

// Nutzer-Richtlinien für den zweiten Sicherungsort (ADR 0062, Nachtrag OVH): Bei OVH greift für den
// Eigentümer des Speichers kein stilles Verbot, deshalb muss jede Richtlinie ausdrücklich verbieten, was
// der Zugang nicht darf. Der Zugang des Servers legt nur an; der Lese-Zugang für den Ernstfall liest nur.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (file) => readFileSync(join(ROOT, 'deploy', 'server', 'backup', file), 'utf8');

const BUCKET = 'arn:aws:s3:::flovu-backup-test';
const OBJECTS = `${BUCKET}/*`;

const RESTORE_DENY = [
  's3:PutObject',
  's3:DeleteObject',
  's3:DeleteObjectVersion',
  's3:PutObjectRetention',
  's3:PutObjectLegalHold',
  's3:BypassGovernanceRetention',
  's3:PutBucketVersioning',
  's3:PutBucketObjectLockConfiguration',
  's3:PutLifecycleConfiguration',
  's3:DeleteBucket',
  's3:PutObjectAcl',
  's3:PutBucketAcl',
  's3:PutBucketPolicy',
  's3:DeleteBucketPolicy',
  's3:AbortMultipartUpload',
  's3:RestoreObject',
  's3:ReplicateObject',
  's3:PutReplicationConfiguration',
  's3:PutObjectTagging',
  's3:PutObjectVersionTagging',
  's3:DeleteObjectTagging',
  's3:DeleteObjectVersionTagging',
  's3:PutBucketTagging',
  's3:PutObjectVersionAcl',
  's3:PutBucketOwnershipControls',
  's3:PutEncryptionConfiguration',
  's3:PutBucketNotification',
];

// Was der Zugang des Servers über sein ursprüngliches Verbot hinaus nicht darf: alte Fassungen lesen
// oder löschen, eine Sperre ohne Ablauf setzen, Rechte, Regeln oder Kopien am Speicher ändern.
const BACKUP_FURTHER_DENY = [
  's3:DeleteObjectVersion',
  's3:GetObjectVersion',
  's3:ListBucketVersions',
  's3:PutObjectLegalHold',
  's3:PutObjectAcl',
  's3:PutBucketAcl',
  's3:PutBucketPolicy',
  's3:DeleteBucketPolicy',
  's3:AbortMultipartUpload',
  's3:RestoreObject',
  's3:ReplicateObject',
  's3:PutReplicationConfiguration',
  's3:PutObjectTagging',
  's3:PutObjectVersionTagging',
  's3:DeleteObjectTagging',
  's3:DeleteObjectVersionTagging',
  's3:PutBucketTagging',
  's3:PutObjectVersionAcl',
  's3:PutBucketOwnershipControls',
  's3:PutEncryptionConfiguration',
  's3:PutBucketNotification',
];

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

  it('finds nothing in a read-only policy, also with reading older versions', () => {
    expect(restorePolicyFindings(restorePolicy())).toEqual([]);
    expect(
      restorePolicyFindings(restorePolicy({ objectActions: ['s3:GetObject', 's3:GetObjectVersion'] })),
    ).toEqual([]);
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

  it.each(RESTORE_DENY)('requires an explicit deny of %s', (action) => {
    const findings = restorePolicyFindings(
      restorePolicy({ deny: RESTORE_DENY.filter((entry) => entry !== action) }),
    );
    expectOnly(findings, action);
  });

  it('requires the deny on the bucket and on its objects', () => {
    expectOnly(restorePolicyFindings(restorePolicy({ denyResources: [OBJECTS] })), BUCKET);
  });

  it('refuses a deny of what fetch needs', () => {
    expectOnly(
      restorePolicyFindings(restorePolicy({ deny: [...RESTORE_DENY, 's3:GetObject'] })),
      's3:GetObject',
    );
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

describe('backupPolicyFindings', () => {
  it('finds nothing in the policy of the server access in the repository', () => {
    expect(backupPolicyFindings(read('ovh-backup-user-policy.json'))).toEqual([]);
  });

  it('refuses reading with the access of the server', () => {
    const policy = JSON.parse(read('ovh-backup-user-policy.json'));
    policy.Statement[0].Action.push('s3:GetObject');
    expect(backupPolicyFindings(JSON.stringify(policy))).toContainEqual(
      expect.stringContaining('s3:GetObject'),
    );
  });

  it('requires the explicit deny of deleting', () => {
    const policy = JSON.parse(read('ovh-backup-user-policy.json'));
    policy.Statement[2].Action = policy.Statement[2].Action.filter(
      (action) => action !== 's3:DeleteObject',
    );
    expectOnly(backupPolicyFindings(JSON.stringify(policy)), 's3:DeleteObject');
  });

  it.each(BACKUP_FURTHER_DENY)('requires the explicit deny of %s', (action) => {
    const policy = JSON.parse(read('ovh-backup-user-policy.json'));
    policy.Statement[2].Action = policy.Statement[2].Action.filter((entry) => entry !== action);
    expectOnly(backupPolicyFindings(JSON.stringify(policy)), action);
  });
});
