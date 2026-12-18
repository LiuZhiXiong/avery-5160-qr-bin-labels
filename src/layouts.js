export const MM_PER_INCH = 25.4;
export const PT_PER_INCH = 72;

/**
 * Convert millimeters to exact PostScript/PDF points (72 pt = 1 in = 25.4 mm).
 * @param {number} mm
 * @returns {number}
 */
export function mmToPt(mm) {
  if (typeof mm !== 'number' || !Number.isFinite(mm)) {
    throw new TypeError(`Expected finite millimeter value, got: ${mm}`);
  }
  return (mm / MM_PER_INCH) * PT_PER_INCH;
}

/**
 * Convert PostScript/PDF points to millimeters.
 * @param {number} pt
 * @returns {number}
 */
export function ptToMm(pt) {
  if (typeof pt !== 'number' || !Number.isFinite(pt)) {
    throw new TypeError(`Expected finite point value, got: ${pt}`);
  }
  return (pt / PT_PER_INCH) * MM_PER_INCH;
}

/**
 * Calibrated physical label sheet specifications (all dimensions in millimeters).
 */
export const LAYOUTS = Object.freeze({
  avery5160: Object.freeze({
    id: 'avery5160',
    name: 'Avery 5160 (30-up US Letter)',
    pageWidthMm: 215.9,
    pageHeightMm: 279.4,
    columns: 3,
    rows: 10,
    labelsPerPage: 30,
    labelWidthMm: 66.675,
    labelHeightMm: 25.4,
    marginTopMm: 12.7,
    marginLeftMm: 4.7625,
    gutterXMm: 3.175,
    gutterYMm: 0,
    pitchXMm: 69.85,
    pitchYMm: 25.4,
    safeMarginMm: 1.5,
  }),
  thermal4x6: Object.freeze({
    id: 'thermal4x6',
    name: '4x6 Thermal Label',
    pageWidthMm: 101.6,
    pageHeightMm: 152.4,
    columns: 1,
    rows: 1,
    labelsPerPage: 1,
    labelWidthMm: 93.6,
    labelHeightMm: 144.4,
    marginTopMm: 4,
    marginLeftMm: 4,
    gutterXMm: 0,
    gutterYMm: 0,
    pitchXMm: 93.6,
    pitchYMm: 144.4,
    safeMarginMm: 4,
  }),
});

/**
 * Return the layout specification for a format identifier.
 * @param {string} format
 */
export function getLayout(format = 'avery5160') {
  const key = String(format ?? '').trim().toLowerCase();
  const layout = LAYOUTS[key];
  if (!layout) {
    const supported = Object.keys(LAYOUTS).join(', ');
    throw new Error(`Unsupported label format "${format}". Supported formats: ${supported}`);
  }
  return layout;
}

/**
 * Validate and normalize X/Y millimeter calibration offsets.
 * @param {{ offsetXmm?: number, offsetYmm?: number }} [options]
 */
export function normalizeOffsets(options = {}) {
  const offsetXmm = options.offsetXmm ?? 0;
  const offsetYmm = options.offsetYmm ?? 0;

  if (typeof offsetXmm !== 'number' || !Number.isFinite(offsetXmm)) {
    throw new RangeError(`offsetXmm must be a finite number, got: ${offsetXmm}`);
  }
  if (typeof offsetYmm !== 'number' || !Number.isFinite(offsetYmm)) {
    throw new RangeError(`offsetYmm must be a finite number, got: ${offsetYmm}`);
  }

  return { offsetXmm, offsetYmm };
}

/**
 * Compute exact PDF coordinates (in points, bottom-left origin) for a 0-based cell index on a page.
 *
 * Offset convention:
 * - Positive `offsetXmm` shifts labels RIGHT (+x in PDF coordinates).
 * - Positive `offsetYmm` shifts labels DOWN on the printed page (-y in PDF coordinates).
 *
 * @param {string} format
 * @param {number} cellIndex 0-based row-major index within the page (0..labelsPerPage-1)
 * @param {{ offsetXmm?: number, offsetYmm?: number }} [options]
 */
export function getCellRect(format, cellIndex, options = {}) {
  const layout = getLayout(format);
  if (!Number.isInteger(cellIndex) || cellIndex < 0 || cellIndex >= layout.labelsPerPage) {
    throw new RangeError(
      `cellIndex must be an integer between 0 and ${layout.labelsPerPage - 1} for ${layout.id}, got: ${cellIndex}`
    );
  }

  const { offsetXmm, offsetYmm } = normalizeOffsets(options);

  const col = cellIndex % layout.columns;
  const row = Math.floor(cellIndex / layout.columns);

  const leftMm = layout.marginLeftMm + col * layout.pitchXMm + offsetXmm;
  const topMm = layout.marginTopMm + row * layout.pitchYMm + offsetYmm;
  const bottomMm = layout.pageHeightMm - topMm - layout.labelHeightMm;

  const x = mmToPt(leftMm);
  const y = mmToPt(bottomMm);
  const width = mmToPt(layout.labelWidthMm);
  const height = mmToPt(layout.labelHeightMm);

  return {
    x,
    y,
    width,
    height,
    right: x + width,
    top: y + height,
    col,
    row,
    cellNumber: cellIndex + 1,
    leftMm,
    topMm,
    bottomMm,
    widthMm: layout.labelWidthMm,
    heightMm: layout.labelHeightMm,
  };
}

/**
 * Compute page & cell slot mapping for a sequence of labels, respecting `--start-cell`.
 * @param {number} labelCount
 * @param {string} format
 * @param {number} [startCell=1] 1-based starting cell on the first sheet
 */
export function calculatePagination(labelCount, format = 'avery5160', startCell = 1) {
  const layout = getLayout(format);

  if (!Number.isInteger(labelCount) || labelCount < 0) {
    throw new RangeError(`labelCount must be a non-negative integer, got: ${labelCount}`);
  }
  if (!Number.isInteger(startCell) || startCell < 1 || startCell > layout.labelsPerPage) {
    throw new RangeError(
      `startCell must be an integer between 1 and ${layout.labelsPerPage} for ${layout.id}, got: ${startCell}`
    );
  }

  if (labelCount === 0) {
    return {
      format: layout.id,
      labelsPerPage: layout.labelsPerPage,
      startCell,
      pageCount: 0,
      slots: [],
    };
  }

  const startOffset = startCell - 1;
  const totalSlotsNeeded = startOffset + labelCount;
  const pageCount = Math.ceil(totalSlotsNeeded / layout.labelsPerPage);

  const slots = [];
  for (let i = 0; i < labelCount; i += 1) {
    const absoluteSlot = startOffset + i;
    const pageIndex = Math.floor(absoluteSlot / layout.labelsPerPage);
    const cellIndex = absoluteSlot % layout.labelsPerPage;
    slots.push({
      labelIndex: i,
      pageIndex,
      cellIndex,
      cellNumber: cellIndex + 1,
    });
  }

  return {
    format: layout.id,
    labelsPerPage: layout.labelsPerPage,
    startCell,
    pageCount,
    slots,
  };
}
