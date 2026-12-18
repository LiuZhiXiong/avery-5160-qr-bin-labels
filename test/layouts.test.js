import { describe, expect, it } from 'vitest';
import {
  LAYOUTS,
  calculatePagination,
  getCellRect,
  getLayout,
  mmToPt,
  ptToMm,
} from '../src/layouts.js';

describe('layouts geometry & calibration math', () => {
  it('converts millimeters to exact PostScript points and back', () => {
    expect(mmToPt(25.4)).toBeCloseTo(72, 10);
    expect(mmToPt(215.9)).toBeCloseTo(612, 10);
    expect(mmToPt(279.4)).toBeCloseTo(792, 10);
    expect(mmToPt(66.675)).toBeCloseTo(189, 10);
    expect(mmToPt(4.7625)).toBeCloseTo(13.5, 10);
    expect(mmToPt(3.175)).toBeCloseTo(9, 10);
    expect(mmToPt(12.7)).toBeCloseTo(36, 10);
    expect(mmToPt(101.6)).toBeCloseTo(288, 10);
    expect(mmToPt(152.4)).toBeCloseTo(432, 10);
    expect(ptToMm(72)).toBeCloseTo(25.4, 10);
    expect(ptToMm(mmToPt(69.85))).toBeCloseTo(69.85, 10);
  });

  it('rejects non-finite unit conversion values', () => {
    expect(() => mmToPt(Number.NaN)).toThrow(TypeError);
    expect(() => mmToPt(Number.POSITIVE_INFINITY)).toThrow(TypeError);
    expect(() => ptToMm('10')).toThrow(TypeError);
  });

  it('defines exact Avery 5160 physical geometry and symmetric page margins', () => {
    const layout = getLayout('avery5160');
    expect(layout).toBe(LAYOUTS.avery5160);
    expect(layout.columns).toBe(3);
    expect(layout.rows).toBe(10);
    expect(layout.labelsPerPage).toBe(30);
    expect(layout.pitchXMm).toBeCloseTo(layout.labelWidthMm + layout.gutterXMm, 10);
    expect(layout.pitchYMm).toBeCloseTo(layout.labelHeightMm + layout.gutterYMm, 10);

    // Cell 0 (top-left, R1C1)
    const topLeft = getCellRect('avery5160', 0);
    expect(topLeft.col).toBe(0);
    expect(topLeft.row).toBe(0);
    expect(topLeft.cellNumber).toBe(1);
    expect(topLeft.x).toBeCloseTo(13.5, 10);
    expect(topLeft.y).toBeCloseTo(792 - 36 - 72, 10);
    expect(topLeft.top).toBeCloseTo(756, 10);
    expect(topLeft.width).toBeCloseTo(189, 10);
    expect(topLeft.height).toBeCloseTo(72, 10);

    // Cell 2 (top-right, R1C3): verify exact 13.5 pt right margin symmetry
    const topRight = getCellRect('avery5160', 2);
    expect(topRight.col).toBe(2);
    expect(topRight.row).toBe(0);
    expect(topRight.x).toBeCloseTo(13.5 + 2 * 198, 10);
    expect(612 - topRight.right).toBeCloseTo(13.5, 10);

    // Cell 29 (bottom-right, R10C3): verify exact 36 pt bottom margin symmetry
    const bottomRight = getCellRect('avery5160', 29);
    expect(bottomRight.col).toBe(2);
    expect(bottomRight.row).toBe(9);
    expect(bottomRight.y).toBeCloseTo(36, 10);
    expect(612 - bottomRight.right).toBeCloseTo(13.5, 10);
  });

  it('defines exact 4x6 thermal geometry with 4 mm safe print margin', () => {
    const layout = getLayout('thermal4x6');
    expect(mmToPt(layout.pageWidthMm)).toBeCloseTo(288, 10);
    expect(mmToPt(layout.pageHeightMm)).toBeCloseTo(432, 10);
    expect(layout.labelsPerPage).toBe(1);

    const rect = getCellRect('thermal4x6', 0);
    const marginPt = mmToPt(4);
    expect(rect.x).toBeCloseTo(marginPt, 10);
    expect(rect.y).toBeCloseTo(marginPt, 10);
    expect(rect.width).toBeCloseTo(288 - 2 * marginPt, 10);
    expect(rect.height).toBeCloseTo(432 - 2 * marginPt, 10);
  });

  it('applies millimeter X/Y offsets in the printed-page direction (positive X right, positive Y down)', () => {
    const base = getCellRect('avery5160', 0);
    const shifted = getCellRect('avery5160', 0, { offsetXmm: 2.5, offsetYmm: 3.0 });

    expect(shifted.x - base.x).toBeCloseTo(mmToPt(2.5), 10);
    // In PDF bottom-left coordinates, shifting DOWN subtracts from y
    expect(shifted.y - base.y).toBeCloseTo(-mmToPt(3.0), 10);

    const negative = getCellRect('thermal4x6', 0, { offsetXmm: -1.5, offsetYmm: -2.0 });
    const thermalBase = getCellRect('thermal4x6', 0);
    expect(negative.x - thermalBase.x).toBeCloseTo(-mmToPt(1.5), 10);
    expect(negative.y - thermalBase.y).toBeCloseTo(mmToPt(2.0), 10);
  });

  it('computes pagination accurately with startCell and multi-page overflow', () => {
    const single = calculatePagination(30, 'avery5160', 1);
    expect(single.pageCount).toBe(1);
    expect(single.slots[0]).toEqual({ labelIndex: 0, pageIndex: 0, cellIndex: 0, cellNumber: 1 });
    expect(single.slots[29]).toEqual({ labelIndex: 29, pageIndex: 0, cellIndex: 29, cellNumber: 30 });

    const partial = calculatePagination(10, 'avery5160', 25);
    expect(partial.pageCount).toBe(2);
    expect(partial.slots[0]).toEqual({ labelIndex: 0, pageIndex: 0, cellIndex: 24, cellNumber: 25 });
    expect(partial.slots[5]).toEqual({ labelIndex: 5, pageIndex: 0, cellIndex: 29, cellNumber: 30 });
    expect(partial.slots[6]).toEqual({ labelIndex: 6, pageIndex: 1, cellIndex: 0, cellNumber: 1 });
    expect(partial.slots[9]).toEqual({ labelIndex: 9, pageIndex: 1, cellIndex: 3, cellNumber: 4 });

    const thermal = calculatePagination(4, 'thermal4x6', 1);
    expect(thermal.pageCount).toBe(4);
    expect(thermal.slots.map((s) => s.pageIndex)).toEqual([0, 1, 2, 3]);
  });

  it('rejects unsupported formats and out-of-range cell indices', () => {
    expect(() => getLayout('unknown')).toThrow(/Unsupported label format/);
    expect(() => getCellRect('avery5160', -1)).toThrow(RangeError);
    expect(() => getCellRect('avery5160', 30)).toThrow(RangeError);
    expect(() => calculatePagination(5, 'avery5160', 0)).toThrow(RangeError);
    expect(() => calculatePagination(5, 'avery5160', 31)).toThrow(RangeError);
    expect(() => calculatePagination(5, 'thermal4x6', 2)).toThrow(RangeError);
  });
});
