import { describe, expect, it } from 'vitest';
import { applySecurityHeaders, CONTENT_SECURITY_POLICY } from '../src/lib/security-headers.js';

// Jede Antwort der Website trägt enge Kopfzeilen (Vorbild `apps/api/src/plugins/security-headers.ts`): nur eigene
// Quellen, kein Skript, kein Einbetten, kein Zwischenspeichern, kein Cookie.

function directives(policy: string): Map<string, string> {
  return new Map(
    policy.split(';').map((part) => {
      const [name = '', ...values] = part.trim().split(/\s+/);
      return [name, values.join(' ')];
    }),
  );
}

describe('CONTENT_SECURITY_POLICY', () => {
  const policy = directives(CONTENT_SECURITY_POLICY);

  it('allows nothing by default and no script at all', () => {
    expect(policy.get('default-src')).toBe("'none'");
    expect(policy.get('script-src')).toBe("'none'");
  });

  it('allows styles, images and fonts only from the site itself', () => {
    expect(policy.get('style-src')).toBe("'self'");
    expect(policy.get('img-src')).toBe("'self'");
    expect(policy.get('font-src')).toBe("'self'");
  });

  it('forbids embedding, base changes and form targets', () => {
    expect(policy.get('frame-ancestors')).toBe("'none'");
    expect(policy.get('base-uri')).toBe("'none'");
    expect(policy.get('form-action')).toBe("'none'");
  });

  it('names no external source', () => {
    expect(CONTENT_SECURITY_POLICY).not.toMatch(/https?:|\*|data:|'unsafe-/);
  });
});

describe('applySecurityHeaders', () => {
  it('sets the security headers and forbids caching', () => {
    const headers = new Headers({ 'content-type': 'text/html' });
    applySecurityHeaders(headers);
    expect(headers.get('content-security-policy')).toBe(CONTENT_SECURITY_POLICY);
    expect(headers.get('x-content-type-options')).toBe('nosniff');
    expect(headers.get('x-frame-options')).toBe('DENY');
    expect(headers.get('referrer-policy')).toBe('no-referrer');
    expect(headers.get('cache-control')).toBe('no-store');
    expect(headers.get('cross-origin-opener-policy')).toBe('same-origin');
    expect(headers.get('cross-origin-resource-policy')).toBe('same-origin');
    expect(headers.get('content-type')).toBe('text/html');
  });

  it('removes any cookie a response would set', () => {
    const headers = new Headers();
    headers.append('set-cookie', 'astro-session=x; Path=/');
    applySecurityHeaders(headers);
    expect(headers.has('set-cookie')).toBe(false);
  });
});
