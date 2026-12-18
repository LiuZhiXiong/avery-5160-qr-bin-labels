import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import QRCode from 'qrcode';
import {
  calculatePagination,
  getCellRect,
  getLayout,
  mmToPt,
  normalizeOffsets,
} from './layouts.js';
import { expandBinCopies } from './csv.js';

const VALID_QR_EC_LEVELS = new Set(['L', 'M', 'Q', 'H']);

const WIN_ANSI_EXTRAS = new Set([
  0x20ac, // €
  0x201a, // ‚
  0x0192, // ƒ
  0x201e, // „
  0x2026, // …
  0x2020, // †
  0x2021, // ‡
  0x02c6, // ˆ
  0x2030, // ‰
  0x0160, // Š
  0x2039, // ‹
  0x0152, // Œ
  0x017d, // Ž
  0x2018, // ‘
  0x2019, // ’
  0x201c, // “
  0x201d, // ”
  0x2022, // •
  0x2013, // –
  0x2014, // —
  0x02dc, // ˜
  0x2122, // ™
  0x0161, // š
  0x203a, // ›
  0x0153, // œ
  0x017e, // ž
  0x0178, // Ÿ
]);

/**
 * Sanitize arbitrary Unicode text into safe WinAnsi characters for pdf-lib StandardFonts.
 * Common typographic dashes, quotes, ellipses, arrows, and spaces are mapped to clean ASCII
 * equivalents; any remaining non-WinAnsi character falls back to `?` so encoding never throws.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function sanitizeWinAnsi(value) {
  if (value === null || value === undefined) {
    return '';
  }

  let text = String(value)
    .replace(/[\u2018\u2019\u201A\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u2033]/g, '"')
    .replace(/[\u2013\u2014\u2015\u2212]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2192/g, '->')
    .replace(/\u2190/g, '<-')
    .replace(/\u2191/g, '^')
    .replace(/\u2193/g, 'v')
    .replace(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g, ' ')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[\r\n\t]+/g, ' ');

  let out = '';
  for (const ch of text) {
    const code = ch.codePointAt(0);
    if (
      (code >= 0x20 && code <= 0x7e) ||
      (code >= 0xa0 && code <= 0xff && code !== 0xad) ||
      WIN_ANSI_EXTRAS.has(code)
    ) {
      out += ch;
    } else if (code < 0x20) {
      out += ' ';
    } else {
      out += '?';
    }
  }

  return out.replace(/\s+/g, ' ').trim();
}

/**
 * Truncate a single line with an ASCII ellipsis so it fits within `maxWidth`.
 * @param {string} line
 * @param {import('pdf-lib').PDFFont} font
 * @param {number} fontSize
 * @param {number} maxWidth
 * @returns {string}
 */
function truncateLine(line, font, fontSize, maxWidth) {
  if (font.widthOfTextAtSize(line, fontSize) <= maxWidth) {
    return line;
  }

  const ellipsis = '...';
  const ellipsisWidth = font.widthOfTextAtSize(ellipsis, fontSize);
  if (ellipsisWidth >= maxWidth) {
    return '';
  }

  let end = line.length;
  while (end > 0) {
    const candidate = `${line.slice(0, end).trimEnd()}${ellipsis}`;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      return candidate;
    }
    end -= 1;
  }

  return ellipsis;
}

/**
 * Split a single unbroken token into chunks that each fit within `maxWidth`.
 * @param {string} word
 * @param {import('pdf-lib').PDFFont} font
 * @param {number} fontSize
 * @param {number} maxWidth
 * @returns {string[]}
 */
