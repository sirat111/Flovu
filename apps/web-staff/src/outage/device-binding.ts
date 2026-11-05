import { readDeviceCode } from '../device-token';

// Bindung des Stands an das Gerät, offline prüfbar: der SHA-256-Hash des Geräte-Codes, nie der Code selbst. Wird
// das Tablet neu eingerichtet oder verliert es den Code, passt der Stand nicht mehr. `crypto.subtle` gibt es nur
// im sicheren Kontext; das gilt auch für den Service Worker, ohne den die App offline gar nicht startet.

export async function hashDeviceCode(code: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function currentDeviceBinding(): Promise<string | null> {
  const code = readDeviceCode();
  return code === null ? null : hashDeviceCode(code);
}
