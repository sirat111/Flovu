// Startsperre gegen die alten Einstellungsnamen (ADR 0063) für die Werkzeuge unter tools/. Eine von vier
// Kopien der Liste: legacy-env.test.mjs hält sie gleich mit packages/schemas/src/legacy-env.ts und
// apps/backup/src/legacy-env.ts, tools/deploy-check mit der Textdatei deploy/server/legacy-env-names.txt.
// Die Meldung nennt nur Namen, nie Werte. Eine feste Liste, kein Präfix: FLUVO_BUSINESS_BRAIN gehört dem
// Sitzungs-Hook.

export const LEGACY_ENV_NAMES = Object.freeze([
  'FLUVO_ACME_DIR',
  'FLUVO_APP_IMAGE',
  'FLUVO_APP_PASSWORD',
  'FLUVO_APP_USER',
  'FLUVO_APP_VERSION',
  'FLUVO_BACKUP_AGE_RECIPIENT',
  'FLUVO_BACKUP_AT',
  'FLUVO_BACKUP_DB_HOST',
  'FLUVO_BACKUP_DB_NAME',
  'FLUVO_BACKUP_DB_PASSWORD',
  'FLUVO_BACKUP_DB_PORT',
  'FLUVO_BACKUP_DB_USER',
  'FLUVO_BACKUP_DIR',
  'FLUVO_BACKUP_HEARTBEAT_FAIL_URL',
  'FLUVO_BACKUP_HEARTBEAT_URL',
  'FLUVO_BACKUP_IMAGE',
  'FLUVO_BACKUP_INTERVAL_HOURS',
  'FLUVO_BACKUP_KEEP_DAYS',
  'FLUVO_BACKUP_LOCK_DAYS',
  'FLUVO_BACKUP_LOCK_WAIT_SECONDS',
  'FLUVO_BACKUP_MAX_DAYS',
  'FLUVO_BACKUP_PASSWORD',
  'FLUVO_BACKUP_PROBE_HOST',
  'FLUVO_BACKUP_PROBE_PASSWORD',
  'FLUVO_BACKUP_PROBE_PORT',
  'FLUVO_BACKUP_PROBE_USER',
  'FLUVO_BACKUP_REGISTER_ALARM_MINUTES',
  'FLUVO_BACKUP_REGISTER_HEARTBEAT_FAIL_URL',
  'FLUVO_BACKUP_REGISTER_HEARTBEAT_URL',
  'FLUVO_BACKUP_S3_ACCESS_KEY_ID',
  'FLUVO_BACKUP_S3_BUCKET',
  'FLUVO_BACKUP_S3_ENDPOINT',
  'FLUVO_BACKUP_S3_LOCK_MODE',
  'FLUVO_BACKUP_S3_PATH_STYLE',
  'FLUVO_BACKUP_S3_PREFIX',
  'FLUVO_BACKUP_S3_REGION',
  'FLUVO_BACKUP_S3_SECRET_ACCESS_KEY',
  'FLUVO_BACKUP_STORAGE',
  'FLUVO_BACKUP_USER',
  'FLUVO_CORS_ORIGINS',
  'FLUVO_DB_NAME',
  'FLUVO_DEPLOY_ENV_FILE',
  'FLUVO_DEPLOY_STATE_DIR',
  'FLUVO_DEPLOY_WAIT_SECONDS',
  'FLUVO_DISK_WATCH_FAIL_URL',
  'FLUVO_DISK_WATCH_MAX_PERCENT',
  'FLUVO_DISK_WATCH_URL',
  'FLUVO_E2E_PORT',
  'FLUVO_ERROR_REPORT_CONTENT',
  'FLUVO_ERROR_REPORT_HEARTBEAT_URL',
  'FLUVO_ERROR_REPORT_HOSTS',
  'FLUVO_ERROR_REPORT_MODE',
  'FLUVO_ERROR_REPORT_RESET_URL',
  'FLUVO_ERROR_REPORT_URL',
  'FLUVO_HOST',
  'FLUVO_HSTS_SECONDS',
  'FLUVO_LOCK_TIMEOUT_MS',
  'FLUVO_LOG_LEVEL',
  'FLUVO_MIGRATE_LOCK_TIMEOUT_MS',
  'FLUVO_MIGRATE_STATEMENT_TIMEOUT_MS',
  'FLUVO_MIGRATOR_PASSWORD',
  'FLUVO_MIGRATOR_USER',
  'FLUVO_OPERATOR_ALLOW',
  'FLUVO_OPERATOR_BILLING_DETAILS',
  'FLUVO_OPERATOR_CONTRACT',
  'FLUVO_OPERATOR_CUSTOMER_ACCESS',
  'FLUVO_OPERATOR_HOST',
  'FLUVO_OPERATOR_KEY',
  'FLUVO_OPERATOR_LOGIN',
  'FLUVO_OPERATOR_PASSWORD',
  'FLUVO_OPERATOR_STATIC_DIR',
  'FLUVO_OPERATOR_TOTP_KEY',
  'FLUVO_OPERATOR_USER',
  'FLUVO_OPS_CONTEXT',
  'FLUVO_OPS_IMAGE',
  'FLUVO_PG_POOL_MAX',
  'FLUVO_PG_TLS',
  'FLUVO_PG_TLS_CA_FILE',
  'FLUVO_PORT',
  'FLUVO_PREVIOUS_APP_VERSION',
  'FLUVO_PUBLIC_HOST',
  'FLUVO_PUBLIC_HTTPS_PORT',
  'FLUVO_PUBLIC_HTTP_PORT',
  'FLUVO_QUERY_TIMEOUT_BUFFER_MS',
  'FLUVO_RETELL_ADMIN_API_KEY',
  'FLUVO_RETELL_API_KEYS',
  'FLUVO_RETELL_SOURCE_IPS',
  'FLUVO_SECRETS_DIR',
  'FLUVO_SITE_API_URL',
  'FLUVO_SITE_AUFTRITTE_DIR',
  'FLUVO_SITE_KEYS',
  'FLUVO_STATEMENT_TIMEOUT_MS',
  'FLUVO_STATIC_DIR',
  'FLUVO_TEST_ENV_SOURCE',
  'FLUVO_THROTTLE_PROFILE',
  'FLUVO_TLS_CERT_FILE',
  'FLUVO_TLS_KEY_FILE',
  'FLUVO_TRANSPORT',
  'FLUVO_TRUSTED_PROXY',
  'FLUVO_VOICE_AUTO_PUBLISH',
  'FLUVO_VOICE_CREATE_ORDER_DEADLINE_MS',
]);