function splitLongWord(word, font, fontSize, maxWidth) {
  const chunks = [];
  let current = '';

  for (const ch of word) {
    const next = current + ch;
    if (current.length > 0 && font.widthOfTextAtSize(next, fontSize) > maxWidth) {
      chunks.push(current);
      current = ch;
    } else {
      current = next;
    }
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

/**
 * Wrap and bound sanitized text to `maxWidth` and `maxLines`, adding `...` if truncated.
 *
 * @param {string} rawText
 * @param {import('pdf-lib').PDFFont} font
 * @param {number} fontSize
 * @param {number} maxWidth
 * @param {number} maxLines
 * @returns {string[]}
 */
export function wrapText(rawText, font, fontSize, maxWidth, maxLines) {
  const text = sanitizeWinAnsi(rawText);
  if (!text || maxLines <= 0 || maxWidth <= 0) {
    return [];
  }

  const words = text.split(' ').filter(Boolean);
  const allLines = [];
  let currentLine = '';

  for (const word of words) {
    const wordWidth = font.widthOfTextAtSize(word, fontSize);
    if (wordWidth > maxWidth) {
      if (currentLine) {
        allLines.push(currentLine);
        currentLine = '';
      }
      const chunks = splitLongWord(word, font, fontSize, maxWidth);
      for (let i = 0; i < chunks.length - 1; i += 1) {
        allLines.push(chunks[i]);
      }
      currentLine = chunks[chunks.length - 1] ?? '';
      continue;
    }

    const candidate = currentLine ? `${currentLine} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      currentLine = candidate;
    } else {
      if (currentLine) {
        allLines.push(currentLine);
      }
      currentLine = word;
    }
  }

  if (currentLine) {
    allLines.push(currentLine);
  }

  if (allLines.length <= maxLines) {
    return allLines;
  }

  const kept = allLines.slice(0, maxLines);
  const overflowRemainder = allLines.slice(maxLines - 1).join(' ');
  kept[maxLines - 1] = truncateLine(overflowRemainder, font, fontSize, maxWidth);
  return kept;
}

/**
 * Validate and normalize QR error correction level.
 * @param {string} [level='M']
 * @returns {'L' | 'M' | 'Q' | 'H'}
 */
function normalizeQrErrorCorrection(level = 'M') {
  const normalized = String(level ?? 'M').trim().toUpperCase();
  if (!VALID_QR_EC_LEVELS.has(normalized)) {
    throw new RangeError(`Invalid QR error correction level "${level}". Expected one of: L, M, Q, H`);
  }
  return /** @type {'L' | 'M' | 'Q' | 'H'} */ (normalized);
}

/**
 * Generate and embed a cached QR PNG image into `pdfDoc`.
 * @param {PDFDocument} pdfDoc
 * @param {Map<string, import('pdf-lib').PDFImage>} cache
 * @param {string} payload
 * @param {'L' | 'M' | 'Q' | 'H'} errorCorrectionLevel
 * @param {number} pixelWidth
 */
async function getEmbeddedQrImage(pdfDoc, cache, payload, errorCorrectionLevel, pixelWidth) {
  const key = `${errorCorrectionLevel}:${pixelWidth}:${payload}`;
  const cached = cache.get(key);
  if (cached) {
    return cached;
  }

  const pngBuffer = await QRCode.toBuffer(payload, {
    type: 'png',
    errorCorrectionLevel,
    margin: 1,
    width: pixelWidth,
    color: {
      dark: '#000000',
      light: '#FFFFFF',
    },
  });

  const embedded = await pdfDoc.embedPng(pngBuffer);
  cache.set(key, embedded);
  return embedded;
}

/**
 * Draw a single Avery 5160 label inside its calibrated cell rectangle.
 */
function drawAvery5160Label(page, rect, bin, qrImage, fonts, showGuides) {
  const { bold, regular } = fonts;

  if (showGuides) {
    page.drawRectangle({
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      borderColor: rgb(0.72, 0.72, 0.72),
      borderWidth: 0.5,
    });
  }

  const pad = mmToPt(1.5); // ~4.25 pt
  const qrSize = 58; // ~20.46 mm square, crisp & scannable
  const qrX = rect.x + pad;
  const qrY = rect.y + (rect.height - qrSize) / 2;

  page.drawImage(qrImage, {
    x: qrX,
    y: qrY,
    width: qrSize,
    height: qrSize,
  });

  const textX = qrX + qrSize + 5.5;
  const textWidth = rect.right - pad - textX;
  const bottomY = rect.y + 4.5;
  let cursorTop = rect.top - 5.5;

  const primaryText = sanitizeWinAnsi(bin.id || bin.title || bin.qr);
  const secondaryTitle = bin.id && bin.title ? sanitizeWinAnsi(bin.title) : '';
  const locationText = sanitizeWinAnsi(bin.location);
  const itemsText = sanitizeWinAnsi(bin.items);

  // 1. Primary bold Bin ID (or title if ID omitted)
  const headerSize = 10;
  const headerLine = truncateLine(primaryText, bold, headerSize, textWidth);
  if (headerLine) {
    cursorTop -= headerSize;
    page.drawText(headerLine, {
      x: textX,
      y: cursorTop,
      size: headerSize,
      font: bold,
      color: rgb(0.05, 0.05, 0.05),
    });
    cursorTop -= 2.5;
  }

  // Reserve space for location & at least one line of items so title never starves them
  const reserveLocation = locationText ? 9.5 : 0;
  const reserveItems = itemsText ? 9.0 : 0;

  // 2. Title (when both id and title are present)
  if (secondaryTitle) {
    const titleSize = 8.2;
    const titleLeading = 9.5;
    const availableForTitle = cursorTop - bottomY - reserveLocation - reserveItems;
    const maxTitleLines = Math.max(1, Math.min(2, Math.floor(availableForTitle / titleLeading)));
    const titleLines = wrapText(secondaryTitle, bold, titleSize, textWidth, maxTitleLines);
    for (const line of titleLines) {
      if (cursorTop - titleSize < bottomY) break;
      cursorTop -= titleSize;
      page.drawText(line, {
        x: textX,
        y: cursorTop,
        size: titleSize,
        font: bold,
        color: rgb(0.14, 0.14, 0.14),
      });
      cursorTop -= titleLeading - titleSize;
    }
    cursorTop -= 1.5;
  }

  // 3. Location tag line
  if (locationText) {
    const locSize = 6.8;
    const locLine = truncateLine(`LOC: ${locationText}`, bold, locSize, textWidth);
    if (locLine && cursorTop - locSize >= bottomY) {
      cursorTop -= locSize;
      page.drawText(locLine, {
        x: textX,
        y: cursorTop,
        size: locSize,
        font: bold,
        color: rgb(0.28, 0.28, 0.28),
      });
      cursorTop -= 2.5;
    }
  }

  // 4. Wrapped contents / items summary
  if (itemsText) {
    const itemsSize = 6.6;
    const itemsLeading = 8.0;
    const remainingHeight = cursorTop - bottomY;
    const maxItemLines = Math.floor((remainingHeight + (itemsLeading - itemsSize)) / itemsLeading);
    if (maxItemLines >= 1) {
      const itemLines = wrapText(itemsText, regular, itemsSize, textWidth, maxItemLines);
      for (const line of itemLines) {
        if (cursorTop - itemsSize < bottomY) break;
        cursorTop -= itemsSize;
        page.drawText(line, {
          x: textX,
          y: cursorTop,
          size: itemsSize,
          font: regular,
          color: rgb(0.24, 0.24, 0.24),
        });
        cursorTop -= itemsLeading - itemsSize;
      }
    }
  }
}

/**
 * Draw a single 4x6 direct-thermal label inside its 4mm safe printable box.
 */
function drawThermal4x6Label(page, rect, bin, qrImage, fonts, showGuides) {
  const { bold, regular } = fonts;

  if (showGuides) {
    page.drawRectangle({
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      borderColor: rgb(0.72, 0.72, 0.72),
      borderWidth: 0.6,
    });
  }

  const innerPad = 6;
  const innerX = rect.x + innerPad;
  const innerWidth = rect.width - innerPad * 2;
  const footerBaseline = rect.y + innerPad + 2;
  const contentFloorY = footerBaseline + 14;
  let cursorTop = rect.top - innerPad;

  const primaryCode = sanitizeWinAnsi(bin.id || bin.title || bin.qr);
  const secondaryTitle = bin.id && bin.title ? sanitizeWinAnsi(bin.title) : '';
  const locationText = sanitizeWinAnsi(bin.location);
  const itemsText = sanitizeWinAnsi(bin.items);
  const qrPayloadDisplay = sanitizeWinAnsi(bin.qr);

  // 1. Bold high-visibility Bin Code header (auto-scale 24pt down to 14pt)
  let codeFontSize = 24;
  while (codeFontSize > 14 && bold.widthOfTextAtSize(primaryCode, codeFontSize) > innerWidth) {
    codeFontSize -= 1;
  }
  const codeLine = truncateLine(primaryCode, bold, codeFontSize, innerWidth);
  cursorTop -= codeFontSize;
  page.drawText(codeLine, {
    x: innerX,
    y: cursorTop,
    size: codeFontSize,
    font: bold,
    color: rgb(0, 0, 0),
  });
  cursorTop -= 7;

  // 2. High-contrast Location tag (solid black pill with crisp white text for thermal clarity)
  if (locationText) {
    const locFontSize = 10;
    const locLabel = truncateLine(locationText.toUpperCase(), bold, locFontSize, innerWidth - 14);
    const pillTextWidth = bold.widthOfTextAtSize(locLabel, locFontSize);
    const pillWidth = Math.min(innerWidth, pillTextWidth + 14);
    const pillHeight = 18;
    const pillY = cursorTop - pillHeight;

    page.drawRectangle({
      x: innerX,
      y: pillY,
      width: pillWidth,
      height: pillHeight,
      color: rgb(0, 0, 0),
    });
    page.drawText(locLabel, {
      x: innerX + 7,
      y: pillY + 5,
      size: locFontSize,
      font: bold,
      color: rgb(1, 1, 1),
    });
    cursorTop = pillY - 8;
  } else {
    cursorTop -= 2;
  }

  // Header divider rule
  page.drawLine({
    start: { x: innerX, y: cursorTop },
    end: { x: innerX + innerWidth, y: cursorTop },
    thickness: 1.5,
    color: rgb(0, 0, 0),
  });
  cursorTop -= 10;

  // 3. Oversized centered QR code (174 pt ~ 61.4 mm square)
  const qrSize = 174;
  const qrX = innerX + (innerWidth - qrSize) / 2;
  const qrY = cursorTop - qrSize;
  page.drawImage(qrImage, {
    x: qrX,
    y: qrY,
    width: qrSize,
    height: qrSize,
  });
  cursorTop = qrY - 10;

  // Mid divider rule
  page.drawLine({
    start: { x: innerX, y: cursorTop },
    end: { x: innerX + innerWidth, y: cursorTop },
    thickness: 0.8,
    color: rgb(0, 0, 0),
  });
  cursorTop -= 10;

  // 4. Bold Title
  if (secondaryTitle) {
    const titleSize = 14.5;
    const titleLeading = 17.5;
    const titleLines = wrapText(secondaryTitle, bold, titleSize, innerWidth, 2);
    for (const line of titleLines) {
      if (cursorTop - titleSize < contentFloorY) break;
      cursorTop -= titleSize;
      page.drawText(line, {
        x: innerX,
        y: cursorTop,
        size: titleSize,
        font: bold,
        color: rgb(0, 0, 0),
      });
      cursorTop -= titleLeading - titleSize;
    }
    cursorTop -= 5;
  }

  // 5. Contents / Items summary
  if (itemsText && cursorTop - 22 >= contentFloorY) {
    const headingSize = 8;
    cursorTop -= headingSize;
    page.drawText('CONTENTS', {
      x: innerX,
      y: cursorTop,
      size: headingSize,
      font: bold,
      color: rgb(0.2, 0.2, 0.2),
    });
    cursorTop -= 4;

    const bodySize = 10.5;
    const bodyLeading = 13.5;
    const remainingHeight = cursorTop - contentFloorY;
    const maxBodyLines = Math.floor((remainingHeight + (bodyLeading - bodySize)) / bodyLeading);
    if (maxBodyLines >= 1) {
      const bodyLines = wrapText(itemsText, regular, bodySize, innerWidth, maxBodyLines);
      for (const line of bodyLines) {
        if (cursorTop - bodySize < contentFloorY) break;
        cursorTop -= bodySize;
        page.drawText(line, {
          x: innerX,
          y: cursorTop,
          size: bodySize,
          font: regular,
          color: rgb(0.08, 0.08, 0.08),
        });
        cursorTop -= bodyLeading - bodySize;
      }
    }
  }

  // 6. Footer QR payload micro-line
  page.drawLine({
    start: { x: innerX, y: footerBaseline + 10 },
    end: { x: innerX + innerWidth, y: footerBaseline + 10 },
    thickness: 0.5,
    color: rgb(0.35, 0.35, 0.35),
  });
  const footerLine = truncateLine(`QR: ${qrPayloadDisplay}`, regular, 7.5, innerWidth);
  page.drawText(footerLine, {
    x: innerX,
    y: footerBaseline,
    size: 7.5,
    font: regular,
    color: rgb(0.25, 0.25, 0.25),
  });
}

/**
 * Draw a crosshair centered at `(cx, cy)`.
 */
function drawCrosshair(page, cx, cy, armPt = 8, color = rgb(0.25, 0.25, 0.25), thickness = 0.6) {
  page.drawLine({
    start: { x: cx - armPt, y: cy },
    end: { x: cx + armPt, y: cy },
    thickness,
    color,
  });
  page.drawLine({
    start: { x: cx, y: cy - armPt },
    end: { x: cx, y: cy + armPt },
    thickness,
    color,
  });
}

/**
 * Draw a true-scale horizontal millimeter ruler starting at `(x, y)`.
 */
function drawHorizontalMmRuler(page, x, y, lengthMm, font) {
  const totalPt = mmToPt(lengthMm);
  const stroke = rgb(0.1, 0.1, 0.1);

  page.drawLine({
    start: { x, y },
    end: { x: x + totalPt, y },
    thickness: 0.8,
    color: stroke,
  });

  for (let mm = 0; mm <= lengthMm; mm += 1) {
    const tickX = x + mmToPt(mm);
    const isMajor = mm % 10 === 0;
    const isMid = mm % 5 === 0;
    const tickHeight = isMajor ? 8 : isMid ? 5.5 : 3;

    page.drawLine({
      start: { x: tickX, y },
      end: { x: tickX, y: y + tickHeight },
      thickness: isMajor ? 0.8 : 0.45,
      color: stroke,
    });

    if (isMajor) {
      const label = mm === lengthMm ? `${mm}mm` : `${mm}`;
      page.drawText(label, {
        x: tickX - (mm === 0 ? 1 : 4),
        y: y + 10,
        size: 6.5,
        font,
        color: stroke,
      });
    }
  }
}

/**
 * Draw a true-scale vertical millimeter ruler going upward from `(x, y)`.
 */
function drawVerticalMmRuler(page, x, y, lengthMm, font) {
  const totalPt = mmToPt(lengthMm);
  const stroke = rgb(0.1, 0.1, 0.1);

  page.drawLine({
    start: { x, y },
    end: { x, y: y + totalPt },
    thickness: 0.8,
    color: stroke,
  });

  for (let mm = 0; mm <= lengthMm; mm += 1) {
    const tickY = y + mmToPt(mm);
    const isMajor = mm % 10 === 0;
    const isMid = mm % 5 === 0;
    const tickWidth = isMajor ? 8 : isMid ? 5.5 : 3;

    page.drawLine({
      start: { x, y: tickY },
      end: { x: x + tickWidth, y: tickY },
      thickness: isMajor ? 0.8 : 0.45,
      color: stroke,
    });

    if (isMajor) {
      const label = mm === lengthMm ? `${mm}mm` : `${mm}`;
      page.drawText(label, {
        x: x + 10,
        y: tickY - 2.2,
        size: 6.5,
        font,
        color: stroke,
      });
    }
  }
}

/**
 * Generate a print-ready PDF of QR storage bin labels.
 *
 * @param {Array<{ id?: string, title?: string, location?: string, items?: string, qr?: string, copies?: number }>} bins
 * @param {{
 *   format?: 'avery5160' | 'thermal4x6',
 *   offsetXmm?: number,
 *   offsetYmm?: number,
 *   startCell?: number,
 *   qrErrorCorrection?: 'L' | 'M' | 'Q' | 'H',
 *   showGuides?: boolean,
 * }} [options]
 * @returns {Promise<{ pdfBytes: Uint8Array, pageCount: number, labelCount: number, format: string }>}
 */
export async function generateLabelsPdf(bins, options = {}) {
  const layout = getLayout(options.format ?? 'avery5160');
  const { offsetXmm, offsetYmm } = normalizeOffsets(options);
  const startCell = options.startCell ?? 1;
  const qrErrorCorrection = normalizeQrErrorCorrection(options.qrErrorCorrection ?? 'M');
  const showGuides = Boolean(options.showGuides);

  const expandedLabels = expandBinCopies(bins);
  if (expandedLabels.length === 0) {
    throw new Error('At least one bin label is required to generate a PDF');
  }

  const pagination = calculatePagination(expandedLabels.length, layout.id, startCell);

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(`QR Bin Labels (${layout.name})`);
  pdfDoc.setProducer('avery-5160-qr-bin-labels');
  pdfDoc.setCreator('avery-5160-qr-bin-labels');

  const fonts = {
    bold: await pdfDoc.embedFont(StandardFonts.HelveticaBold),
    regular: await pdfDoc.embedFont(StandardFonts.Helvetica),
  };

  const pageWidthPt = mmToPt(layout.pageWidthMm);
  const pageHeightPt = mmToPt(layout.pageHeightMm);

  const pages = [];
  for (let p = 0; p < pagination.pageCount; p += 1) {
    pages.push(pdfDoc.addPage([pageWidthPt, pageHeightPt]));
  }

  const qrCache = new Map();
  const qrPixelWidth = layout.id === 'thermal4x6' ? 600 : 300;

  for (const slot of pagination.slots) {
    const bin = expandedLabels[slot.labelIndex];
    const page = pages[slot.pageIndex];
    const rect = getCellRect(layout.id, slot.cellIndex, { offsetXmm, offsetYmm });
    const qrImage = await getEmbeddedQrImage(
      pdfDoc,
      qrCache,
      bin.qr,
      qrErrorCorrection,
      qrPixelWidth
    );

    if (layout.id === 'avery5160') {
      drawAvery5160Label(page, rect, bin, qrImage, fonts, showGuides);
    } else {
      drawThermal4x6Label(page, rect, bin, qrImage, fonts, showGuides);
    }
  }

  const pdfBytes = await pdfDoc.save();
  return {
    pdfBytes,
    pageCount: pagination.pageCount,
    labelCount: expandedLabels.length,
    format: layout.id,
  };
}

/**
 * Generate a 1-page print calibration sheet for `avery5160` or `thermal4x6`.
 * Includes label outlines, corner crosshairs, cell indices, applied X/Y mm offsets,
 * and true-scale millimeter rulers to verify 100% Actual Size printing.
 *
 * @param {{
 *   format?: 'avery5160' | 'thermal4x6',
 *   offsetXmm?: number,
 *   offsetYmm?: number,
 * }} [options]
 * @returns {Promise<{ pdfBytes: Uint8Array, pageCount: number, labelCount: number, format: string }>}
 */
export async function generateCalibrationSheetPdf(options = {}) {
  const layout = getLayout(options.format ?? 'avery5160');
  const { offsetXmm, offsetYmm } = normalizeOffsets(options);

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(`Print Calibration Sheet (${layout.name})`);
  pdfDoc.setProducer('avery-5160-qr-bin-labels');
  pdfDoc.setCreator('avery-5160-qr-bin-labels');

  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const regular = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const pageWidthPt = mmToPt(layout.pageWidthMm);
  const pageHeightPt = mmToPt(layout.pageHeightMm);
  const page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);

  const outlineColor = rgb(0.62, 0.62, 0.62);
  const crosshairColor = rgb(0.18, 0.18, 0.18);
  const textColor = rgb(0.15, 0.15, 0.15);
  const mutedColor = rgb(0.45, 0.45, 0.45);

  const formatSignedMm = (n) => `${n >= 0 ? '+' : ''}${n.toFixed(2)} mm`;

  if (layout.id === 'avery5160') {
    const rects = [];
    for (let i = 0; i < layout.labelsPerPage; i += 1) {
      const rect = getCellRect(layout.id, i, { offsetXmm, offsetYmm });
      rects.push(rect);

      page.drawRectangle({
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        borderColor: outlineColor,
        borderWidth: 0.6,
      });

      // Cell index & grid coordinate in top-left of every cell
      page.drawText(`#${rect.cellNumber}  R${rect.row + 1}C${rect.col + 1}`, {
        x: rect.x + 5,
        y: rect.top - 12,
        size: 7,
        font: regular,
        color: mutedColor,
      });

      // Subtle center crosshair on the four corner cells
      if (i === 0 || i === 2 || i === 27 || i === 29) {
        drawCrosshair(
          page,
          rect.x + rect.width / 2,
          rect.y + rect.height / 2,
          10,
          crosshairColor,
          0.6
        );
      }
    }

    // Outer 4 corner crosshairs of the entire 30-up label grid
    const topLeft = rects[0];
    const topRight = rects[2];
    const bottomLeft = rects[27];
    const bottomRight = rects[29];
    drawCrosshair(page, topLeft.x, topLeft.top, 9, crosshairColor, 0.8);
    drawCrosshair(page, topRight.right, topRight.top, 9, crosshairColor, 0.8);
    drawCrosshair(page, bottomLeft.x, bottomLeft.y, 9, crosshairColor, 0.8);
    drawCrosshair(page, bottomRight.right, bottomRight.y, 9, crosshairColor, 0.8);

    // Center legend & true-scale ruler card overlaid cleanly across rows 4-6
    const panelWidth = 380;
    const panelHeight = 175;
    const panelX = (pageWidthPt - panelWidth) / 2;
    const panelY = (pageHeightPt - panelHeight) / 2;

    page.drawRectangle({
      x: panelX,
      y: panelY,
      width: panelWidth,
      height: panelHeight,
      color: rgb(1, 1, 1),
      borderColor: rgb(0.2, 0.2, 0.2),
      borderWidth: 0.9,
    });

    let y = panelY + panelHeight - 20;
    page.drawText('AVERY 5160 PRINT CALIBRATION SHEET', {
      x: panelX + 16,
      y,
      size: 11.5,
      font: bold,
      color: textColor,
    });

    y -= 15;
    page.drawText(
      `Page: ${layout.pageWidthMm} x ${layout.pageHeightMm} mm (612 x 792 pt)  |  Grid: 3 x 10 (66.675 x 25.4 mm)`,
      {
        x: panelX + 16,
        y,
        size: 7.5,
        font: regular,
        color: mutedColor,
      }
    );

    y -= 16;
    page.drawText(
      `Applied Offsets:  offset-x-mm = ${formatSignedMm(offsetXmm)}    |    offset-y-mm = ${formatSignedMm(offsetYmm)}`,
      {
        x: panelX + 16,
        y,
        size: 8.5,
        font: bold,
        color: textColor,
      }
    );

    const instructions = [
      '1. Print on plain US Letter paper at 100% / Actual Size (disable Fit to Page).',
      '2. Verify the 50 mm scale bars below with a physical ruler.',
      '3. Hold behind a blank Avery 5160 sheet against a window to check alignment.',
      '4. Labels too LEFT? Increase --offset-x-mm. Too HIGH? Increase --offset-y-mm.',
    ];
    y -= 15;
    for (const line of instructions) {
      page.drawText(line, {
        x: panelX + 16,
        y,
        size: 7.5,
        font: regular,
        color: textColor,
      });
      y -= 11;
    }

    // True-scale 50 mm horizontal & 20 mm vertical rulers
    drawHorizontalMmRuler(page, panelX + 16, panelY + 20, 50, regular);
    drawVerticalMmRuler(page, panelX + 220, panelY + 14, 20, regular);
    page.drawText('50 mm scale check', {
      x: panelX + 16,
      y: panelY + 8,
      size: 6.5,
      font: regular,
      color: mutedColor,
    });
    page.drawText('20 mm vertical', {
      x: panelX + 252,
      y: panelY + 24,
      size: 6.5,
      font: regular,
      color: mutedColor,
    });
  } else {
    // 4x6 Thermal calibration sheet
    const rect = getCellRect(layout.id, 0, { offsetXmm, offsetYmm });

    page.drawRectangle({
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      borderColor: outlineColor,
      borderWidth: 0.8,
    });

    // Corner crosshairs + center crosshair
    drawCrosshair(page, rect.x, rect.top, 8, crosshairColor, 0.8);
    drawCrosshair(page, rect.right, rect.top, 8, crosshairColor, 0.8);
    drawCrosshair(page, rect.x, rect.y, 8, crosshairColor, 0.8);
    drawCrosshair(page, rect.right, rect.y, 8, crosshairColor, 0.8);
    drawCrosshair(page, rect.x + rect.width / 2, rect.y + rect.height / 2, 14, crosshairColor, 0.6);

    page.drawText('#1  4x6 Thermal Safe Area (4 mm margin)', {
      x: rect.x + 8,
      y: rect.top - 16,
      size: 8,
      font: regular,
      color: mutedColor,
    });

    let y = rect.top - 40;
    page.drawText('4x6 THERMAL CALIBRATION SHEET', {
      x: rect.x + 12,
      y,
      size: 11.5,
      font: bold,
      color: textColor,
    });

    y -= 16;
    page.drawText(`Page: ${layout.pageWidthMm} x ${layout.pageHeightMm} mm (288 x 432 pt)`, {
      x: rect.x + 12,
      y,
      size: 8,
      font: regular,
      color: mutedColor,
    });

    y -= 16;
    page.drawText(`offset-x-mm: ${formatSignedMm(offsetXmm)}`, {
      x: rect.x + 12,
      y,
      size: 8.5,
      font: bold,
      color: textColor,
    });
    y -= 12;
    page.drawText(`offset-y-mm: ${formatSignedMm(offsetYmm)}`, {
      x: rect.x + 12,
      y,
      size: 8.5,
      font: bold,
      color: textColor,
    });

    const notes = [
      'Print at 100% / Actual Size on 4x6 stock.',
      'Outer box marks the 4 mm safe print margin.',
      'Too LEFT? Increase --offset-x-mm.',
      'Too HIGH? Increase --offset-y-mm.',
    ];
    y -= 18;
    for (const line of notes) {
      page.drawText(line, {
        x: rect.x + 12,
        y,
        size: 7.8,
        font: regular,
        color: textColor,
      });
      y -= 12;
    }

    // True-scale 50 mm horizontal & 50 mm vertical rulers
    drawHorizontalMmRuler(page, rect.x + 16, rect.y + 26, 50, regular);
    drawVerticalMmRuler(page, rect.x + 184, rect.y + 26, 50, regular);
    page.drawText('50 mm horizontal scale check', {
      x: rect.x + 16,
      y: rect.y + 12,
      size: 7,
      font: regular,
      color: mutedColor,
    });
  }

  const pdfBytes = await pdfDoc.save();
  return {
    pdfBytes,
    pageCount: 1,
    labelCount: layout.labelsPerPage,
    format: layout.id,
  };
}
