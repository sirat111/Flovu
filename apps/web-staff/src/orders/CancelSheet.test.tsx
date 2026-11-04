import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CancelSheet, type CancelSheetProps } from './CancelSheet';

// Grund-Blatt: die Zeile unter der Überschrift nennt, worum es geht (Prototyp `cancelSheet()`): Nummer,
// Bestellart, Adresse oder sonst Name, Summe, alles aus dem Detail des Servers. Hat das Blatt kein Detail,
// steht nichts Geratenes da. Erfundene Testdaten.

const TARGET = {
  id: '0d3d0d3d-0d3d-4d3d-8d3d-000000000001',
  orderNumber: '0412',
  orderType: 'delivery',
} as const;

const WITH_ADDRESS: NonNullable<CancelSheetProps['detail']> = {
  total_cents: 2340,
  manual_total: null,
  customer: {
    contact_name: 'Erika Beispiel (erfunden)',
    contact_phone: '+49 30 23125 001',
    note: null,
    address: {
      street: 'Musterweg',
      house_number: '12',
      postal_code: '99901',
      city_district: 'Altdorf (erfunden)',
      floor: '2. OG',
    },
  },
};

function renderSheet(detail: CancelSheetProps['detail']) {
  render(
    <CancelSheet
      kind="cancel"
      target={TARGET}
      detail={detail}
      busy={false}
      failure={null}
      blockedReason={null}
      blockedSaid={null}
      onBlockedTap={() => undefined}
      onBack={() => undefined}
      onConfirm={() => undefined}
    />,
  );
}

function whatLine(): string {
  const line = screen.getByRole('dialog').querySelector('.cancel__what');
  return (line?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

describe('CancelSheet: worum es geht', () => {
  it('nennt Nummer, Art, Adresse mit Ort und Summe, ohne Etage und Rufnummer', () => {
    renderSheet(WITH_ADDRESS);

    expect(whatLine()).toBe('0412 · Lieferung · Musterweg 12, Altdorf (erfunden) · 23,40 €');
  });

  it('nennt ohne Adresse den Namen', () => {
    renderSheet({
      ...WITH_ADDRESS,
      customer: {
        contact_name: 'Max Muster (erfunden)',
        contact_phone: null,
        note: null,
        address: null,
      },
    });

    expect(whatLine()).toBe('0412 · Lieferung · Max Muster (erfunden) · 23,40 €');
  });

  it('nennt ohne Kundendaten nur Nummer, Art und Summe', () => {
    renderSheet({ ...WITH_ADDRESS, customer: null });

    expect(whatLine()).toBe('0412 · Lieferung · 23,40 €');
  });

  it('nennt ohne Namen und Adresse auch dann nichts Geratenes', () => {
    renderSheet({
      ...WITH_ADDRESS,
      customer: { contact_name: null, contact_phone: null, note: null, address: null },
    });

    expect(whatLine()).toBe('0412 · Lieferung · 23,40 €');
  });

  it('kennzeichnet einen Gesamtpreis von Hand, ohne den berechneten Betrag zu nennen', () => {
    renderSheet({
      ...WITH_ADDRESS,
      total_cents: 1250,
      manual_total: { computed_total_cents: 2340 },
    });

    expect(whatLine()).toContain('12,50 €');
    expect(whatLine()).toContain('Preis von Hand');
    expect(whatLine()).not.toContain('23,40');
  });

  it('nennt ohne Detail nur Nummer und Art, keinen Betrag und keinen Namen', () => {
    renderSheet(null);

    expect(whatLine()).toBe('0412 · Lieferung');
  });
});

describe('CancelSheet: Lieferung mit Lücke in der Adresse', () => {
  function withAddressParts(parts: {
    readonly street: string | null;
    readonly house_number: string | null;
    readonly city_district: string | null;
  }): CancelSheetProps['detail'] {
    return {
      ...WITH_ADDRESS,
      customer: {
        contact_name: 'Erika Beispiel (erfunden)',
        contact_phone: null,
        note: null,
        address: { postal_code: '99901', floor: null, ...parts },
      },
    };
  }

  it('nennt ohne Straße und Hausnummer den Namen statt des Orts', () => {
    renderSheet(
      withAddressParts({ street: null, house_number: null, city_district: 'Altdorf (erfunden)' }),
    );

    expect(whatLine()).toBe('0412 · Lieferung · Erika Beispiel (erfunden) · 23,40 €');
  });

  it('nennt ohne Straße, Hausnummer und Ortsteil den Namen statt der PLZ', () => {
    renderSheet(withAddressParts({ street: null, house_number: null, city_district: null }));

    expect(whatLine()).toBe('0412 · Lieferung · Erika Beispiel (erfunden) · 23,40 €');
  });

  it('nennt ohne Straße, Hausnummer und Namen den Ort', () => {
    const detail = withAddressParts({
      street: null,
      house_number: null,
      city_district: 'Altdorf (erfunden)',
    });
    renderSheet(
      detail?.customer
        ? { ...detail, customer: { ...detail.customer, contact_name: null } }
        : detail,
    );

    expect(whatLine()).toBe('0412 · Lieferung · Altdorf (erfunden) · 23,40 €');
  });

  it('nennt nur die Straße, wenn die Hausnummer fehlt', () => {
    renderSheet(
      withAddressParts({
        street: 'Musterweg',
        house_number: null,
        city_district: 'Altdorf (erfunden)',
      }),
    );

    expect(whatLine()).toBe('0412 · Lieferung · Musterweg, Altdorf (erfunden) · 23,40 €');
  });
});