const LEGACY = new Set(LEGACY_ENV_NAMES);

/**
 * Die gesetzten alten Namen, sortiert. Auch ein leer gesetzter Name zählt.
 * @param {Readonly<Record<string, string | undefined>>} env
 */
export function findLegacyEnvNames(env) {
  return Object.keys(env)
    .filter((name) => LEGACY.has(name) && env[name] !== undefined)
    .sort();
}

/**
 * Neuer Name zu einem alten.
 * @param {string} name
 */
export function newNameOf(name) {
  return name.replace(/^FLUVO_/, 'FLOVU_');
}

/** @param {readonly string[]} names */
export function legacyEnvMessage(names) {
  const pairs = names.map((name) => `${name} → ${newNameOf(name)}`);
  return (
    `Alte Einstellungsnamen gesetzt (${names.length}): ${pairs.join(', ')}. ` +
    'Die Umgebungsdatei mit „pnpm env:rename <datei>“ umstellen, dann neu starten.'
  );
}

/**
 * Bricht ab, wenn ein alter Name gesetzt ist. Am Anfang jedes Werkzeugs aufrufen, vor dem Lesen.
 * @param {Readonly<Record<string, string | undefined>>} env
 */
export function assertNoLegacyEnv(env) {
  const names = findLegacyEnvNames(env);
  if (names.length > 0) throw new Error(legacyEnvMessage(names));
}
