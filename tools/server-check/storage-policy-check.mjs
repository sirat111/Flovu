// Reine Prüfung der Nutzer-Richtlinien für den zweiten Sicherungsort (ADR 0062, Nachtrag OVH). Bei OVH
// greift für den Eigentümer des Speichers kein stilles Verbot: Was ein Zugang nicht darf, muss die
// Richtlinie ausdrücklich verbieten. Deshalb steht jede Aktion aus dem Katalog von OVH entweder in einem
// Allow oder in einem Deny, nie in beiden, nie in keinem; Aktionen außerhalb des Katalogs und Platzhalter
// sind tabu. Erlaubt ist je Zugang nur eine feste Liste, nur auf diesem Speicher; NotAction und
// NotResource kehren eine Regel um und sind ebenfalls tabu.

// Aktions-Katalog von OVH: Schema aus der Import-Fehlermeldung von OVH (Object Storage, Nutzer-Richtlinie
// per JSON-Import), 2026-11-19. Eine Aktion ist genau eine dieser 49 oder ein Platzhalter `^s3:.*\*$`.
// Eigene Aktionen für Fassungen gibt es dort nicht: Lesen und Löschen einer Fassung fallen unter
// s3:GetObject und s3:DeleteObject. Nennt OVH beim Import eine Aktion als ungültig oder kommt eine neue
// hinzu, wird dieser Katalog angepasst und beide Richtlinien mit ihm.
export const OVH_ACTIONS = Object.freeze([
  's3:AbortMultipartUpload',
  's3:BypassGovernanceRetention',
  's3:CreateBucket',
  's3:DeleteBucket',
  's3:DeleteBucketTagging',
  's3:DeleteBucketWebsite',
  's3:DeleteIntelligentTieringConfiguration',
  's3:DeleteObject',
  's3:DeleteObjectTagging',
  's3:GetBucketAcl',
  's3:GetBucketCORS',
  's3:GetBucketLocation',
  's3:GetBucketLogging',
  's3:GetBucketObjectLockConfiguration',
  's3:GetBucketTagging',
  's3:GetBucketVersioning',
  's3:GetBucketWebsite',
  's3:GetEncryptionConfiguration',
  's3:GetIntelligentTieringConfiguration',
  's3:GetLifecycleConfiguration',
  's3:GetObject',
  's3:GetObjectAcl',
  's3:GetObjectAttributes',
  's3:GetObjectLegalHold',
  's3:GetObjectRetention',
  's3:GetObjectTagging',
  's3:GetReplicationConfiguration',
  's3:ListAllMyBuckets',
  's3:ListBucket',
  's3:ListBucketMultipartUploads',
  's3:ListBucketVersions',
  's3:ListMultipartUploadParts',
  's3:PutBucketAcl',
  's3:PutBucketCORS',
  's3:PutBucketLogging',
  's3:PutBucketObjectLockConfiguration',
  's3:PutBucketTagging',
  's3:PutBucketVersioning',
  's3:PutBucketWebsite',
  's3:PutEncryptionConfiguration',
  's3:PutIntelligentTieringConfiguration',
  's3:PutLifecycleConfiguration',
  's3:PutObject',
  's3:PutObjectAcl',
  's3:PutObjectLegalHold',
  's3:PutObjectRetention',
  's3:PutObjectTagging',
  's3:PutReplicationConfiguration',
  's3:RestoreObject',
]);

const CATALOGUE = new Set(OVH_ACTIONS);

const BUCKET_NAME = 'flovu-backup-test';
const BUCKET = `arn:aws:s3:::${BUCKET_NAME}`;
const OBJECTS = `${BUCKET}/*`;

// Zugang des Servers: legt nur an (mit Sperre bis zu einem Ablauf) und liest die Sperr-Einstellung.
// Alles Übrige aus dem Katalog ist verboten — auch Lesen, Auflisten, Löschen und Sperre ohne Ablauf (Q10).
const BACKUP = {
  objectActions: ['s3:PutObject', 's3:PutObjectRetention'],
  bucketActions: ['s3:GetBucketObjectLockConfiguration'],
};

// Lese-Zugang für den Ernstfall: liest (HeadObject fällt unter s3:GetObject) und listet nur.
const RESTORE = {
  objectActions: ['s3:GetObject'],
  bucketActions: ['s3:ListBucket'],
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

// Deckt eine Deny-Ressource die Ressource ab? Platzhalter in der Ressource verbieten nur mehr.
function covers(pattern, resource) {
  const regex = new RegExp(
    `^${String(pattern)
      .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*')}$`,
    'i',
  );
  return regex.test(resource);
}

function policyFindings(text, rules) {
  const findings = [];
  const permitted = [...rules.objectActions, ...rules.bucketActions];
  const allowed = new Set();
  // Je verbotener Aktion die Ressourcen dieses Speichers, auf denen sie verboten ist.
  const denied = new Map();
  statementsOf(text, findings).forEach((statement, index) => {
    const label = `Statement ${statement?.Sid ?? index + 1}`;
    for (const key of ['NotAction', 'NotResource', 'NotPrincipal']) {
      if (statement?.[key] !== undefined) findings.push(`${label}: ${key} ist nicht erlaubt`);
    }
    const effect = statement?.Effect;
    if (effect !== 'Allow' && effect !== 'Deny') {
      findings.push(`${label}: Effect muss Allow oder Deny sein`);
      return;
    }
    const resources = list(statement?.Resource);
    for (const action of list(statement?.Action)) {
      if (!CATALOGUE.has(action)) {
        findings.push(
          String(action).includes('*')
            ? `${label}: Platzhalter ${action} ist nicht erlaubt, nur einzelne Aktionen aus dem Katalog von OVH`
            : `${label}: ${action} steht nicht im Katalog von OVH`,
        );
        continue;
      }
      if (effect === 'Deny') {
        const on = denied.get(action) ?? new Set();
        for (const resource of [BUCKET, OBJECTS]) {
          if (resources.some((pattern) => covers(pattern, resource))) on.add(resource);
        }
        denied.set(action, on);
        continue;
      }
      if (!permitted.includes(action)) {
        findings.push(`${label}: ${action} darf dieser Zugang nicht`);
        continue;
      }
      const target = rules.objectActions.includes(action) ? OBJECTS : BUCKET;
      for (const resource of resources.filter((entry) => entry !== target)) {
        findings.push(`${label}: ${action} nur auf ${target}, nicht auf ${resource}`);
      }
      if (resources.includes(target)) allowed.add(action);
    }
  });
  for (const action of OVH_ACTIONS) {
    if (permitted.includes(action)) {
      if (!allowed.has(action)) findings.push(`${action} ist nicht erlaubt, wird aber gebraucht`);
      if (denied.has(action)) findings.push(`${action} wird gebraucht, ist aber verboten`);
      continue;
    }
    for (const resource of [BUCKET, OBJECTS]) {
      if (!denied.get(action)?.has(resource)) {
        findings.push(`${action} ist auf ${resource} nicht ausdrücklich verboten`);
      }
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
