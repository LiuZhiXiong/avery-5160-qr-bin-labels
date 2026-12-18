import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { expandBinCopies, parseBinsCsv, parseCsvRows } from '../src/csv.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const exampleCsvPath = resolve(__dirname, '../examples/bins.csv');

describe('RFC-4180 CSV parser & bin normalization', () => {
  it('parses UTF-8 BOM, CRLF/LF, quoted commas, escaped quotes, and skips blank lines', () => {
    const raw =
      '\uFEFFid,title,items\r\n' +
      'BIN-01,"Holiday ""Winter"" Decor","Lights, ornaments, ""star"" topper"\r\n' +
      '\r\n' +
      'BIN-02,"Multi-line\nTitle","Tape, scissors"\n' +
      '   \n';

    const rows = parseCsvRows(raw);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toEqual(['id', 'title', 'items']);
    expect(rows[1]).toEqual([
      'BIN-01',
      'Holiday "Winter" Decor',
      'Lights, ornaments, "star" topper',
    ]);
    expect(rows[2]).toEqual(['BIN-02', 'Multi-line\nTitle', 'Tape, scissors']);
  });

  it('maps case-insensitive header aliases and defaults QR payload to id or title', () => {
    const csv = [
      'Bin_ID,Name,Shelf,Contents,Copies',
      'GAR-09,Paint Supplies,Garage East,"Rollers, brushes, drop cloth",2',
      ',Loose Hardware,Workshop,"Bolts, nuts",1',
    ].join('\n');

    const bins = parseBinsCsv(csv);
    expect(bins).toEqual([
      {
        id: 'GAR-09',
        title: 'Paint Supplies',
        location: 'Garage East',
        items: 'Rollers, brushes, drop cloth',
        qr: 'GAR-09',
        copies: 2,
      },
      {
        id: '',
        title: 'Loose Hardware',
        location: 'Workshop',
        items: 'Bolts, nuts',
        qr: 'Loose Hardware',
        copies: 1,
      },
    ]);

    const expanded = expandBinCopies(bins);
    expect(expanded).toHaveLength(3);
    expect(expanded[0].id).toBe('GAR-09');
    expect(expanded[1].id).toBe('GAR-09');
    expect(expanded[2].title).toBe('Loose Hardware');
  });

  it('supports alternate aliases code/label/zone/notes/url', () => {
    const csv = [
      'CODE,LABEL,ZONE,NOTES,URL',
      'A-12,Audio Cables,Studio,"XLR, TRS, power cords",https://example.local/bin/A-12',
    ].join('\n');

    const bins = parseBinsCsv(csv);
    expect(bins[0]).toEqual({
      id: 'A-12',
      title: 'Audio Cables',
      location: 'Studio',
      items: 'XLR, TRS, power cords',
      qr: 'https://example.local/bin/A-12',
      copies: 1,
    });
  });

  it('parses examples/bins.csv cleanly and respects copies', async () => {
    const csvBytes = await readFile(exampleCsvPath);
    const bins = parseBinsCsv(csvBytes);
    expect(bins).toHaveLength(12);
    expect(bins[0].id).toBe('GAR-01');
    expect(bins[0].copies).toBe(2);
    expect(bins[0].items).toContain('3-person tent, sleeping bags');

    const expanded = expandBinCopies(bins);
    expect(expanded).toHaveLength(15);
  });

  it('throws clear validation errors on empty, malformed, or invalid CSVs', () => {
    expect(() => parseBinsCsv('')).toThrow(/CSV is empty/);
    expect(() => parseBinsCsv('id,title\n')).toThrow(/no bin records/);
    expect(() => parseBinsCsv('location,items\nGarage,Tools\n')).toThrow(/must include an "id"/);
    expect(() => parseBinsCsv('id,title,location\n,,Garage\n')).toThrow(/row 2 is missing required/);
    expect(() => parseBinsCsv('id,title,copies\nB1,Tools,0\n')).toThrow(/invalid "copies"/);
    expect(() => parseBinsCsv('id,title,copies\nB1,Tools,abc\n')).toThrow(/invalid "copies"/);
    expect(() => parseCsvRows('id,title\nB1,"unterminated')).toThrow(/unterminated quoted field/);
  });
});
