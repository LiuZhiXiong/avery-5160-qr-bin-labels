import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';

const execFileAsync = promisify(execFile);
const __dirname = dirname(fileURLToPath(import.meta.url));
const binPath = resolve(__dirname, '../bin/avery-5160-qr-bin-labels.js');
const exampleCsv = resolve(__dirname, '../examples/bins.csv');

const tempDirs = [];

async function makeTempDir() {
  const dir = await mkdtemp(join(tmpdir(), 'qr-bin-labels-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    await rm(dir, { recursive: true, force: true });
  }
});

describe('CLI end-to-end execution', () => {
  it('prints help and version cleanly', async () => {
    const help = await execFileAsync(process.execPath, [binPath, '--help']);
    expect(help.stdout).toContain('avery-5160-qr-bin-labels');
    expect(help.stdout).toContain('--offset-x-mm');
    expect(help.stdout).toContain('--calibration-sheet');

    const version = await execFileAsync(process.execPath, [binPath, '--version']);
    expect(version.stdout.trim()).toBe('1.0.0');
  });

  it('writes valid Avery 5160 PDF with negative offsets, start-cell, and guides', async () => {
    const dir = await makeTempDir();
    const outPdf = join(dir, 'avery5160.pdf');

    const { stdout } = await execFileAsync(process.execPath, [
      binPath,
      '-i',
      exampleCsv,
      '-o',
      outPdf,
      '-f',
      'avery5160',
      '--start-cell',
      '5',
      '--offset-x-mm',
      '-1.5',
      '--offset-y-mm',
      '2.25',
      '--qr-ec',
      'M',
      '--show-guides',
    ]);

    expect(stdout).toContain('15 label(s)');
    expect(stdout).toContain('1 page(s)');

    const bytes = await readFile(outPdf);
    expect(bytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getPage(0).getSize().width).toBeCloseTo(612, 2);
    expect(doc.getPage(0).getSize().height).toBeCloseTo(792, 2);
  });

  it('writes valid 4x6 thermal PDF from examples/bins.csv', async () => {
    const dir = await makeTempDir();
    const outPdf = join(dir, 'thermal4x6.pdf');

    const { stdout } = await execFileAsync(process.execPath, [
      binPath,
      '-i',
      exampleCsv,
      '-o',
      outPdf,
      '-f',
      'thermal4x6',
    ]);

    expect(stdout).toContain('15 label(s)');
    expect(stdout).toContain('15 page(s)');

    const bytes = await readFile(outPdf);
    expect(bytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(15);
    expect(doc.getPage(0).getSize().width).toBeCloseTo(288, 2);
    expect(doc.getPage(0).getSize().height).toBeCloseTo(432, 2);
  });

  it('writes valid calibration sheets for both formats without requiring --input', async () => {
    const dir = await makeTempDir();
    const cal5160 = join(dir, 'cal-5160.pdf');
    const cal4x6 = join(dir, 'cal-4x6.pdf');

    await execFileAsync(process.execPath, [
      binPath,
      '--calibration-sheet',
      '-f',
      'avery5160',
      '--offset-x-mm=0.5',
      '--offset-y-mm=-0.5',
      '-o',
      cal5160,
    ]);
    await execFileAsync(process.execPath, [
      binPath,
      '--calibration-sheet',
      '-f',
      'thermal4x6',
      '-o',
      cal4x6,
    ]);

    const bytes5160 = await readFile(cal5160);
    expect(bytes5160.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    const doc5160 = await PDFDocument.load(bytes5160);
    expect(doc5160.getPageCount()).toBe(1);
    expect(doc5160.getPage(0).getSize().width).toBeCloseTo(612, 2);

    const bytes4x6 = await readFile(cal4x6);
    expect(bytes4x6.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    const doc4x6 = await PDFDocument.load(bytes4x6);
    expect(doc4x6.getPageCount()).toBe(1);
    expect(doc4x6.getPage(0).getSize().width).toBeCloseTo(288, 2);
  });

  it('fails with exit code 1 and clear error message when --input is omitted', async () => {
    await expect(
      execFileAsync(process.execPath, [binPath, '-f', 'avery5160'])
    ).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('Missing required option: -i, --input'),
    });
  });
});
