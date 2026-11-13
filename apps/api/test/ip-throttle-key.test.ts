import { describe, expect, it } from 'vitest';
import { createIpThrottle, ipThrottleKey } from '../src/throttle.js';

// Der Zaehler je Quell-IP fasst IPv6-Adressen je /64 zusammen: Ein Anschluss bekommt ueblicherweise ein
// ganzes /64 zugeteilt und koennte sonst mit jeder Anfrage eine neue Adresse und damit ein neues Budget
// nehmen. IPv4 zaehlt je Adresse. Die Adressen stammen aus den Dokumentationsbereichen.

const NOW = new Date('2026-10-06T10:00:00.000Z');
const CONFIG = { limit: 3, windowMs: 60_000, maxKeys: 1_000 } as const;

// Aufgebraucht ist ein Budget, wenn der naechste Treffer gebremst wird.
function useUp(throttle: ReturnType<typeof createIpThrottle>, ip: string): void {
  for (let i = 0; i < CONFIG.limit; i += 1) throttle.hit(ip, NOW);
}

describe('address counter: IPv6 per /64, IPv4 per address', () => {
  it('lets many addresses of one /64 share a single budget', () => {
    const throttle = createIpThrottle(CONFIG);
    let allowed = 0;
    for (let i = 0; i < 1_000; i += 1) {
      const ip = `2001:db8:1:2:${(i >> 8).toString(16)}:${(i & 0xff).toString(16)}::${i + 1}`;
      if (throttle.hit(ip, NOW).allowed) allowed += 1;
    }
    expect(allowed).toBe(CONFIG.limit);
    expect(throttle.size()).toBe(1);
  });

  it('keeps separate budgets for different /64 networks', () => {
    const throttle = createIpThrottle(CONFIG);
    useUp(throttle, '2001:db8:1:2::1');
    expect(throttle.hit('2001:db8:1:2::99', NOW).allowed).toBe(false);
    expect(throttle.hit('2001:db8:1:3::1', NOW).allowed).toBe(true);
    expect(throttle.hit('2001:db8:2:2::1', NOW).allowed).toBe(true);
  });

  it('keeps IPv4 per address', () => {
    const throttle = createIpThrottle(CONFIG);
    useUp(throttle, '192.0.2.7');
    expect(throttle.hit('192.0.2.7', NOW).allowed).toBe(false);
    expect(throttle.hit('192.0.2.8', NOW).allowed).toBe(true);
    expect(ipThrottleKey('192.0.2.7')).toBe('192.0.2.7');
  });

  it('counts an IPv4 address written as IPv6 like the IPv4 address', () => {
    const throttle = createIpThrottle(CONFIG);
    useUp(throttle, '::ffff:192.0.2.7');
    expect(throttle.hit('192.0.2.7', NOW).allowed).toBe(false);
    expect(throttle.hit('::ffff:c000:207', NOW).allowed).toBe(false);
    // Eine andere IPv4-Adresse in derselben Schreibweise hat ihr eigenes Budget.
    expect(throttle.hit('::ffff:192.0.2.8', NOW).allowed).toBe(true);
  });

  it('treats the short and the full notation of one address as the same key', () => {
    const short = '2001:db8::1';
    const full = '2001:0db8:0000:0000:0000:0000:0000:0001';
    expect(ipThrottleKey(full)).toBe(ipThrottleKey(short));
    expect(ipThrottleKey('2001:DB8::1')).toBe(ipThrottleKey(short));

    const throttle = createIpThrottle(CONFIG);
    useUp(throttle, short);
    expect(throttle.hit(full, NOW).allowed).toBe(false);
  });

  it('ignores a zone suffix of a link-local address', () => {
    expect(ipThrottleKey('fe80::1%eth0')).toBe(ipThrottleKey('fe80::2'));
  });

  it('never returns the address itself for IPv6, so no full address is kept', () => {
    expect(ipThrottleKey('2001:db8:1:2:3:4:5:6')).not.toContain('3:4:5:6');
  });

  // Was sich nicht als Adresse lesen laesst, bleibt unveraendert der Schluessel: Ein gemeinsamer
  // Schluessel fuer alles Unlesbare liesse eine solche Quelle alle anderen mitbremsen, und ein Fehler
  // wuerde die oeffentliche Route mit 500 beantworten.
  it('keeps an unreadable value as its own key instead of failing or pooling', () => {
    expect(() => ipThrottleKey('keine-adresse')).not.toThrow();
    expect(ipThrottleKey('keine-adresse')).toBe('keine-adresse');
    expect(ipThrottleKey('')).toBe('');
    expect(ipThrottleKey('2001:db8::zz')).toBe('2001:db8::zz');

    const throttle = createIpThrottle(CONFIG);
    useUp(throttle, 'keine-adresse');
    expect(throttle.hit('keine-adresse', NOW).allowed).toBe(false);
    expect(throttle.hit('auch-keine-adresse', NOW).allowed).toBe(true);
    expect(throttle.hit('2001:db8:1:2::1', NOW).allowed).toBe(true);
    expect(throttle.hit('192.0.2.7', NOW).allowed).toBe(true);
  });
});
