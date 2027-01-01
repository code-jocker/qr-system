import crypto from 'node:crypto';

export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('hex');

export const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

const ORDER_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export function generateOrderNumber() {
  let suffix = '';
  for (let i = 0; i < 6; i += 1) suffix += ORDER_ALPHABET[crypto.randomInt(ORDER_ALPHABET.length)];
  return `ORD-${suffix}`;
}

export function generateQrCode() {
  return crypto.randomBytes(9).toString('base64url');
}

export function generatePublicToken() {
  return crypto.randomBytes(20).toString('hex');
}
