export type LabelFormat = 'avery5160' | 'thermal4x6';

export type QrErrorCorrectionLevel = 'L' | 'M' | 'Q' | 'H';

export interface LayoutSpec {
  readonly id: LabelFormat;
  readonly name: string;
  readonly pageWidthMm: number;
  readonly pageHeightMm: number;
  readonly columns: number;
  readonly rows: number;
  readonly labelsPerPage: number;
  readonly labelWidthMm: number;
  readonly labelHeightMm: number;
  readonly marginTopMm: number;
  readonly marginLeftMm: number;
  readonly gutterXMm: number;
  readonly gutterYMm: number;
  readonly pitchXMm: number;
  readonly pitchYMm: number;
  readonly safeMarginMm: number;
}

export interface OffsetOptions {
  offsetXmm?: number;
  offsetYmm?: number;
}

export interface CellRect {
  x: number;
  y: number;
  width: number;
  height: number;
  right: number;
  top: number;
  col: number;
  row: number;
  cellNumber: number;
  leftMm: number;
  topMm: number;
  bottomMm: number;
  widthMm: number;
  heightMm: number;
}

export interface PaginationSlot {
  labelIndex: number;
  pageIndex: number;
  cellIndex: number;
  cellNumber: number;
}

export interface PaginationResult {
  format: LabelFormat;
  labelsPerPage: number;
  startCell: number;
  pageCount: number;
  slots: PaginationSlot[];
}

export interface BinInput {
  id?: string;
  title?: string;
  location?: string;
  items?: string;
  qr?: string;
  copies?: number;
}

export interface BinRecord {
  id: string;
  title: string;
  location: string;
  items: string;
  qr: string;
  copies: number;
}

export interface GenerateLabelsOptions extends OffsetOptions {
  format?: LabelFormat;
  startCell?: number;
  qrErrorCorrection?: QrErrorCorrectionLevel;
  showGuides?: boolean;
}

export interface CalibrationSheetOptions extends OffsetOptions {
  format?: LabelFormat;
}

export interface GeneratedPdfResult {
  pdfBytes: Uint8Array;
  pageCount: number;
  labelCount: number;
  format: LabelFormat;
}

export const MM_PER_INCH: number;
export const PT_PER_INCH: number;
export const LAYOUTS: Readonly<Record<LabelFormat, LayoutSpec>>;

export function mmToPt(mm: number): number;
export function ptToMm(pt: number): number;
export function getLayout(format?: LabelFormat | string): LayoutSpec;
export function normalizeOffsets(options?: OffsetOptions): {
  offsetXmm: number;
  offsetYmm: number;
};
export function getCellRect(
  format: LabelFormat | string,
  cellIndex: number,
  options?: OffsetOptions
): CellRect;
export function calculatePagination(
  labelCount: number,
  format?: LabelFormat | string,
  startCell?: number
): PaginationResult;

export function parseCsvRows(input: string | Uint8Array): string[][];
export function parseBinsCsv(input: string | Uint8Array): BinRecord[];
export function expandBinCopies(bins: BinInput[]): BinRecord[];

export function sanitizeWinAnsi(value: unknown): string;
export function wrapText(
  rawText: string,
  font: { widthOfTextAtSize(text: string, size: number): number },
  fontSize: number,
  maxWidth: number,
  maxLines: number
): string[];
export function generateLabelsPdf(
  bins: BinInput[],
  options?: GenerateLabelsOptions
): Promise<GeneratedPdfResult>;
export function generateCalibrationSheetPdf(
  options?: CalibrationSheetOptions
): Promise<GeneratedPdfResult>;
