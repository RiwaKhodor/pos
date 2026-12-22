"use client";

import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { DEFAULT_EUR_TO_USD, DEFAULT_USD_TO_LBP, formatIntInput, formatRate } from "@/lib/fx";
import { RECEIPT_PHONE } from "@/lib/store-info";

type Settings = {
  storeName: string;
  usdToLbpRate: number;
  eurToUsdRate: number;
  taxRate: number;
  phone: string | null;
  receiptFooter: string | null;
  discAbove500: number;
  discAbove1000: number;
  discAbove3000: number;
  discAbove5000: number;
  discAbove7000: number;
  discAbove10000: number;
  wholesaleOfNormalPercent: number;
  wholesaleCostPlus?: number;
  unlimitedStock?: boolean;
};

export function SettingsForm({ settings }: { settings: Settings }) {
  const router = useRouter();
  const [form, setForm] = useState({
    storeName: settings.storeName,
    usdToLbpRate: String(settings.usdToLbpRate || DEFAULT_USD_TO_LBP),
    eurToUsdRate: String(settings.eurToUsdRate || DEFAULT_EUR_TO_USD),
    taxRate: String(settings.taxRate),
    phone: settings.phone || RECEIPT_PHONE,
    receiptFooter: settings.receiptFooter || "",
    discAbove500: String(settings.discAbove500 || ""),
    discAbove1000: String(settings.discAbove1000 || ""),
    discAbove3000: String(settings.discAbove3000 || ""),
    discAbove5000: String(settings.discAbove5000 || ""),
    discAbove7000: String(settings.discAbove7000 || ""),
    discAbove10000: String(settings.discAbove10000 || ""),
    wholesaleOfNormalPercent: String(settings.wholesaleOfNormalPercent || ""),
    wholesaleCostPlus: String(settings.wholesaleCostPlus || ""),
  });
  const [unlimitedStock, setUnlimitedStock] = useState(settings.unlimitedStock === true);
  // The page may render from a stale local cache; load the real saved %.
  useEffect(() => {
    void fetch("/api/settings")
      .then((res) => res.json())
      .then((data) => {
        const pct = Number(data.settings?.wholesaleOfNormalPercent);
        if (typeof data.settings?.unlimitedStock === "boolean") {
          setUnlimitedStock(data.settings.unlimitedStock);
        }
        const plus = Number(data.settings?.wholesaleCostPlus);
        setForm((prev) => ({
          ...prev,
          ...(Number.isFinite(pct) && pct > 0 && String(prev.wholesaleOfNormalPercent).trim() === ""
            ? { wholesaleOfNormalPercent: String(pct) }
            : {}),
          ...(Number.isFinite(plus) && plus > 0 && String(prev.wholesaleCostPlus).trim() === ""
            ? { wholesaleCostPlus: String(plus) }
            : {}),
        }));
      })
      .catch(() => undefined);
  }, []);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setMessage("");
    setError("");
    const res = await fetch("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        storeName: form.storeName,
        usdToLbpRate: Number(
          String(form.usdToLbpRate || DEFAULT_USD_TO_LBP).replace(/,/g, "")
        ),
        eurToUsdRate: Number(String(form.eurToUsdRate || DEFAULT_EUR_TO_USD).replace(/,/g, "")),
        taxRate: Number(form.taxRate || 0),
        phone: form.phone.trim() || RECEIPT_PHONE,
        receiptFooter: form.receiptFooter || null,
        discAbove500: Number(form.discAbove500 || 0),
        discAbove1000: Number(form.discAbove1000 || 0),
        discAbove3000: Number(form.discAbove3000 || 0),
        discAbove5000: Number(form.discAbove5000 || 0),
        discAbove7000: Number(form.discAbove7000 || 0),
        discAbove10000: Number(form.discAbove10000 || 0),
        // Empty box = keep the saved % (server will not reset it to 0).
        wholesaleOfNormalPercent:
          String(form.wholesaleOfNormalPercent).trim() === ""
            ? null
            : Number(form.wholesaleOfNormalPercent),
        unlimitedStock,
        // Empty box = keep the saved amount. Type 0 to turn the cost rule off.
        wholesaleCostPlus:
          String(form.wholesaleCostPlus).trim() === ""
            ? null
            : Number(form.wholesaleCostPlus),
      }),
    });
    const data = await res.json();
    if (!res.ok && res.status < 500) {
      setError(data.error || "Failed to save");
      return;
    }
    setMessage("Preferences saved");
    const saved = Number(data.settings?.wholesaleOfNormalPercent);
    if (Number.isFinite(saved)) {
      setForm((prev) => ({
        ...prev,
        wholesaleOfNormalPercent: saved > 0 ? String(saved) : "",
      }));
    }
    const savedPlus = Number(data.settings?.wholesaleCostPlus);
    if (Number.isFinite(savedPlus)) {
      setForm((prev) => ({
        ...prev,
        wholesaleCostPlus: savedPlus > 0 ? String(savedPlus) : "",
      }));
    }
    router.refresh();
  }

  const ratePreview = Number(
    String(form.usdToLbpRate || DEFAULT_USD_TO_LBP).replace(/,/g, "")
  );

  return (
    <div className="desk-panel">
      <div className="mb-3 text-sm font-bold">Preferences</div>
      <p className="mb-3 text-sm">
        <a className="underline" href="/settings/notifications">
          Notifications
        </a>
      </p>
      <form onSubmit={onSubmit} className="max-w-xl space-y-3">
        <div className="desk-form-row">
          <label htmlFor="storeName">Store Name</label>
          <input
            id="storeName"
            required
            value={form.storeName}
            onChange={(e) => setForm({ ...form, storeName: e.target.value })}
          />
        </div>

        <fieldset className="desk-fieldset">
          <legend>Currencies</legend>
          <p className="mb-2 text-[11px] text-slate-500">
            Prices are in US Dollars. Customers can pay in Dollars or Lebanese
            Lira (L.L). Change is shown in both.
          </p>
          <div className="mb-2 grid grid-cols-2 gap-2 text-xs">
            <div className="border border-[#aaa] bg-white px-3 py-2">
              US Dollars ($)
            </div>
            <div className="border border-[#aaa] bg-white px-3 py-2">
              Lebanese Lira (L.L)
            </div>
          </div>
          <div className="desk-form-row">
            <label htmlFor="rate">USD → L.L rate</label>
            <input
              id="rate"
              inputMode="numeric"
              autoComplete="off"
              required
              value={formatIntInput(form.usdToLbpRate)}
              onChange={(e) =>
                setForm({ ...form, usdToLbpRate: formatIntInput(e.target.value) })
              }
            />
          </div>
          <p className="text-[11px] text-slate-500">
            1 Dollar = {formatRate(ratePreview || DEFAULT_USD_TO_LBP)} L.L
          </p>
          <div className="desk-form-row mt-2">
            <label htmlFor="eurRate">Euro → Dollar rate</label>
            <input
              id="eurRate"
              type="number"
              step="0.0001"
              min="0.0001"
              required
              value={form.eurToUsdRate}
              onChange={(e) => setForm({ ...form, eurToUsdRate: e.target.value })}
            />
          </div>
          <p className="text-[11px] text-slate-500">
            1 Euro = {Number(form.eurToUsdRate || DEFAULT_EUR_TO_USD)} Dollars.
            When a German shop price is found on a barcode, Cost fills as Euro ×
            this rate. Normal Price stays for you to type.
          </p>
        </fieldset>

        <div className="desk-form-row">
          <label htmlFor="tax">Tax %</label>
          <input
            id="tax"
            type="number"
            step="0.01"
            value={form.taxRate}
            onChange={(e) => setForm({ ...form, taxRate: e.target.value })}
          />
          <p className="text-[11px] text-slate-500">
            Added on top of the sale at payment. Item prices stay the same.
          </p>
        </div>

        <div className="desk-form-row">
          <label htmlFor="phone">Receipt phone</label>
          <input
            id="phone"
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
            placeholder={RECEIPT_PHONE}
          />
        </div>

        <fieldset className="desk-fieldset">
          <legend>Wholesale from normal price</legend>
          <p className="mb-2 text-[11px] text-slate-500">
            This fills Wholesale Price on each item from that item’s Normal
            Price. Wholesale = Normal × this % ÷ 100. Example: Normal $10 and
            80 → Wholesale $8. Save here first, then type the Normal Price on
            New Item. You can still type a different wholesale on one item.
          </p>
          <div className="desk-form-row">
            <label htmlFor="wsOfNormal">Wholesale % of normal</label>
            <input
              id="wsOfNormal"
              type="number"
              min="0"
              max="100"
              step="0.01"
              value={form.wholesaleOfNormalPercent}
              placeholder="0"
              onChange={(e) =>
                setForm({
                  ...form,
                  wholesaleOfNormalPercent: e.target.value,
                })
              }
            />
          </div>
          <p className="mb-2 mt-3 text-[11px] text-slate-500">
            Or base wholesale on the cost: Wholesale = Cost $ + this amount, rounded
            up to .00 / .25 / .50 / .75. Example: Cost $4.10 and 0.50 → Wholesale
            $4.75. When this is set, it is used instead of the % above. Type 0 to
            turn it off.
          </p>
          <div className="desk-form-row">
            <label htmlFor="wsCostPlus">Wholesale = Cost $ +</label>
            <input
              id="wsCostPlus"
              type="number"
              min="0"
              step="0.01"
              value={form.wholesaleCostPlus}
              placeholder="0"
              onChange={(e) =>
                setForm({
                  ...form,
                  wholesaleCostPlus: e.target.value,
                })
              }
            />
          </div>
        </fieldset>

        <fieldset className="desk-fieldset">
          <legend>POS quantity</legend>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={unlimitedStock}
              onChange={(e) => setUnlimitedStock(e.target.checked)}
            />
            Unlimited quantity — sell any amount, even when stock is 0
          </label>
          <p className="mt-1 text-[11px] text-slate-500">
            On: the POS never stops a sale for stock. Stock still goes down and
            stops at 0; units sold past it are costed at the item&apos;s cost. Off:
            the POS only sells what is on hand.
          </p>
        </fieldset>

        <fieldset className="desk-fieldset">
          <legend>Wholesale receipt discount</legend>
          <p className="mb-2 text-[11px] text-slate-500">
            When POS is set to Wholesale — % off receipt, these percents come
            off the normal prices after the receipt reaches that amount. An
            item can cap that with Max discount %. On a mixed receipt, press
            Fixed WS Price on a line to sell that item at its wholesale price
            instead of this %.
          </p>
          {(
            [
              ["discAbove10000", "Above $10,000"],
              ["discAbove7000", "Above $7,000"],
              ["discAbove5000", "Above $5,000"],
              ["discAbove3000", "Above $3,000"],
              ["discAbove1000", "Above $1,000"],
              ["discAbove500", "Above $500"],
            ] as const
          ).map(([key, label]) => (
            <div className="desk-form-row" key={key}>
              <label htmlFor={key}>{label} %</label>
              <input
                id={key}
                type="number"
                min="0"
                max="100"
                step="0.01"
                value={form[key]}
                placeholder="0"
                onChange={(e) => setForm({ ...form, [key]: e.target.value })}
              />
            </div>
          ))}
        </fieldset>

        <div className="desk-form-row">
          <label htmlFor="footer">Receipt Footer</label>
          <textarea
            id="footer"
            rows={3}
            value={form.receiptFooter}
            onChange={(e) =>
              setForm({ ...form, receiptFooter: e.target.value })
            }
          />
        </div>
        <button type="submit" className="desk-btn">
          Save
        </button>
      </form>
      {message ? <p className="mt-2 text-sm text-emerald-700">{message}</p> : null}
      {error ? <p className="mt-2 text-sm text-red-600">{error}</p> : null}
    </div>
  );
}
