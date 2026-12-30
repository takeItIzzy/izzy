import crypto from 'node:crypto';

export function newShortId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
}
