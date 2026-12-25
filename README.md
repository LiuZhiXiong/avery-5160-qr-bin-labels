# avery-5160-qr-bin-labels

Millimeter-calibrated Node.js CLI and pure ESM library that turns any CSV of storage bins into crisp, print-ready **PDF QR code labels** for **Avery 5160 (30-up US Letter)** sheets and **4×6 direct thermal** printers (Rollo, Zebra, DYMO 4XL).

> **Browser UI + Camera Scanner:** Prefer to generate calibrated Avery 5160 / 4×6 thermal QR bin labels and scan bins offline with your phone camera without running Node? Try **[OnceBins](https://oncebins.xiaomidi.fun/qr-code-inventory-labels)** (free for up to 100 items, zero signup, runs 100% locally in IndexedDB).

## Why This Exists

- **Zero subscriptions, 100% offline**: Runs locally on your machine with plain CSV files—no accounts, no cloud uploads, no SaaS lock-in.
- **Exact millimeter geometry**: Uses true PostScript point math (`72 pt / 25.4 mm`) matched to physical Avery 5160 die-cut specs (`66.675 × 25.4 mm`, `3 × 10` grid) and `4×6` thermal stock (`101.6 × 152.4 mm`).
- **Printer drift calibration**: Built-in `--calibration-sheet`, `--show-guides`, and millimeter `--offset-x-mm` / `--offset-y-mm` shifts let you dial in any laser, inkjet, or thermal printer in one plain-paper test print.
- **Reuse partial Avery 5160 sheets**: Pass `--start-cell <1-30>` to begin printing at the next unused sticker instead of throwing away half-used sheets.
- **Minimal dependencies**: Pure ESM (Node 18+), only `pdf-lib` and `qrcode` at runtime, plus a zero-dependency RFC-4180 CSV parser.

## Installation

```bash
npm install -g avery-5160-qr-bin-labels
```

Or run directly in a project / clone:

```bash
npm install
npx qr-bin-labels --help
```

## Quick Start

### 1. Avery 5160 (30-up US Letter)

```bash
qr-bin-labels -i examples/bins.csv -o bin-labels-5160.pdf
```

Start on sticker `#8` of a partially used Avery 5160 sheet with fine millimeter alignment:

```bash
qr-bin-labels -i examples/bins.csv \
  --start-cell 8 \
  --offset-x-mm 1.2 \
  --offset-y-mm -0.5 \
  -o bin-labels-partial.pdf
```

### 2. 4×6 Thermal Labels (Rollo / Zebra / DYMO 4XL)

```bash
qr-bin-labels -i examples/bins.csv -f thermal4x6 -o bin-labels-4x6.pdf
```

### 3. Generate a Print Calibration Sheet

```bash
# Avery 5160 calibration sheet
qr-bin-labels --calibration-sheet -f avery5160 -o calibration-5160.pdf

# 4x6 thermal calibration sheet
qr-bin-labels --calibration-sheet -f thermal4x6 -o calibration-4x6.pdf
```

## CLI Options

| Flag | Default | Description |
| --- | --- | --- |
| `-i, --input <file>` | — | Path to input CSV file (required unless `--calibration-sheet` is set) |
| `-o, --output <file>` | `bin-labels.pdf` | Path to output PDF file |
| `-f, --format <avery5160\|thermal4x6>` | `avery5160` | Label geometry preset (`avery5160` = 30-up US Letter, `thermal4x6` = 4×6 thermal) |
| `--offset-x-mm <mm>` | `0` | Horizontal print calibration offset in mm (positive shifts labels **right**) |
| `--offset-y-mm <mm>` | `0` | Vertical print calibration offset in mm (positive shifts labels **down**) |
| `--start-cell <1-30>` | `1` | 1-indexed row-major starting cell on the first Avery 5160 sheet |
| `--qr-ec <L\|M\|Q\|H>` | `M` | QR code error correction level (`L`=7%, `M`=15%, `Q`=25%, `H`=30%) |
| `--show-guides` | `false` | Draw faint light-gray label boundary boxes for plain-paper alignment checks |
| `--calibration-sheet` | `false` | Generate a 1-page print calibration sheet with crosshairs, cell indices, and mm rulers |
| `-h, --help` | — | Print CLI help text |
| `-v, --version` | — | Print package version |

## CSV Format Specification

The built-in RFC-4180 parser supports UTF-8 BOM, CRLF/LF line endings, quoted fields with embedded commas and `""` escaped quotes, and skips blank lines. Headers are matched **case-insensitively** using flexible aliases:

| Canonical Field | Accepted Header Aliases | Required | Notes |
| --- | --- | --- | --- |
| `id` | `id`, `bin_id`, `code`, `bin` | `id` or `title` | Bold bin code shown at the top of the label |
| `title` | `title`, `name`, `label` | `id` or `title` | Human-readable bin title (auto-wrapped, never overflows) |
| `location` | `location`, `shelf`, `zone`, `room` | Optional | Storage aisle/shelf/room tag |
| `items` | `items`, `contents`, `description`, `notes` | Optional | Wrapped summary of bin contents |
| `qr` | `qr`, `url`, `payload` | Optional | Exact QR code payload (defaults to `id`, or `title` if `id` is blank) |
| `copies` | `copies` | Optional | Positive integer (default `1`); repeats that bin label `copies` times (great for labeling front & side of a tote) |

### Sample CSV

```csv
id,title,location,items,qr,copies
GAR-01,Camping Gear,Garage - Rack A,"3-person tent, sleeping bags, headlamps, camp stove",BIN:GAR-01,2
ATT-01,Winter Holiday Decor,Attic - Zone B,"LED string lights, tree skirt, shatterproof ornaments",BIN:ATT-01,2
WKS-01,Power Tool Accessories,Workshop - Bench 1,"1/4-inch hex bits, spade bits, sanding discs",BIN:WKS-01,1
```

See [examples/bins.csv](./examples/bins.csv) for a complete 12-bin dataset.

## Programmatic ESM Usage

```js
import { readFile, writeFile } from 'node:fs/promises';
import {
  parseBinsCsv,
  generateLabelsPdf,
  generateCalibrationSheetPdf,
} from 'avery-5160-qr-bin-labels';

const csv = await readFile('./examples/bins.csv', 'utf8');
const bins = parseBinsCsv(csv);

const { pdfBytes, pageCount, labelCount } = await generateLabelsPdf(bins, {
  format: 'avery5160',
  startCell: 1,
  offsetXmm: 0.5,
  offsetYmm: -0.5,
  qrErrorCorrection: 'M',
  showGuides: false,
});

await writeFile('./bin-labels.pdf', pdfBytes);
console.log(`Generated ${labelCount} labels on ${pageCount} page(s).`);

// Or create a 1-page calibration sheet
const cal = await generateCalibrationSheetPdf({ format: 'avery5160' });
await writeFile('./calibration.pdf', cal.pdfBytes);
```

## Print Calibration Instructions

Every printer feeds paper slightly differently. Follow this 60-second calibration workflow before printing on sticky label sheets:

1. **Always print at `100%` / `Actual Size`** — explicitly disable **"Fit to Page"**, **"Shrink to Fit"**, or browser auto-scaling in your PDF viewer's print dialog.
2. **Generate a calibration sheet** (or print your real labels with `--show-guides` on plain paper):
   ```bash
   qr-bin-labels --calibration-sheet -f avery5160 -o calibration.pdf
   ```
3. **Check scale with a ruler**: Measure the `50 mm` scale bar printed on the calibration sheet. If it does not measure exactly `50 mm`, your print dialog is still scaling the page.
4. **Window backlight check**: Place the printed plain-paper sheet directly behind a blank Avery 5160 label sheet and hold both up to a bright window or lamp.
5. **Dial in exact millimeter offsets**:
   - Printed outlines are too far **LEFT**? Increase `--offset-x-mm` (e.g., `--offset-x-mm 1.5`).
   - Printed outlines are too far **RIGHT**? Use a negative `--offset-x-mm` (e.g., `--offset-x-mm -1.0`).
   - Printed outlines are too **HIGH**? Increase `--offset-y-mm` (e.g., `--offset-y-mm 1.0`).
   - Printed outlines are too **LOW**? Use a negative `--offset-y-mm` (e.g., `--offset-y-mm -1.5`).
6. Re-print `--calibration-sheet` with your offsets until the boxes align squarely inside the die-cut stickers, then reuse those exact `--offset-x-mm` and `--offset-y-mm` flags for all future label batches.

### Reference Sheet Geometry

- **Avery 5160 (`avery5160`)**: US Letter `215.9 × 279.4 mm` (`612 × 792 pt`), `3 × 10` grid (`30` labels/page), label `66.675 × 25.4 mm` (`189 × 72 pt`), top margin `12.7 mm` (`36 pt`), left margin `4.7625 mm` (`13.5 pt`), horizontal gutter `3.175 mm` (`9 pt`, pitch `69.85 mm`), vertical gutter `0 mm` (pitch `25.4 mm`).
- **4×6 Thermal (`thermal4x6`)**: `101.6 × 152.4 mm` (`288 × 432 pt`), `1` label/page, `4 mm` safe print margin all around.

## License

[MIT](./LICENSE) © 2026

## Need mobile QR scanning, stock counts & low-stock alerts offline?

If you want to scan the QR labels you print with your phone camera, track exact bin stock counts, and get offline low-stock alerts without paying a monthly SaaS fee, check out **[OnceBins](https://oncebins.xiaomidi.fun/qr-code-inventory-labels?utm_source=github&utm_medium=oss_companion&utm_campaign=qr_bin_labels)** — **100 items free, $39 once, offline** (mobile QR scanning, bin stock counts, low-stock alerts, no monthly subscription).
