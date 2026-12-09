import { randomInt } from 'node:crypto';

/** Crockford base32 alphabet (no I, L, O, U). */
export const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function randomCrockford(length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) out += CROCKFORD[randomInt(CROCKFORD.length)];
  return out;
}

/** Codes are matched case-insensitively, ignoring spaces and dashes. */
export function normalizeCode(raw: string): string {
  return raw.toUpperCase().replace(/[\s\-_]/g, '');
}

/**
 * Crockford decoding is forgiving: O→0, I/L→1. Applied on top of normalizeCode for
 * recovery keys, which are always pure Crockford.
 */
export function normalizeCrockford(raw: string): string {
  return normalizeCode(raw).replace(/O/g, '0').replace(/[IL]/g, '1');
}

/** Readable prefix from a share name: "Salad bar Niš" → "SALAD". */
export function codePrefix(name: string): string {
  const ascii = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[đĐ]/g, 'D')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  return (ascii.slice(0, 5) || 'FIFTI').padEnd(3, 'X');
}

/** e.g. SALAD-7K2QXM. Six random chars ≈ 1 billion combinations per prefix. */
export function generateJoinCode(shareName: string): string {
  return `${codePrefix(shareName)}-${randomCrockford(6)}`;
}

export function generateReconnectCode(): string {
  return `RC-${randomCrockford(4)}-${randomCrockford(4)}`;
}

/** XXXX-XXXX-XXXX in Crockford base32 (60 bits). */
export function generateRecoveryKey(): string {
  return [randomCrockford(4), randomCrockford(4), randomCrockford(4)].join('-');
}
