import { parseCsv } from './csv';

describe('parseCsv', () => {
  it('parses quotes, escaped quotes and CRLF', () => {
    expect(parseCsv('name,price\r\n"Cezar, velika",890\r\n"Kaže ""da""",1.250,00\n')).toEqual([
      ['name', 'price'],
      ['Cezar, velika', '890'],
      ['Kaže "da"', '1.250', '00'],
    ]);
  });

  it('detects semicolon delimiters (Excel in Serbian locale)', () => {
    expect(parseCsv('naziv;cena\nCezar;1.250,00\n\n')).toEqual([
      ['naziv', 'cena'],
      ['Cezar', '1.250,00'],
    ]);
  });

  it('strips a BOM', () => expect(parseCsv('\uFEFFname\nA')).toEqual([['name'], ['A']]));
});
