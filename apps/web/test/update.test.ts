import { describe, expect, it } from 'vitest';
import { compareVersions, updateDecision } from '../src/update';

const m = (over = {}) => ({ version: '1.2.0', apk: 'https://x/y.apk', minSupported: '1.0.0', ...over });

describe('compareVersions', () => {
  it('orders numerically, not as text', () => {
    expect(compareVersions('1.10.0', '1.9.9')).toBe(1);
    expect(compareVersions('1.2', '1.2.0')).toBe(0);
    expect(compareVersions('0.9.9', '1.0.0')).toBe(-1);
  });
});

describe('updateDecision', () => {
  it('shows nothing before an APK is published', () => {
    expect(updateDecision('1.0.0', { version: null, apk: null })).toBe('none');
    expect(updateDecision('1.0.0', m({ apk: null }))).toBe('none');
  });
  it('shows nothing when up to date or ahead', () => {
    expect(updateDecision('1.2.0', m())).toBe('none');
    expect(updateDecision('2.0.0', m())).toBe('none');
  });
  it('offers an optional update when behind', () => {
    expect(updateDecision('1.1.0', m())).toBe('optional');
  });
  it('remembers a dismissed version but not a newer one', () => {
    expect(updateDecision('1.1.0', m(), '1.2.0')).toBe('none');
    expect(updateDecision('1.1.0', m({ version: '1.3.0' }), '1.2.0')).toBe('optional');
  });
  it('forces the update below minSupported, even if dismissed', () => {
    expect(updateDecision('0.9.0', m(), '1.2.0')).toBe('required');
  });
});
