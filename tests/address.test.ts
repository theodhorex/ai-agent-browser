import { test } from 'node:test';
import assert from 'node:assert/strict';
import { humanAddress } from '../src/address.ts';

test('alamat tab manusia menerima URL, lokal, dan pencarian tanpa membuka skema berbahaya', () => {
  assert.equal(humanAddress('https://example.com/a?b=1'), 'https://example.com/a?b=1');
  assert.equal(humanAddress('http://localhost:3000/x'), 'http://localhost:3000/x');
  assert.equal(humanAddress('localhost:3000/x'), 'http://localhost:3000/x');
  assert.equal(humanAddress('127.0.0.1:8080'), 'http://127.0.0.1:8080/');
  assert.equal(humanAddress('example.com/path'), 'https://example.com/path');
  assert.equal(humanAddress('resep rendang'), 'https://duckduckgo.com/?q=resep%20rendang');
  for (const raw of ['file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,hi'])
    assert.throws(() => humanAddress(raw), { code: 'DENIED' });
  for (const raw of ['', '   ', 'a'.repeat(1501), 'https://example.com/a\nb'])
    assert.throws(() => humanAddress(raw), { code: 'INVALID' });
});
