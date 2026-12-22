import { getMeta, setMeta } from "@/lib/local-db";

/** Size of one sticker on the label roll, in millimetres. */
export type LabelSize = {
  widthMm: number;
  heightMm: number;
  gapMm: number;
};

/** The original blue roll: 40 × 30 mm with a 2 mm gap. */
export const DEFAULT_LABEL_SIZE: LabelSize = { widthMm: 40, heightMm: 30, gapMm: 2 };

export const LABEL_LIMITS = {
  widthMm: { min: 20, max: 100 },
  heightMm: { min: 15, max: 150 },
  gapMm: { min: 0, max: 10 },
} as const;

const META_KEY = "label_size";

function clampMm(value: unknown, key: keyof LabelSize) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const { min, max } = LABEL_LIMITS[key];
  if (n < min || n > max) return null;
  return Math.round(n * 10) / 10;
}

/** Checks a size sent by the form. Returns an error message for bad values. */
export function parseLabelSize(input: unknown): LabelSize | string {
  const body = (input ?? {}) as Record<string, unknown>;
  const widthMm = clampMm(body.widthMm, "widthMm");
  const heightMm = clampMm(body.heightMm, "heightMm");
  const gapMm = clampMm(body.gapMm, "gapMm");
  const { widthMm: w, heightMm: h, gapMm: g } = LABEL_LIMITS;
  if (widthMm === null) return `Width must be between ${w.min} and ${w.max} mm.`;
  if (heightMm === null) return `Height must be between ${h.min} and ${h.max} mm.`;
  if (gapMm === null) return `Gap must be between ${g.min} and ${g.max} mm.`;
  return { widthMm, heightMm, gapMm };
}

/** The label size saved on this computer (the one the label printer is plugged into). */
export function readLabelSize(): LabelSize {
  try {
    const raw = getMeta(META_KEY);
    if (!raw) return DEFAULT_LABEL_SIZE;
    const parsed = parseLabelSize(JSON.parse(raw));
    return typeof parsed === "string" ? DEFAULT_LABEL_SIZE : parsed;
  } catch {
    return DEFAULT_LABEL_SIZE;
  }
}

export function writeLabelSize(size: LabelSize) {
  setMeta(META_KEY, JSON.stringify(size));
}
