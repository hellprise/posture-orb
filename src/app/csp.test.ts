import { describe, expect, it } from 'vitest';
import conf from '../../src-tauri/tauri.conf.json';

type Policy = Record<string, string>;
const { csp, devCsp } = conf.app.security as unknown as { csp?: Policy; devCsp?: Policy };

/** Every source that names a host or a scheme with a host: not a keyword, not a bare scheme. */
const hosts = (policy: Policy) =>
  Object.values(policy)
    .flatMap((v) => v.split(/\s+/))
    .filter((s) => s !== '' && !/^'[^']*'$/.test(s) && !/^[a-z][a-z0-9+.-]*:$/.test(s));

describe('the content security policy', () => {
  it('exists for builds and for development', () => {
    expect(csp).toBeDefined();
    expect(devCsp).toBeDefined();
  });

  it.each([
    ['csp', csp, ['http://ipc.localhost']],
    ['devCsp', devCsp, ['http://ipc.localhost', 'ws://localhost:1420']],
  ])('%s keeps the page to itself', (_name, policy, allowed) => {
    expect(policy).toMatchObject({ 'default-src': "'self'", 'form-action': "'none'", 'base-uri': "'self'" });
    const all = Object.values(policy!).join(' ');
    expect(all).not.toContain("'unsafe-eval'");
    expect(all).not.toContain('*');
    expect(hosts(policy!).filter((h) => !allowed.includes(h))).toEqual([]);
  });
});
