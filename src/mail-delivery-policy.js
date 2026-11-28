const CONNECT_TIMEOUTS = new Set(['CONNECT_TIMEOUT', 'GREETING_TIMEOUT', 'UPGRADE_TIMEOUT']);
const SOCKET_CODES = new Set(['ECONNECTION', 'ESOCKET', 'ETLS']);

// Retry only failures known to occur before any message content can be accepted by the SMTP server.
export function isPreDeliveryTransportError(error) {
  const message = String(error?.message ?? error ?? '');
  if (/disconnected before secure TLS connection was established/i.test(message)) return true;
  if (error?.code === 'ETIMEDOUT' && CONNECT_TIMEOUTS.has(error.timeoutType)) return true;
  return error?.code === 'ETLS' && error?.command === 'CONN';
}

// If the socket vanished without an SMTP reply, the server may have accepted the message
// even though the client never received confirmation. Require a human to check Sent first.
export function hasAmbiguousDelivery(error) {
  if (isPreDeliveryTransportError(error) || error?.responseCode) return false;
  const message = String(error?.message ?? error ?? '');
  return SOCKET_CODES.has(error?.code)
    || ['ECONNRESET', 'EPIPE'].includes(error?.code)
    || ['ECONNRESET', 'EPIPE'].includes(error?.originalCode)
    || /unexpected socket close|socket.*disconnected|connection closed unexpectedly|ECONNRESET|EPIPE/i.test(message);
}

export function smtpErrorDetails(error) {
  return {
    code: error?.code ?? null,
    originalCode: error?.originalCode ?? null,
    command: error?.command ?? null,
    responseCode: error?.responseCode ?? null,
    timeoutType: error?.timeoutType ?? null,
  };
}
