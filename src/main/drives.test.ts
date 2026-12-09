import assert from 'node:assert/strict';
import { test } from 'node:test';
import { unavailableDrive } from './drives.ts';

const only = (...roots: string[]) => (path: string) => roots.includes(path);

test('a drive letter this process cannot see is reported', () => {
  assert.equal(unavailableDrive('Z:\\Recordings\\2026', 'win32', only('C:\\')), 'Z:');
  assert.equal(unavailableDrive('z:/Recordings', 'win32', only('C:\\')), 'Z:');
  assert.equal(unavailableDrive('Z:', 'win32', only('C:\\')), 'Z:');
});

test('drives that exist, other paths and other systems are left alone', () => {
  assert.equal(unavailableDrive('Z:\\Recordings', 'win32', only('C:\\', 'Z:\\')), null);
  assert.equal(unavailableDrive('\\\\nas\\recordings', 'win32', only()), null);
  assert.equal(unavailableDrive('Recordings\\2026', 'win32', only()), null);
  assert.equal(unavailableDrive('Z:\\Recordings', 'linux', only()), null);
  assert.equal(unavailableDrive('/home/user/Z:/x', 'win32', only()), null);
});
