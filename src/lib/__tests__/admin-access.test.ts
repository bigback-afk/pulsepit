import { describe, it, expect, afterEach } from 'vitest';
import { isAdminTestMode, isStaffRole, isSuperadmin } from '@/lib/admin-access';

describe('administration role boundaries', () => {
  it('recognizes only administrator and superadministrator as staff', () => {
    expect(isStaffRole('admin')).toBe(true);
    expect(isStaffRole('superadmin')).toBe(true);
    expect(isStaffRole('user')).toBe(false);
    expect(isStaffRole(null)).toBe(false);
  });
  it('keeps superadmin privileges distinct', () => {
    expect(isSuperadmin('superadmin')).toBe(true);
    expect(isSuperadmin('admin')).toBe(false);
    expect(isSuperadmin('user')).toBe(false);
  });
  it('hard-disables test controls in production regardless of the environment flag', () => {
    const priorNode = process.env.NODE_ENV;
    const priorFlag = process.env.PULSEPIT_ADMIN_TEST_MODE;
    process.env.NODE_ENV = 'production';
    process.env.PULSEPIT_ADMIN_TEST_MODE = '1';
    expect(isAdminTestMode()).toBe(false);
    process.env.NODE_ENV = 'test';
    process.env.PULSEPIT_ADMIN_TEST_MODE = '1';
    expect(isAdminTestMode()).toBe(true);
    if (priorNode === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = priorNode;
    if (priorFlag === undefined) delete process.env.PULSEPIT_ADMIN_TEST_MODE; else process.env.PULSEPIT_ADMIN_TEST_MODE = priorFlag;
  });
});
