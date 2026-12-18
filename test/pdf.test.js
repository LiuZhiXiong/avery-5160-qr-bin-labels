import { describe, expect, it } from 'vitest';
import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib';
import {
  generateCalibrationSheetPdf,
  generateLabelsPdf,
  sanitizeWinAnsi,
  wrapText,
} from '../src/pdf.js';

function countEmbeddedImagesOnPage(pdfDoc, pageIndex) {
  const page = pdfDoc.getPage(pageIndex);
  const resources = page.node.Resources();
  const xObjects = resources?.lookup(PDFName.of('XObject'));
  if (!xObjects || typeof xObjects.entries !== 'function') {
    return 0;
  }

  let imageCount = 0;
  for (const [, ref] of xObjects.entries()) {
    const obj = pdfDoc.context.lookup(ref);
    const subtype = obj?.dict?.lookup(PDFName.of('Subtype'));
    if (subtype === PDFName.of('Image')) {
      imageCount += 1;
    }
  }
  return imageCount;
}

describe('PDF generation & text safety', () => {
  it('sanitizes typographic punctuation to ASCII and safely falls back for non-WinAnsi glyphs', () => {
    const dirty = '“Bob’s — Workshop”\u00A0• 4–6mm… 📦 收纳箱 → Shelf';
    const clean = sanitizeWinAnsi(dirty);
    expect(clean).toContain('"Bob\'s - Workshop"');
    expect(clean).toContain('4-6mm...');
    expect(clean).toContain('-> Shelf');
    expect(clean).not.toContain('📦');
    expect(clean).not.toContain('收');
  });

  it('wraps text and truncates overflow without exceeding maxWidth', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const maxWidth = 80;
    const fontSize = 8;

    const lines = wrapText(
      'SuperLongUnbrokenIdentifier1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ plus several extra words that should truncate cleanly',
      font,
      fontSize,
      maxWidth,
      2
    );

    expect(lines).toHaveLength(2);
    expect(lines[1].endsWith('...')).toBe(true);
    for (const line of lines) {
      expect(font.widthOfTextAtSize(line, fontSize)).toBeLessThanOrEqual(maxWidth + 0.01);
    }
  });

  it('generates valid Avery 5160 PDF with exact US Letter size, startCell, and multi-page pagination', async () => {
    const bins = Array.from({ length: 35 }, (_, idx) => ({
      id: `BIN-${String(idx + 1).padStart(2, '0')}`,
      title: `Storage Tote #${idx + 1} — “Garage”`,
      location: `Rack ${Math.floor(idx / 5) + 1}`,
      items: 'Flashlights, batteries, paracord, tarps, bungee cords, gloves, tape',
      qr: `BIN-${String(idx + 1).padStart(2, '0')}`,
      copies: 1,
    }));

    const result = await generateLabelsPdf(bins, {
      format: 'avery5160',
      startCell: 28,
      offsetXmm: 1.2,
      offsetYmm: -0.8,
      qrErrorCorrection: 'Q',
      showGuides: true,
    });

    // startCell 28 leaves 3 slots on page 1 (28,29,30), 30 on page 2, 2 on page 3 => 3 pages
    expect(result.format).toBe('avery5160');
    expect(result.labelCount).toBe(35);
    expect(result.pageCount).toBe(3);
    expect(result.pdfBytes.byteLength).toBeGreaterThan(2000);

    const loaded = await PDFDocument.load(result.pdfBytes);
    expect(loaded.getPageCount()).toBe(3);

    for (let p = 0; p < 3; p += 1) {
      const { width, height } = loaded.getPage(p).getSize();
      expect(width).toBeCloseTo(612, 2);
      expect(height).toBeCloseTo(792, 2);
      expect(countEmbeddedImagesOnPage(loaded, p)).toBeGreaterThan(0);
    }
  });

  it('generates valid 4x6 thermal PDF with exact 288x432 dimensions and copies expansion', async () => {
    const bins = [
      {
        id: 'GAR-01',
        title: 'Camping & Backpacking Gear',
        location: 'Garage - Rack A',
        items:
          '3-person tent, sleeping bags, headlamps, camp stove, fuel canisters, water filter, first-aid kit, rainfly',
        qr: 'BIN:GAR-01',
        copies: 2,
      },
      {
        id: 'UNI-02',
        title: 'Unicode Stress Test — “Quotes” 📦 收纳箱',
        location: '',
        items: 'Long item summary… with smart quotes ‘a’ and em-dash — and arrows → ←',
        qr: 'BIN:UNI-02',
        copies: 1,
      },
    ];

    const result = await generateLabelsPdf(bins, {
      format: 'thermal4x6',
      offsetXmm: -1.0,
      offsetYmm: 1.5,
      qrErrorCorrection: 'H',
      showGuides: true,
    });

    expect(result.format).toBe('thermal4x6');
    expect(result.labelCount).toBe(3);
    expect(result.pageCount).toBe(3);

    const loaded = await PDFDocument.load(result.pdfBytes);
    expect(loaded.getPageCount()).toBe(3);
    for (let p = 0; p < 3; p += 1) {
      const { width, height } = loaded.getPage(p).getSize();
      expect(width).toBeCloseTo(288, 2);
      expect(height).toBeCloseTo(432, 2);
      expect(countEmbeddedImagesOnPage(loaded, p)).toBe(1);
    }
  });

  it('generates 1-page calibration sheets for both avery5160 and thermal4x6', async () => {
    const cal5160 = await generateCalibrationSheetPdf({
      format: 'avery5160',
      offsetXmm: 1.5,
      offsetYmm: -1.25,
    });
    expect(cal5160.pageCount).toBe(1);
    expect(cal5160.labelCount).toBe(30);
    const doc5160 = await PDFDocument.load(cal5160.pdfBytes);
    expect(doc5160.getPageCount()).toBe(1);
    expect(doc5160.getPage(0).getSize().width).toBeCloseTo(612, 2);
    expect(doc5160.getPage(0).getSize().height).toBeCloseTo(792, 2);

    const cal4x6 = await generateCalibrationSheetPdf({
      format: 'thermal4x6',
      offsetXmm: -0.5,
      offsetYmm: 0.75,
    });
    expect(cal4x6.pageCount).toBe(1);
    expect(cal4x6.labelCount).toBe(1);
    const doc4x6 = await PDFDocument.load(cal4x6.pdfBytes);
    expect(doc4x6.getPageCount()).toBe(1);
    expect(doc4x6.getPage(0).getSize().width).toBeCloseTo(288, 2);
    expect(doc4x6.getPage(0).getSize().height).toBeCloseTo(432, 2);
  });
});
