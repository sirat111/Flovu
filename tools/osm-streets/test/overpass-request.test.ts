import { describe, expect, it } from 'vitest';
import { overpassRequestInit } from '../src/overpass-request.js';

describe('overpassRequestInit', () => {
  it('names the sender, because public Overpass servers reject anonymous clients with 406', () => {
    const init = overpassRequestInit('[out:json];node(1);out;');
    const headers = new Headers(init.headers);
    expect(headers.get('user-agent')).toMatch(
      /^flovu-osm-streets\/\d+(\.\d+)* \(\+https:\/\/\S+\)$/,
    );
  });

  it('asks for JSON', () => {
    const headers = new Headers(overpassRequestInit('x').headers);
    expect(headers.get('accept')).toBe('application/json');
  });

  it('posts the query as the form field `data`', () => {
    const init = overpassRequestInit('[out:json];node(1);out;');
    expect(init.method).toBe('POST');
    expect(init.body).toBeInstanceOf(URLSearchParams);
    expect(new URLSearchParams(String(init.body)).get('data')).toBe('[out:json];node(1);out;');
  });
});
