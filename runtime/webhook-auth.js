'use strict';
const crypto = require('node:crypto');
const hash = value => crypto.createHash('sha256').update(String(value || '')).digest();
function authorized(req, secret, allowPrivate = false) {
  if (allowPrivate) {
    const remote = String(req.socket?.remoteAddress || '');
    if (/^(::ffff:)?(127\.0\.0\.1|172\.(1[6-9]|2\d|3[01])\.|10\.|192\.168\.)/.test(remote) || remote === '::1') return true;
  }
  return !!secret && crypto.timingSafeEqual(hash(req.headers?.['x-tuxtech-webhook-key']), hash(secret));
}
module.exports = {authorized};
