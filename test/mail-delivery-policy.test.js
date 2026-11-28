import test from 'node:test';
import assert from 'node:assert/strict';
import { hasAmbiguousDelivery, isPreDeliveryTransportError, smtpErrorDetails } from '../src/mail-delivery-policy.js';

test('recognizes TLS setup disconnects as safe to retry before delivery', () => {
  const error = Object.assign(new Error('Client network socket disconnected before secure TLS connection was established'), {
    code: 'ECONNRESET',
  });
  assert.equal(isPreDeliveryTransportError(error), true);
  assert.equal(hasAmbiguousDelivery(error), false);
});

test('retries only connection, greeting, and TLS upgrade timeouts', () => {
  assert.equal(isPreDeliveryTransportError({ code: 'ETIMEDOUT', timeoutType: 'CONNECT_TIMEOUT' }), true);
  assert.equal(isPreDeliveryTransportError({ code: 'ETIMEDOUT', timeoutType: 'GREETING_TIMEOUT' }), true);
  assert.equal(isPreDeliveryTransportError({ code: 'ETIMEDOUT', timeoutType: 'UPGRADE_TIMEOUT' }), true);
  assert.equal(isPreDeliveryTransportError({ code: 'ETIMEDOUT', timeoutType: 'SOCKET_TIMEOUT' }), false);
});

test('flags an unexpected socket close without an SMTP reply as ambiguous delivery', () => {
  const error = Object.assign(new Error('Unexpected socket close'), { code: 'ECONNECTION' });
  assert.equal(isPreDeliveryTransportError(error), false);
  assert.equal(hasAmbiguousDelivery(error), true);
  assert.equal(hasAmbiguousDelivery(Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' })), true);
});

test('does not treat an explicit SMTP rejection as ambiguous delivery', () => {
  assert.equal(hasAmbiguousDelivery({ code: 'ECONNECTION', responseCode: 421, message: 'Service unavailable' }), false);
});

test('captures SMTP diagnostic fields without exposing message contents', () => {
  assert.deepEqual(smtpErrorDetails({ code: 'ETLS', command: 'CONN', timeoutType: 'UPGRADE_TIMEOUT' }), {
    code: 'ETLS', originalCode: null, command: 'CONN', responseCode: null, timeoutType: 'UPGRADE_TIMEOUT',
  });
});
