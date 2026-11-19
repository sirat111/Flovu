// Reine Prüfung der Nutzer-Richtlinien für den zweiten Sicherungsort (ADR 0062, Nachtrag OVH). Bei OVH
// greift für den Eigentümer des Speichers kein stilles Verbot: Was ein Zugang nicht darf, muss die
// Richtlinie ausdrücklich verbieten. Erlaubt ist je Zugang nur eine feste Liste von Aktionen, ohne
// Platzhalter, nur auf diesem Speicher; NotAction und NotResource kehren eine Regel um und sind tabu.

const BUCKET_NAME = 'flovu-backup-test';
const BUCKET = `arn:aws:s3:::${BUCKET_NAME}`;
const OBJECTS = `${BUCKET}/*`;

// Für beide Zugänge verboten: Rechte, Eigentum, Regeln, Kopien, Verschlüsselung, Benachrichtigungen und
// Markierungen am Speicher ändern, Teil-Uploads abbrechen, archivierte Fassungen zurückholen.
// Ausdrückliche Verbote sind nie erschöpfend: Die Liste ist mit den Aktionen zu pflegen, die OVH
// unterstützt — kommt dort eine neue hinzu, gehört sie hierher und in beide Richtlinien.
const NO_ACCESS_CHANGES = [
  's3:PutObjectAcl',
  's3:PutObjectVersionAcl',
  's3:PutBucketAcl',
  's3:PutBucketPolicy',
  's3:DeleteBucketPolicy',
  's3:PutBucketOwnershipControls',
  's3:PutEncryptionConfiguration',
  's3:PutBucketNotification',
  's3:PutReplicationConfiguration',
  's3:PutBucketTagging',
  's3:PutObjectTagging',
  's3:PutObjectVersionTagging',
  's3:DeleteObjectTagging',
  's3:DeleteObjectVersionTagging',
  's3:AbortMultipartUpload',
  's3:RestoreObject',
  's3:ReplicateObject',
];

// Zugang des Servers: legt nur an und liest die Sperr-Einstellung; Lesen und Auflisten — auch alter
// Fassungen — sind verboten, ebenso Löschen einer Fassung und eine Sperre ohne Ablauf (Q10).
const BACKUP = {
  objectActions: ['s3:PutObject', 's3:PutObjectRetention'],
  bucketActions: ['s3:GetBucketObjectLockConfiguration'],
  required: ['s3:PutObject', 's3:PutObjectRetention', 's3:GetBucketObjectLockConfiguration'],
  denied: [
    's3:DeleteObject',
    's3:DeleteObjectVersion',
    's3:BypassGovernanceRetention',
    's3:PutObjectLegalHold',
    's3:GetObject',
    's3:GetObjectVersion',
    's3:ListBucket',
    's3:ListBucketVersions',
    's3:PutBucketVersioning',
    's3:PutBucketObjectLockConfiguration',
    's3:PutLifecycleConfiguration',
    's3:DeleteBucket',
    ...NO_ACCESS_CHANGES,
  ],
};

// Lese-Zugang für den Ernstfall: liest und listet nur; nichts anlegen, löschen oder umstellen.
const RESTORE = {
  objectActions: ['s3:GetObject', 's3:GetObjectVersion'],
  bucketActions: ['s3:ListBucket'],
  required: ['s3:GetObject', 's3:ListBucket'],
  denied: [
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
    ...NO_ACCESS_CHANGES,
  ],
};

const list = (value) => (Array.isArray(value) ? value : value === undefined ? [] : [value]);

function statementsOf(text, findings) {
  let policy;
  try {
    policy = JSON.parse(text);
  } catch {
    findings.push('Richtlinie ist kein gültiges JSON');
    return [];
  }
  if (policy?.Version !== '2012-10-17') findings.push('Version muss 2012-10-17 sein');
  if (!Array.isArray(policy?.Statement) || policy.Statement.length === 0) {
    findings.push('Statement fehlt oder ist leer');
    return [];
  }
  return policy.Statement;
}

// Deckt eine Deny-Aktion die Aktion ab? Platzhalter im Verbot sind erlaubt (sie verbieten nur mehr).
function covers(pattern, action) {
  const regex = new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`, 'i');
  return regex.test(action);
}

function policyFindings(text, rules) {
  const findings = [];
  const allowed = new Set();
  const denials = [];
  statementsOf(text, findings).forEach((statement, index) => {
    const label = `Statement ${statement?.Sid ?? index + 1}`;
    for (const key of ['NotAction', 'NotResource', 'NotPrincipal']) {
      if (statement?.[key] !== undefined) findings.push(`${label}: ${key} ist nicht erlaubt`);
    }
    const actions = list(statement?.Action);
    const resources = list(statement?.Resource);
    if (statement?.Effect === 'Deny') {
      denials.push({ actions, resources });
      return;
    }
    if (statement?.Effect !== 'Allow') {
      findings.push(`${label}: Effect muss Allow oder Deny sein`);
      return;
    }
    for (const action of actions) {
      const onObjects = rules.objectActions.includes(action);
      const onBucket = rules.bucketActions.includes(action);
      if (!onObjects && !onBucket) {
        findings.push(`${label}: ${action} darf dieser Zugang nicht`);
        continue;
      }
      const target = onObjects ? OBJECTS : BUCKET;
      const foreign = resources.filter((resource) => resource !== target);
      for (const resource of foreign) {
        findings.push(`${label}: ${action} nur auf ${target}, nicht auf ${resource}`);
      }
      if (resources.includes(target)) allowed.add(action);
    }
  });
  for (const action of rules.required) {
    if (!allowed.has(action)) findings.push(`${action} ist nicht erlaubt, wird aber gebraucht`);
  }
  for (const action of rules.denied) {
    for (const resource of [BUCKET, OBJECTS]) {
      const denied = denials.some(
        (denial) =>
          denial.actions.some((pattern) => covers(pattern, action)) &&
          denial.resources.some((pattern) => covers(pattern, resource)),
      );
      if (!denied) findings.push(`${action} ist auf ${resource} nicht ausdrücklich verboten`);
    }
  }
  for (const action of rules.required) {
    if (denials.some((denial) => denial.actions.some((pattern) => covers(pattern, action)))) {
      findings.push(`${action} wird gebraucht, ist aber verboten`);
    }
  }
  return findings;
}

/** deploy/server/backup/ovh-backup-user-policy.json: Zugang des Servers, nur anlegen. */
export function backupPolicyFindings(text) {
  return policyFindings(text, BACKUP);
}

/** deploy/server/backup/ovh-backup-restore-user-policy.json: Lese-Zugang für den Ernstfall, nur lesen. */
export function restorePolicyFindings(text) {
  return policyFindings(text, RESTORE);
}
