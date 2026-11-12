import type { AnyDeviceKind } from '@fluvo/schemas';

// Name der Geräte-Art, an einer Stelle für die Seite „Mitarbeiter und Geräte“ und das Protokoll.
export const DEVICE_KIND_LABEL: Readonly<Record<AnyDeviceKind, string>> = {
  annahme_tablet: 'Annahme-Tablet',
  owner_phone: 'Inhaber-Handy',
  printer: 'Drucker',
};
