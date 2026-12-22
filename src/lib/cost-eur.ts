/**
 * Euro cost of an item (for dm / German shop items), saved next to the dollar cost.
 * The Prisma client may not know this column yet, so it is read and written with SQL.
 */
import { prisma } from "@/lib/prisma";

let columnReady: Promise<boolean> | null = null;

export function ensureCostEurColumn() {
  if (!columnReady) {
    columnReady = prisma
      .$executeRawUnsafe(
        `ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "costEur" DECIMAL(12,2) NOT NULL DEFAULT 0`
      )
      .then(() => true)
      .catch(() => {
        columnReady = null;
        return false;
      });
  }
  return columnReady;
}

/** Save the euro cost of one item. Never throws. */
export async function setProductCostEur(productId: string, costEur: unknown) {
  const eur = Number(costEur);
  if (!productId || !Number.isFinite(eur) || eur < 0) return;
  try {
    if (!(await ensureCostEurColumn())) return;
    await prisma.$executeRawUnsafe(
      `UPDATE "Product" SET "costEur" = $1 WHERE id = $2`,
      Math.round(eur * 100) / 100,
      productId
    );
  } catch (error) {
    console.error("Saving euro cost failed", error);
  }
}

export async function getProductCostEur(productId: string) {
  try {
    if (!(await ensureCostEurColumn())) return 0;
    const rows = (await prisma.$queryRawUnsafe(
      `SELECT "costEur"::float AS eur FROM "Product" WHERE id = $1`,
      productId
    )) as { eur: number }[];
    return Number(rows[0]?.eur) || 0;
  } catch {
    return 0;
  }
}

/** Euro cost of just these items (one request). */
export async function loadCostEurFor(ids: string[]) {
  const map = new Map<string, number>();
  if (!ids.length) return map;
  try {
    const rows = (await prisma.$queryRawUnsafe(
      `SELECT id, "costEur"::float AS eur FROM "Product" WHERE id = ANY($1)`,
      ids
    )) as { id: string; eur: number }[];
    for (const row of rows) map.set(row.id, Number(row.eur) || 0);
  } catch {
    /* column missing or offline */
  }
  return map;
}

/** Euro cost of every item that has one (id -> euros). Gives up after 3 s (offline). */
export async function loadCostEurMap() {
  const empty = new Map<string, number>();
  return Promise.race([
    loadCostEurMapNow(),
    new Promise<Map<string, number>>((resolve) => setTimeout(() => resolve(empty), 3000)),
  ]);
}

async function loadCostEurMapNow() {
  const map = new Map<string, number>();
  try {
    if (!(await ensureCostEurColumn())) return map;
    const rows = (await prisma.$queryRawUnsafe(
      `SELECT id, "costEur"::float AS eur FROM "Product" WHERE "costEur" > 0`
    )) as { id: string; eur: number }[];
    for (const row of rows) map.set(row.id, Number(row.eur) || 0);
  } catch {
    /* offline: the list shows — for euro cost */
  }
  return map;
}
