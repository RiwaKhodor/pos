import { authErrorResponse, requireRole } from "@/lib/auth";
import { bustCache } from "@/lib/data-cache";
import { Role } from "@/lib/roles";
import { prisma } from "@/lib/prisma";
import { jsonMoney } from "@/lib/money";
import { invalidateStoreNameCache } from "@/lib/store";
import { setStoreNameCookie } from "@/lib/store-cookie";
import { DEFAULT_EUR_TO_USD, DEFAULT_USD_TO_LBP } from "@/lib/fx";
import { RECEIPT_PHONE } from "@/lib/store-info";
import {
  loadUnlimitedStock,
  loadWholesaleCostPlus,
  loadWholesaleOfNormalPercent,
  readCachedSettings,
  writeCachedSettings,
} from "@/lib/catalog-cache";
import { isDbUnavailable } from "@/lib/db-unavailable";
import { queueOp, dropOp } from "@/lib/offline-ops";
import { syncPendingSales } from "@/lib/sync-sales";
import { notifyOwners } from "@/lib/push";

export async function GET() {
  try {
    await requireRole(Role.OWNER);
    // All at once: the database is far away (~2 s per request).
    let [settings, wholesaleOfNormalPercent, wholesaleCostPlus, unlimitedStock] =
      await Promise.all([
        prisma.storeSettings.findUnique({ where: { id: "default" } }),
        loadWholesaleOfNormalPercent(),
        loadWholesaleCostPlus(),
        loadUnlimitedStock(),
      ]);
    if (!settings) {
      settings = await prisma.storeSettings.create({
        data: { id: "default" },
      });
    }
    return jsonMoney({
      settings: {
        ...settings,
        addItemPasswordHash: undefined,
        wholesaleOfNormalPercent,
        wholesaleCostPlus,
        unlimitedStock,
      },
    });
  } catch (error) {
    if (!isDbUnavailable(error)) return authErrorResponse(error);
    const cached = readCachedSettings();
    return jsonMoney({ settings: cached });
  }
}

