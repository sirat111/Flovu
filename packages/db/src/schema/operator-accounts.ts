import { sql } from 'drizzle-orm';
import { bigint, check, pgTable, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core';

// Konto des Betreiber-Bereichs (ADR 0069 A), getrennt von `users`: ein Inhaber-Konto kann nie Betreiber werden. Die
// Tabelle gehoert keinem Restaurant und traegt deshalb keine `tenant_id` — die vom Inhaber zugestimmte Ausnahme von
// Regel 6. Lesen und schreiben darf nur `fluvo_operator`, die Laufzeitrolle hat keinerlei Recht (Migration 0055).
//
// Anmelde-Spalten (ADR 0071 Punkt 6, Migration 0057). Die `id` erzeugt der Code vor dem Einfuegen, weil das Geheimnis
// des zweiten Faktors an sie gebunden verschluesselt wird. `fluvo_operator` darf nur die Spalten der Anmeldung
// aendern, nie `id`, `login_name` oder `created_at`. Der CHECK auf `login_name` traegt dasselbe Muster wie
// `OPERATOR_LOGIN_NAME_PATTERN` in `@fluvo/schemas`.
export const operatorAccounts = pgTable(
  'operator_accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    loginName: text('login_name').notNull().unique('operator_accounts_login_name_key'),
    // scrypt-Ablage `scrypt$N$r$p$salt$key`, nie das Passwort.
    passwordHash: text('password_hash').notNull(),
    // AES-256-GCM `v1$<nonce>$<chiffre>$<tag>`; der Schluessel liegt nur in der Umgebung des Programms.
    totpSecretEnc: text('totp_secret_enc').notNull(),
    // Nummer des zuletzt angenommenen Abschnitts: Ein Code gilt nie zweimal, auch nicht nach einem Neustart.
    totpLastStep: bigint('totp_last_step', { mode: 'number' }),
    // Falsche Codes in Folge bei richtigem Passwort; bei 5 tritt die harte Sperre ein.
    totpFailures: smallint('totp_failures').notNull().default(0),
    // Sitzungen, die vor diesem Zeitpunkt begannen, sind ungueltig.
    credentialsChangedAt: timestamp('credentials_changed_at', { withTimezone: true }).notNull(),
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    disabledAt: timestamp('disabled_at', { withTimezone: true }),
  },
  () => [
    check('operator_accounts_login_name_ck', sql`login_name ~ '^[a-z0-9._-]{3,32}$'`),
    check('operator_accounts_totp_failures_ck', sql`totp_failures >= 0`),
  ],
);
