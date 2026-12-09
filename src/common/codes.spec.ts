import {
  CROCKFORD,
  codePrefix,
  generateJoinCode,
  generateReconnectCode,
  generateRecoveryKey,
  normalizeCode,
  normalizeCrockford,
} from './codes';

describe('codes', () => {
  it('normalizes case, spaces and dashes', () => {
    expect(normalizeCode('salad-7k2q')).toBe('SALAD7K2Q');
    expect(normalizeCode(' SALAD 7K2Q ')).toBe('SALAD7K2Q');
    expect(normalizeCode('sa_lad--7k2q')).toBe('SALAD7K2Q');
  });

  it('decodes ambiguous Crockford characters', () => {
    expect(normalizeCrockford('k7qf-2m9x-plod')).toBe('K7QF2M9XP10D');
  });

  it('builds readable prefixes from Serbian names', () => {
    expect(codePrefix('Salad bar Niš')).toBe('SALAD');
    expect(codePrefix('Đak')).toBe('DAK');
    expect(codePrefix('!!')).toBe('FIFTI');
    expect(codePrefix('Ab')).toBe('ABX');
  });

  it('generates well-formed codes', () => {
    expect(generateJoinCode('Teretana')).toMatch(/^TERET-[0-9A-Z]{6}$/);
    expect(generateReconnectCode()).toMatch(/^RC-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    const key = generateRecoveryKey();
    expect(key).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    for (const ch of key.replace(/-/g, '')) expect(CROCKFORD).toContain(ch);
  });

  it('recovery keys survive normalization unchanged', () => {
    const key = generateRecoveryKey();
    expect(normalizeCrockford(key.toLowerCase())).toBe(key.replace(/-/g, ''));
  });
});
