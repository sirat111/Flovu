import { describe, expect, it } from 'vitest';
import { withoutDockerOverrides } from './docker.mjs';

describe('withoutDockerOverrides', () => {
  it('drops every DOCKER_* variable, whatever its case, and keeps the rest', () => {
    const env = {
      PATH: '/usr/bin',
      PGDATABASE: 'fluvo_image_check',
      DOCKER_HOST: 'tcp://203.0.113.9:2375',
      DOCKER_CONTEXT: 'fremd',
      docker_config: '/fremd',
    };
    expect(withoutDockerOverrides(env)).toEqual({
      PATH: '/usr/bin',
      PGDATABASE: 'fluvo_image_check',
    });
  });
});
