import test from 'node:test';
import assert from 'node:assert/strict';
import { auditLockfile } from '../src/index.js';

test('audits direct lockfile dependencies for lookalikes and deprecated metadata', () => {
  const result = auditLockfile({ packages: {
    'node_modules/axois': { version: '1.0.0', deprecated: 'use axios' },
    'node_modules/express': { version: '4.0.0', deprecated: true },
  } });

  assert.equal(result.ok, false);
  assert.deepEqual(result.findings.map(({ code, package: name }) => [code, name]), [
    ['dependency-lookalike', 'axois'],
    ['deprecated-package', 'axois'],
    ['deprecated-package', 'express'],
  ]);
});

test('rejects malformed direct package metadata instead of reporting a clean audit', () => {
  for (const metadata of [null, [], 'invalid']) {
    assert.throws(
      () => auditLockfile({ packages: { 'node_modules/axois': metadata } }),
      /package metadata for node_modules/,
    );
  }
});

test('ignores nested node_modules entries', () => {
  const result = auditLockfile({ packages: {
    'node_modules/parent/node_modules/axois': { version: '1.0.0', deprecated: true },
  } });
  assert.deepEqual(result.findings, []);
});

test('rejects malformed lockfile root and packages shape', () => {
  assert.throws(() => auditLockfile(null), /root must be a JSON object/);
  assert.throws(() => auditLockfile({ packages: [] }), /packages must be a JSON object/);
});
