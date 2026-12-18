#!/usr/bin/env node

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  generateCalibrationSheetPdf,
  generateLabelsPdf,
  parseBinsCsv,
} from '../src/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const pkg = JSON.parse(readFileSync(resolve(__dirname, '../package.json'), 'utf8'));

const HELP_TEXT = `avery-5160-qr-bin-labels v${pkg.version}
Generate millimeter-calibrated QR code storage bin labels as print-ready PDFs.

Usage:
  qr-bin-labels -i bins.csv -o labels.pdf [options]
  qr-bin-labels --calibration-sheet -f avery5160 -o calibration.pdf [options]

Options:
  -i, --input <file>               Path to input CSV (required unless --calibration-sheet)
  -o, --output <file>              Path to output PDF (default: bin-labels.pdf)
  -f, --format <avery5160|thermal4x6>
                                   Label format (default: avery5160)
      --offset-x-mm <mm>           Horizontal print offset in mm (default: 0, positive = right)
      --offset-y-mm <mm>           Vertical print offset in mm (default: 0, positive = down)
      --start-cell <1-30>          Starting cell on first Avery 5160 sheet (default: 1)
      --qr-ec <L|M|Q|H>            QR error correction level (default: M)
      --show-guides                Draw faint label boundary guides for test printing
      --calibration-sheet          Generate a 1-page print calibration sheet instead of CSV labels
  -h, --help                       Show this help message
  -v, --version                    Show version number

Examples:
  qr-bin-labels -i examples/bins.csv -o labels-5160.pdf
  qr-bin-labels -i examples/bins.csv -f thermal4x6 -o labels-4x6.pdf
  qr-bin-labels -i examples/bins.csv --start-cell 7 --offset-x-mm 1.5 --offset-y-mm -0.8 -o partial.pdf
  qr-bin-labels --calibration-sheet -f avery5160 -o calibration-5160.pdf
`;

function parseNumberFlag(flagName, rawValue) {
  if (rawValue === undefined || rawValue.trim() === '') {
    throw new Error(`Missing value for ${flagName}`);
  }
  const num = Number(rawValue);
  if (!Number.isFinite(num)) {
    throw new Error(`Invalid numeric value for ${flagName}: "${rawValue}"`);
  }
  return num;
}

function parseIntFlag(flagName, rawValue) {
  if (rawValue === undefined || !/^-?\d+$/.test(rawValue.trim())) {
    throw new Error(`Invalid integer value for ${flagName}: "${rawValue ?? ''}"`);
  }
  return Number.parseInt(rawValue.trim(), 10);
}

/**
 * Parse CLI argv into structured options.
 * Supports `--flag value`, `--flag=value`, and negative numeric values like `--offset-x-mm -1.5`.
 * @param {string[]} argv
 */
export function parseCliArgs(argv) {
  const options = {
    input: null,
    output: 'bin-labels.pdf',
    format: 'avery5160',
    offsetXmm: 0,
    offsetYmm: 0,
    startCell: 1,
    qrErrorCorrection: 'M',
    showGuides: false,
    calibrationSheet: false,
    help: false,
    version: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    let flag = arg;
    let inlineValue;

    if (arg.startsWith('--') && arg.includes('=')) {
      const eqIdx = arg.indexOf('=');
      flag = arg.slice(0, eqIdx);
      inlineValue = arg.slice(eqIdx + 1);
    }

    const takeValue = () => {
      if (inlineValue !== undefined) {
        return inlineValue;
      }
      if (i + 1 >= argv.length) {
        throw new Error(`Missing value for ${flag}`);
      }
      i += 1;
      return argv[i];
    };

    switch (flag) {
      case '-h':
      case '--help':
        options.help = true;
        break;
      case '-v':
      case '--version':
        options.version = true;
        break;
      case '-i':
      case '--input':
        options.input = takeValue();
        break;
      case '-o':
      case '--output':
        options.output = takeValue();
        break;
      case '-f':
      case '--format':
        options.format = takeValue();
        break;
      case '--offset-x-mm':
        options.offsetXmm = parseNumberFlag(flag, takeValue());
        break;
      case '--offset-y-mm':
        options.offsetYmm = parseNumberFlag(flag, takeValue());
        break;
      case '--start-cell':
        options.startCell = parseIntFlag(flag, takeValue());
        break;
      case '--qr-ec':
        options.qrErrorCorrection = takeValue();
        break;
      case '--show-guides':
        options.showGuides = true;
        break;
      case '--calibration-sheet':
        options.calibrationSheet = true;
        break;
      default:
        throw new Error(`Unknown argument: "${arg}". Run with --help to see supported options.`);
    }
  }

  return options;
}

/**
 * Execute the CLI with the provided arguments.
 * @param {string[]} argv
 */
export async function runCli(argv = process.argv.slice(2)) {
  const options = parseCliArgs(argv);

  if (options.help) {
    process.stdout.write(HELP_TEXT);
    return 0;
  }

  if (options.version) {
    process.stdout.write(`${pkg.version}\n`);
    return 0;
  }

  if (!options.calibrationSheet && !options.input) {
    throw new Error('Missing required option: -i, --input <file> (or pass --calibration-sheet)');
  }

  let result;
  if (options.calibrationSheet) {
    result = await generateCalibrationSheetPdf({
      format: options.format,
      offsetXmm: options.offsetXmm,
      offsetYmm: options.offsetYmm,
    });
  } else {
    const csvBuffer = await readFile(resolve(options.input));
    const bins = parseBinsCsv(csvBuffer);
    result = await generateLabelsPdf(bins, {
      format: options.format,
      offsetXmm: options.offsetXmm,
      offsetYmm: options.offsetYmm,
      startCell: options.startCell,
      qrErrorCorrection: options.qrErrorCorrection,
      showGuides: options.showGuides,
    });
  }

  const outputPath = resolve(options.output);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, result.pdfBytes);

  const kind = options.calibrationSheet ? 'calibration sheet' : `${result.labelCount} label(s)`;
  const offsetSummary =
    options.offsetXmm !== 0 || options.offsetYmm !== 0
      ? ` (offset X: ${options.offsetXmm} mm, Y: ${options.offsetYmm} mm)`
      : '';
  process.stdout.write(
    `Wrote ${kind} across ${result.pageCount} page(s) [${result.format}] to ${outputPath}${offsetSummary}\n`
  );
  return 0;
}

const isDirectExecution = (() => {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(__filename);
  } catch {
    return resolve(process.argv[1]) === __filename;
  }
})();

if (isDirectExecution) {
  runCli(process.argv.slice(2)).catch((err) => {
    process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  });
}