export async function PUT(request: Request) {
  try {
    await requireRole(Role.OWNER);
    const body = await request.json();

    const rate = Number(body.usdToLbpRate ?? DEFAULT_USD_TO_LBP);
    const usdToLbpRate =
      Number.isFinite(rate) && rate > 0 ? rate : DEFAULT_USD_TO_LBP;
    const euroRate = Number(body.eurToUsdRate ?? DEFAULT_EUR_TO_USD);
    const eurToUsdRate =
      Number.isFinite(euroRate) && euroRate > 0 ? euroRate : DEFAULT_EUR_TO_USD;
    const storeName = String(body.storeName || "VANO").trim() || "VANO";
    const percent = (value: unknown) => {
      const n = Number(value ?? 0);
      if (!Number.isFinite(n) || n < 0) return 0;
      return Math.min(n, 100);
    };
    const discounts = {
      discAbove500: percent(body.discAbove500),
      discAbove1000: percent(body.discAbove1000),
      discAbove3000: percent(body.discAbove3000),
      discAbove5000: percent(body.discAbove5000),
      discAbove7000: percent(body.discAbove7000),
      discAbove10000: percent(body.discAbove10000),
    };
    // Empty / missing means "keep what is saved" — never silently reset to 0.
    const rawWs = body.wholesaleOfNormalPercent;
    const wholesaleOfNormalPercent =
      rawWs === undefined ||
      rawWs === null ||
      String(rawWs).trim() === "" ||
      !Number.isFinite(Number(rawWs))
        ? await loadWholesaleOfNormalPercent()
        : percent(rawWs);
    // Wholesale = Cost $ + amount. Empty / missing keeps the saved amount; 0 turns it off.
    const rawPlus = body.wholesaleCostPlus;
    const wholesaleCostPlus =
      rawPlus === undefined ||
      rawPlus === null ||
      String(rawPlus).trim() === "" ||
      !Number.isFinite(Number(rawPlus))
        ? await loadWholesaleCostPlus()
        : Math.min(1000, Math.max(0, Math.round(Number(rawPlus) * 100) / 100));
    // Unlimited quantity: only changes when the form sends it.
    const unlimitedStock =
      typeof body.unlimitedStock === "boolean" ? body.unlimitedStock : await loadUnlimitedStock();

    const cached = readCachedSettings();
    let storedAddress = cached?.address ?? null;
    try {
      const current = await prisma.storeSettings.findUnique({
        where: { id: "default" },
        select: { address: true },
      });
      if (current) storedAddress = current.address;
    } catch (error) {
      if (!isDbUnavailable(error)) throw error;
    }
    const address =
      body.address === undefined
        ? storedAddress
        : body.address
          ? String(body.address)
          : null;

    const snapshot = {
      storeName,
      currency: "USD",
      usdToLbpRate,
      eurToUsdRate,
      taxRate: Number(body.taxRate ?? 0),
      address,
      phone: body.phone ? String(body.phone).trim() : RECEIPT_PHONE,
      receiptFooter: body.receiptFooter ? String(body.receiptFooter) : null,
      ...discounts,
      wholesaleOfNormalPercent,
      wholesaleCostPlus,
      unlimitedStock,
    };
    writeCachedSettings(snapshot);

    try {
      await prisma.$executeRawUnsafe(
        `ALTER TABLE "StoreSettings" ADD COLUMN IF NOT EXISTS "eurToUsdRate" DECIMAL(12,4) NOT NULL DEFAULT 1`
      );
    } catch {
      /* column exists, or database is offline */
    }
    try {
      await prisma.$executeRawUnsafe(
        `ALTER TABLE "StoreSettings" ADD COLUMN IF NOT EXISTS "wholesaleOfNormalPercent" DECIMAL(8,4) NOT NULL DEFAULT 0`
      );
    } catch {
      /* column exists, or database is offline */
    }

    try {
      const {
        wholesaleOfNormalPercent: _ws,
        wholesaleCostPlus: _plus,
        unlimitedStock: _unlimited,
        ...dbFields
      } = snapshot;
      await prisma.storeSettings.upsert({
        where: { id: "default" },
        update: dbFields,
        create: { id: "default", ...dbFields },
      });
      try {
        await prisma.$executeRawUnsafe(
          `UPDATE "StoreSettings" SET "wholesaleOfNormalPercent" = ${Number(wholesaleOfNormalPercent)} WHERE id = 'default'`
        );
      } catch {
        /* column missing until ALTER above succeeds */
      }
      try {
        await loadWholesaleCostPlus(); // makes sure the column exists
        await prisma.$executeRawUnsafe(
          `UPDATE "StoreSettings" SET "wholesaleCostPlus" = $1 WHERE id = 'default'`,
          Number(wholesaleCostPlus)
        );
        await loadUnlimitedStock(); // makes sure the column exists
        await prisma.$executeRawUnsafe(
          `UPDATE "StoreSettings" SET "unlimitedStock" = $1 WHERE id = 'default'`,
          unlimitedStock
        );
      } catch {
        /* offline: the queued save below carries it */
      }
      dropOp("settings:default");
    } catch (error) {
      if (!isDbUnavailable(error)) throw error;
      queueOp("settings:default", "settings", snapshot);
    }
    void syncPendingSales();
    invalidateStoreNameCache();
    bustCache("settings");
    notifyOwners({
      title: "Preferences updated",
      body: `${storeName}: tax ${snapshot.taxRate}% · L.L ${usdToLbpRate} · € ${eurToUsdRate} · WS ${wholesaleCostPlus > 0 ? `cost + $${wholesaleCostPlus}` : `${wholesaleOfNormalPercent}% of normal`} · discounts ${discounts.discAbove500}% / ${discounts.discAbove1000}% / ${discounts.discAbove3000}% / ${discounts.discAbove5000}% / ${discounts.discAbove7000}% / ${discounts.discAbove10000}%`,
      url: "/owner",
      tag: `settings:${Date.now()}`,
    });
    const response = jsonMoney({ settings: snapshot });
    setStoreNameCookie(response, snapshot.storeName);
    return response;
  } catch (error) {
    return authErrorResponse(error);
  }
}
