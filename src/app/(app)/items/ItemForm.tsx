"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Barcode } from "@/components/Barcode";
import { isCompleteBarcode } from "@/lib/gtin";
import { customsFromContainer } from "@/lib/container-duty";
import { DEFAULT_EUR_TO_USD, eurToUsd, formatUsd, roundMoney } from "@/lib/fx";
import { Role } from "@/lib/roles";
import { calculatedWholesalePrice } from "@/lib/wholesale";

type Category = { id: string; name: string };
type ContainerOption = {
  id: string;
  code: string;
  name: string;
  cost: number;
  totalDuty: number;
};

export type ItemLot = {
  id?: string;
  containerId: string;
  quantity: string;
  costEur: string;
  cost: string;
  customsDuty: string;
};

export type ItemFormValues = {
  id?: string;
  name: string;
  sku: string;
  barcode: string;
  unit: string;
  categoryId: string;
  containerId: string;
  price: string;
  cost: string;
  customsDuty: string;
  wholesalePrice: string;
  onlinePrice: string;
  retailPrice: string;
  maxDiscountPercent: string;
  wholesaleMinQty: string;
  wholesaleMaxQty: string;
  stock: string;
  lowStockAt: string;
  maxStock: string;
  active: boolean;
  showInPos: boolean;
  trackQty: boolean;
  description: string;
};

const emptyForm: ItemFormValues = {
  name: "",
  sku: "",
  barcode: "",
  unit: "Pcs",
  categoryId: "",
  containerId: "",
  price: "",
  cost: "0",
  customsDuty: "0",
  wholesalePrice: "0",
  onlinePrice: "",
  retailPrice: "",
  maxDiscountPercent: "",
  wholesaleMinQty: "",
  wholesaleMaxQty: "0",
  stock: "0",
  lowStockAt: "",
  maxStock: "0",
  active: true,
  showInPos: true,
  trackQty: true,
  description: "",
};

export function ItemForm({
  categories,
  containers,
  initial,
  initialLots,
  initialRules,
  mode,
  role = Role.OWNER,
}: {
  categories: Category[];
  containers: ContainerOption[];
  initial?: Partial<ItemFormValues>;
  initialLots?: ItemLot[];
  /** Preferences read from this PC's copy, so the form is right from the first keystroke. */
  initialRules?: {
    eurToUsdRate: number;
    wholesaleOfNormalPercent: number;
    wholesaleCostPlus: number;
  };
  mode: "create" | "edit";
  role?: Role;
}) {
  const isOwner = role === Role.OWNER;
  const fullItemForm = isOwner || mode === "create";
  const homeHref = "/items";
  const router = useRouter();
  const barcodeRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const lookupSeq = useRef(0);
  const lastLookupCode = useRef("");
  // Barcode that found no name; the background search may still find it.
  const [waitingBarcode, setWaitingBarcode] = useState<string | null>(null);
  const barcodeLookupTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [form, setForm] = useState<ItemFormValues>({
    ...emptyForm,
    ...initial,
  });
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [scanHint, setScanHint] = useState(
    mode === "create"
      ? "Scan or type the barcode — lookup starts when the code is complete. Leave barcode empty and the system can create one. To add more of an item you already have, type its name or item code and press Enter."
      : ""
  );
  const [labelCopies, setLabelCopies] = useState("1");
  const [saving, setSaving] = useState(false);
  const [catalogMatches, setCatalogMatches] = useState<
    { name: string; description: string; priceUsd?: number; priceEur?: number }[]
  >([]);
  const [printLabel, setPrintLabel] = useState<{
    name: string;
    price: number;
    barcode: string;
    quantity: number;
  } | null>(null);
  const [printingLabel, setPrintingLabel] = useState(false);
  const [eurToUsdRate, setEurToUsdRate] = useState(
    initialRules?.eurToUsdRate && initialRules.eurToUsdRate > 0
      ? initialRules.eurToUsdRate
      : DEFAULT_EUR_TO_USD
  );
  const [wholesaleOfNormalPercent, setWholesaleOfNormalPercent] = useState(
    initialRules?.wholesaleOfNormalPercent || 0
  );
  const [wholesaleCostPlus, setWholesaleCostPlus] = useState(
    initialRules?.wholesaleCostPlus || 0
  );
  const [arrivalOf, setArrivalOf] = useState<string | null>(null);
  const [lotRows, setLotRows] = useState<ItemLot[]>(
    initialLots && initialLots.length > 0
      ? initialLots.map((lot) => ({ ...lot, costEur: lot.costEur || "" }))
      : [
          {
            containerId: initial?.containerId || "",
            quantity: initial?.stock || "0",
            costEur: "",
            cost: initial?.cost || "0",
            customsDuty: initial?.customsDuty || "0",
          },
        ]
  );
  // Latest form values, read by the barcode check when its slow answer arrives.
  const formRef = useRef(form);
  const lotRowsRef = useRef(lotRows);
  useEffect(() => {
    formRef.current = form;
    lotRowsRef.current = lotRows;
  }, [form, lotRows]);
  useEffect(() => {
    if (mode === "create") {
      barcodeRef.current?.focus();
    }
  }, [mode]);

  // If the € → $ rate arrives (or changes) after a euro cost was typed, redo Cost $.
  const lastRate = useRef(eurToUsdRate);
  useEffect(() => {
    if (lastRate.current === eurToUsdRate) return;
    lastRate.current = eurToUsdRate;
    setLotRows((rows) =>
      rows.map((row) => {
        const eur = Number(row.costEur);
        if (!(eur > 0)) return row;
        const usd = String(eurToUsd(eur, eurToUsdRate));
        if (usd === row.cost) return row;
        const next = { ...row, cost: usd };
        const duty = dutyFor(next.containerId, usd);
        if (duty != null) next.customsDuty = String(duty);
        return next;
      })
    );
    // dutyFor only reads the containers list, which does not change here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eurToUsdRate]);

  useEffect(() => {
    void fetch("/api/auth/me")
      .then((res) => res.json())
      .then((data) => {
        const pct = Number(data.wholesaleOfNormalPercent);
        if (Number.isFinite(pct) && pct > 0) setWholesaleOfNormalPercent(pct);
        const plus = Number(data.wholesaleCostPlus);
        if (Number.isFinite(plus) && plus > 0) setWholesaleCostPlus(plus);
      })
      .catch(() => undefined);
    void fetch("/api/settings")
      .then((res) => res.json())
      .then((data) => {
        if (!data.settings) return;
        const rate = Number(data.settings.eurToUsdRate);
        if (Number.isFinite(rate) && rate > 0) setEurToUsdRate(rate);
        const pct = Number(data.settings.wholesaleOfNormalPercent);
        if (Number.isFinite(pct)) setWholesaleOfNormalPercent(Math.max(0, pct));
        const plus = Number(data.settings?.wholesaleCostPlus);
        if (Number.isFinite(plus)) setWholesaleCostPlus(Math.max(0, plus));
      })
      .catch(() => undefined);
  }, []);

  // false = Wholesale Price follows the Preferences rule; true = the user typed their own.
  // null = an existing item: decided once the rule is known (keep a custom saved price).
  const [wholesaleManual, setWholesaleManual] = useState<boolean | null>(
    mode === "create" ? false : null
  );
  const pricedLot = lotRows.find((lot) => Number(lot.quantity) > 0) || lotRows[0];
  const wholesaleRuleSet = wholesaleCostPlus > 0 || wholesaleOfNormalPercent > 0;
  const wholesaleRuleText =
    wholesaleCostPlus > 0
      ? `Cost $ + $${wholesaleCostPlus.toFixed(2)}, rounded up to a quarter`
      : `${wholesaleOfNormalPercent}% of normal`;
  const calculatedWholesale = calculatedWholesalePrice({
    normalPrice: Number(form.price) || 0,
    cost: Number(pricedLot?.cost) || 0,
    ofNormalPercent: wholesaleOfNormalPercent,
    costPlus: wholesaleCostPlus,
  });

  useEffect(() => {
    if (wholesaleManual !== null || !wholesaleRuleSet) return;
    const saved = Number(form.wholesalePrice) || 0;
    setWholesaleManual(saved > 0 && Math.abs(saved - calculatedWholesale) > 0.005);
  }, [wholesaleManual, wholesaleRuleSet, calculatedWholesale, form.wholesalePrice]);

  useEffect(() => {
    if (wholesaleManual !== false) return;
    if (!(calculatedWholesale > 0)) return;
    setForm((prev) =>
      prev.wholesalePrice === String(calculatedWholesale)
        ? prev
        : { ...prev, wholesalePrice: String(calculatedWholesale) }
    );
  }, [calculatedWholesale, wholesaleManual]);

  // While a scanned barcode has no name, check every 30 s whether the background
  // search (on this PC or another one) found it, and fill it in.
  useEffect(() => {
    if (!waitingBarcode) return;
    if (form.barcode.trim() !== waitingBarcode) {
      setWaitingBarcode(null);
      return;
    }
    let tries = 0;
    const timer = setInterval(async () => {
      tries += 1;
      if (tries > 120) {
        clearInterval(timer);
        return;
      }
      try {
        const res = await fetch(`/api/items/lookup?barcode=${encodeURIComponent(waitingBarcode)}`);
        const data = (await res.json()) as {
          found?: boolean;
          name?: string;
          description?: string;
          matches?: { name: string; description: string }[];
        };
        if (!data.found || !data.name) return;
        clearInterval(timer);
        setWaitingBarcode(null);
        setCatalogMatches(data.matches || []);
        setForm((prev) =>
          prev.barcode.trim() !== waitingBarcode || prev.name.trim()
            ? prev
            : {
                ...prev,
                name: data.name || prev.name,
                description: prev.description.trim() ? prev.description : data.description || "",
              }
        );
        setScanHint("Found the name in the background. Check it, then enter the price.");
      } catch {
        /* try again in 30 s */
      }
    }, 30000);
    return () => clearInterval(timer);
  }, [waitingBarcode, form.barcode]);

  function dutyFor(containerId: string, cost: string) {
    if (!containerId) return null;
    const container = containers.find((item) => item.id === containerId);
    if (!container) return null;
    return customsFromContainer(Number(cost) || 0, container);
  }

  function updateLot(
    index: number,
    patch: Partial<ItemLot>
  ) {
    setLotRows((rows) =>
      rows.map((row, i) => {
        if (i !== index) return row;
        const next = { ...row, ...patch };
        if (patch.costEur !== undefined) {
          const eur = Number(patch.costEur);
          if (eur > 0 && eurToUsdRate > 0) {
            next.cost = String(eurToUsd(eur, eurToUsdRate));
          }
        } else if (patch.cost !== undefined && eurToUsdRate > 0) {
          const usd = Number(patch.cost);
          if (usd > 0) next.costEur = String(roundMoney(usd / eurToUsdRate));
        }
        if (patch.customsDuty === undefined) {
          const duty = dutyFor(next.containerId, next.cost);
          if (duty != null) next.customsDuty = String(duty);
        }
        return next;
      })
    );
  }

  function fillFirstLotCosts(costEur?: number, costUsd?: number) {
    if (!(costEur && costEur > 0) && !(costUsd && costUsd > 0)) return;
    const eur =
      costEur && costEur > 0
        ? String(roundMoney(costEur))
        : costUsd && eurToUsdRate > 0
          ? String(roundMoney(costUsd / eurToUsdRate))
          : "";
    const usd =
      costUsd && costUsd > 0
        ? String(roundMoney(costUsd))
        : costEur
          ? String(eurToUsd(costEur, eurToUsdRate))
          : "";
    setLotRows((rows) => {
      const next = rows.length
        ? [...rows]
        : [
            {
              containerId: "",
              quantity: "0",
              costEur: eur,
              cost: usd || "0",
              customsDuty: "0",
            },
          ];
      const first = { ...next[0], costEur: eur, cost: usd || next[0].cost };
      const duty = dutyFor(first.containerId, first.cost);
      if (duty != null) first.customsDuty = String(duty);
      next[0] = first;
      return next;
    });
  }

  function setField<K extends keyof ItemFormValues>(
    key: K,
    value: ItemFormValues[K]
  ) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  async function onBarcodeScan(raw?: string) {
    const code = (raw ?? form.barcode).trim();
    if (!code) return;
    lastLookupCode.current = code;

    if (mode === "create") {
      // What the form looked like when the check started. Anything typed while
      // waiting for the store's answer is kept, not overwritten by the saved item.
      const formAtScan = formRef.current;
      const lotsAtScan = lotRowsRef.current;
      setScanHint("Checking this barcode in the store…");
      let res: Response;
      try {
        res = await fetch(`/api/products?q=${encodeURIComponent(code)}`);
      } catch {
        setScanHint("Could not reach the store. Keep the barcode and try again.");
        return;
      }
      const data = await res.json().catch(() => ({}));
      const products = (data.products || []) as {
        barcode?: string | null;
        sku?: string | null;
        name?: string;
        id: string;
      }[];
      const byName = products.filter(
        (p) => p.name && p.name.toLowerCase() === code.toLowerCase()
      );
      const digits = code.replace(/\D/g, "");
      const existing =
        products.find((p) => {
          const itemDigits = (p.barcode || "").replace(/\D/g, "");
          return (
            (itemDigits && digits && itemDigits === digits) ||
            (p.barcode && p.barcode.toLowerCase() === code.toLowerCase()) ||
            (p.sku && p.sku.toLowerCase() === code.toLowerCase())
          );
        }) || (byName.length === 1 ? byName[0] : null);
      if (byName.length > 1 && !existing) {
        setError("More than one item has this name. Type the item code instead.");
        setScanHint("Type the item code from List of Items, then press Enter.");
        return;
      }
      if (existing) {
        const item = existing as {
          id: string;
          name?: string;
          sku?: string | null;
          barcode?: string | null;
          unit?: string | null;
          categoryId?: string | null;
          price?: number | string;
          wholesalePrice?: number | string;
          wholesaleMinQty?: number;
          wholesaleMaxQty?: number;
          lowStockAt?: number;
          maxStock?: number;
          active?: boolean;
          showInPos?: boolean;
          trackQty?: boolean;
          description?: string | null;
          cost?: number | string;
          costEur?: number | string;
          customsDuty?: number | string;
          containerId?: string | null;
        };
        setArrivalOf(item.id);
        // Keep this item's saved wholesale if it is a custom one.
        setWholesaleManual(null);
        setForm((prev) => {
          const saved: ItemFormValues = {
          ...prev,
          id: item.id,
          name: item.name || prev.name,
          sku: item.sku || "",
          barcode: item.barcode || "",
          unit: item.unit || prev.unit,
          categoryId: item.categoryId || "",
          price: item.price != null ? String(item.price) : prev.price,
          wholesalePrice:
            item.wholesalePrice != null
              ? String(item.wholesalePrice)
              : prev.wholesalePrice,
          wholesaleMinQty: String(item.wholesaleMinQty ?? prev.wholesaleMinQty),
          wholesaleMaxQty: String(item.wholesaleMaxQty ?? prev.wholesaleMaxQty),
          lowStockAt: String(item.lowStockAt ?? prev.lowStockAt),
          maxStock: String(item.maxStock ?? prev.maxStock),
          active: item.active !== false,
          showInPos: item.showInPos !== false,
          trackQty: item.trackQty !== false,
          description: item.description || "",
          };
          // Keep every field the user changed while the store was answering.
          const merged = { ...saved } as Record<string, unknown>;
          for (const key of Object.keys(prev) as (keyof ItemFormValues)[]) {
            if (key === "id") continue;
            if (prev[key] !== formAtScan[key]) merged[key] = prev[key];
          }
          return merged as ItemFormValues;
        });
        // Show this item's saved cost (€ and $) and customs. If it has none yet, keep
        // what was typed for the last item. Only the arrived quantity starts empty.
        const savedCost = Number(item.cost) || 0;
        const savedEur =
          Number(item.costEur) ||
          (savedCost > 0 && eurToUsdRate > 0 ? roundMoney(savedCost / eurToUsdRate) : 0);
        setLotRows((rows) => JSON.stringify(rows) !== JSON.stringify(lotsAtScan) ? rows : [
          savedCost > 0
            ? {
                containerId: item.containerId || rows[0]?.containerId || "",
                quantity: "",
                costEur: savedEur > 0 ? String(savedEur) : "",
                cost: String(savedCost),
                customsDuty: String(Number(item.customsDuty) || 0),
              }
            : {
                containerId: rows[0]?.containerId || "",
                quantity: "",
                costEur: rows[0]?.costEur || "",
                cost: rows[0]?.cost || "",
                customsDuty: rows[0]?.customsDuty || "0",
              },
        ]);
        setError("");
        setScanHint(
          "This item is already in the store. To add stock, type how many arrived, the cost, and the customs (all optional — leave the quantity empty to just save the item). A container is optional. Older stock still sells first."
        );
        return;
      }
      setArrivalOf(null);
      if (raw != null) setField("barcode", raw);
      await fillFromCatalog({ barcode: code, name: form.name });
      return;
    }

    await fillFromCatalog({ barcode: code, name: form.name });
  }

  async function fillFromCatalog(opts: { barcode?: string; name?: string }) {
    const barcode = (opts.barcode || "").trim();
    const name = (opts.name || "").trim();
    if (!barcode && !name) return;
    const seq = ++lookupSeq.current;
    // Values when the search started: anything typed while it runs is kept.
    const formAtLookup = formRef.current;
    const lotsAtLookup = lotRowsRef.current;
    setScanHint(
      barcode
        ? "Looking up the company barcode… rare items are searched on the web and can take up to a minute."
        : "Writing the description…"
    );
    try {
      const res = await fetch("/api/items/lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ barcode, name }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        name?: string;
        description?: string;
        found?: boolean;
        matches?: { name: string; description: string; priceUsd?: number; priceEur?: number }[];
        priceUsd?: number;
        priceEur?: number;
      };
      if (seq !== lookupSeq.current) return;
      if (!res.ok) {
        setScanHint(
          barcode
            ? "Barcode captured. Enter item name and price."
            : ""
        );
        return;
      }
      const matches = (data.matches || []).filter((item) => item.name);
      setCatalogMatches(matches);
      setWaitingBarcode(barcode && !(data.found && data.name) && !matches.length ? barcode : null);
      const itemId = initial?.id || form.id;
      setForm((prev) => {
        const fromScan = Boolean(barcode && data.found && data.name);
        const nextName = fromScan
          ? data.name || prev.name
          : prev.name.trim()
            ? prev.name
            : data.name || prev.name;
        const nextDescription = fromScan
          ? data.description || prev.description
          : prev.description.trim()
            ? prev.description
            : data.description || prev.description;
        return {
          ...prev,
          name: prev.name !== formAtLookup.name ? prev.name : nextName,
          description:
            prev.description !== formAtLookup.description ? prev.description : nextDescription,
        };
      });
      // Only fill the shop price if the cost was not typed while searching.
      if (JSON.stringify(lotRowsRef.current) === JSON.stringify(lotsAtLookup)) {
        fillFirstLotCosts(data.priceEur, data.priceUsd);
      }
      if (
        itemId &&
        !(form.description || "").trim() &&
        data.description
      ) {
        void fetch(`/api/products/${itemId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ description: data.description }),
        });
      }
      if (matches.length > 1 && !data.name) {
        setScanHint("Names found. Tap the real item name below.");
      } else if (data.found && data.name) {
        const priceNote =
          data.priceEur != null && data.priceUsd != null
            ? ` Shop €${Number(data.priceEur).toFixed(2)} → $${Number(data.priceUsd).toFixed(2)} cost.`
            : barcode
              ? " Check the name, then enter the price."
              : "";
        setScanHint(
          matches.length > 1
            ? `Filled the item name. ${matches.length} options — tap another if this is wrong.${priceNote}`
            : barcode
              ? `Catalog found this product.${priceNote || " Check the name, then enter the price."}`
              : "Description filled from the item name. You can edit it."
        );
      } else if (form.name.trim() || name) {
        setScanHint("Keeping the name you entered. Description can fill from that name.");
      } else {
        setScanHint(
          barcode
            ? "No name found yet. The app keeps searching in the background and fills the name here by itself. You can also tap Search on Google, or type the name from the pack."
            : "Type a clearer name if you want a description filled."
        );
      }
    } catch {
      setScanHint(
        barcode
          ? "Barcode captured. Enter item name and price."
          : ""
      );
    }
    if (mode === "create") barcodeRef.current?.focus();
  }

  async function save(closeAfter = false) {
    setError("");
    setSuccess("");
    if (
      Number(form.wholesaleMaxQty || 0) > 0 &&
      Number(form.wholesaleMinQty || 0) > Number(form.wholesaleMaxQty || 0)
    ) {
      setError("Wholesale min qty cannot be greater than max qty.");
      return;
    }
    const receiving = mode === "create" && Boolean(arrivalOf);
    // Quantity is optional: an existing item saved with no quantity just keeps its
    // details (name, prices…) and adds no stock.
    const skipArrival = receiving && !(Number(lotRows[0]?.quantity) > 0);
    setSaving(true);
    const creating = mode === "create" && !form.id && !receiving;
    const payload: Record<string, unknown> = {
      name: form.name,
      sku: form.sku || null,
      barcode: form.barcode || null,
      unit: form.unit || "Pcs",
      categoryId: form.categoryId || null,
      containerId: fullItemForm ? form.containerId || null : null,
      stock: Number(form.stock || 0),
      lowStockAt: Number(form.lowStockAt || 0),
      maxStock: Number(form.maxStock || 0),
      active: form.active,
      showInPos: form.showInPos,
      trackQty: form.trackQty,
      description: form.description || null,
      wholesaleMinQty: Number(form.wholesaleMinQty || 0),
      wholesaleMaxQty: Number(form.wholesaleMaxQty || 0),
      ...(fullItemForm && !receiving
        ? {
            lots: lotRows.map((lot) => ({
              id: lot.id,
              containerId: lot.containerId || null,
              quantity: Number(lot.quantity || 0),
              cost: Number(lot.cost || 0),
              customsDuty: Number(lot.customsDuty || 0),
            })),
          }
        : {}),
      ...(receiving && !skipArrival
        ? {
            appendLot: {
              containerId: lotRows[0]?.containerId || null,
              quantity: Number(lotRows[0]?.quantity || 0),
              cost: Number(lotRows[0]?.cost || 0),
              customsDuty: Number(lotRows[0]?.customsDuty || 0),
            },
          }
        : {}),
    };
    payload.price = Number(form.price);
    if (fullItemForm) {
      const priced =
        lotRows.find((lot) => Number(lot.quantity) > 0) || lotRows[0];
      payload.cost = Number(priced?.cost || 0);
      payload.costEur = Number(priced?.costEur || 0);
      payload.customsDuty = Number(priced?.customsDuty || 0);
      payload.wholesalePrice = Number(form.wholesalePrice || 0) || calculatedWholesale;
      payload.onlinePrice = Number(form.onlinePrice || 0);
      payload.retailPrice = Number(form.retailPrice || 0);
      payload.maxDiscountPercent =
        form.maxDiscountPercent.trim() === ""
          ? null
          : Math.min(100, Math.max(0, Number(form.maxDiscountPercent)));
    }
    if (skipArrival) {
      // No arrival: never touch the item's stock or container. A cost typed here is
      // still saved on the item; an empty cost box leaves the saved cost as it is.
      delete payload.stock;
      delete payload.containerId;
      const typed = lotRows[0];
      if (Number(typed?.cost) > 0) {
        payload.cost = Number(typed.cost);
        payload.costEur = Number(typed.costEur || 0);
        payload.customsDuty = Number(typed.customsDuty || 0);
      } else {
        delete payload.cost;
        delete payload.costEur;
        delete payload.customsDuty;
      }
    }

    const res = await fetch(
      creating ? "/api/products" : `/api/products/${arrivalOf || form.id}`,
      {
        method: creating ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }
    );
    const data = await res.json();
    setSaving(false);

    if (!res.ok) {
      setError(data.error || "Save failed");
      return false;
    }

    if (skipArrival) {
      setSuccess(`Saved ${data.product?.name || "the item"}. No new stock was added.`);
    } else if (receiving) {
      const madeBarcode = String(data.product?.barcode || form.barcode || "");
      const arrived = Math.min(
        200,
        Math.max(1, Math.floor(Number(lotRows[0]?.quantity) || 1))
      );
      setForm((prev) => ({
        ...prev,
        barcode: madeBarcode || prev.barcode,
        name: data.product?.name || prev.name,
      }));
      if (madeBarcode) {
        setPrintLabel({
          name: data.product?.name || form.name,
          price: Number(data.product?.price ?? form.price),
          barcode: madeBarcode,
          quantity: arrived,
        });
        setLabelCopies(String(arrived));
        setSuccess(
          `Added to ${data.product?.name || "the item"}. The barcode stays ${madeBarcode}. Print 1 label, or ${arrived} for the new pieces.`
        );
      } else {
        setSuccess(
          `Added to ${data.product?.name || "the item"}. Older stock still sells first.`
        );
      }
      // Keep the cost fields for the next scan; only the quantity is cleared.
      setLotRows((rows) => [{ ...rows[0], id: undefined, quantity: "" }]);
    } else if (creating && data.product?.id) {
      const madeBarcode = String(data.product.barcode || form.barcode || "");
      setForm((prev) => ({
        ...prev,
        id: data.product.id,
        barcode: madeBarcode || prev.barcode,
      }));
      if (madeBarcode) {
        const arrived = Math.min(
          200,
          Math.max(1, Math.floor(Number(lotRows[0]?.quantity) || Number(form.stock) || 1))
        );
        setPrintLabel({
          name: data.product.name || form.name,
          price: Number(data.product.price ?? form.price),
          barcode: madeBarcode,
          quantity: arrived,
        });
        setLabelCopies(String(arrived));
        setSuccess(
          `Item added${data.product.name ? `: ${data.product.name}` : ""}. Barcode ${madeBarcode} is ready. Print 1 label, or ${arrived} for every piece.`
        );
      } else {
        setSuccess(
          `Item added${data.product.name ? `: ${data.product.name}` : ""}.`
        );
      }
    } else {
      setSuccess("Item saved.");
    }

    router.refresh();
    if (closeAfter) {
      router.push(homeHref);
    }
    return true;
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await save();
  }

  async function printStickers(count: number) {
    if (!printLabel) return;
    const copies = Math.min(200, Math.max(1, Math.floor(count)));
    setPrintingLabel(true);
    setError("");
    const res = await fetch("/api/items/labels/print", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        labels: Array.from({ length: copies }, () => ({
          name: printLabel.name,
          price: printLabel.price,
          barcode: printLabel.barcode,
        })),
      }),
    });
    const data = await res.json();
    setPrintingLabel(false);
    if (!res.ok) {
      setError(data.error || "Could not print the label");
      return;
    }
    setSuccess(
      copies === 1
        ? "Sent 1 label to the label printer."
        : `Sent ${copies} labels to the label printer.`
    );
  }

  async function removeItem() {
    if (!form.id) return;
    if (!confirm("Remove this item?")) return;
    const res = await fetch(`/api/products/${form.id}`, { method: "DELETE" });
    if (!res.ok) {
      const data = await res.json();
      setError(data.error || "Could not remove");
      return;
    }
    router.push(homeHref);
    router.refresh();
  }

  return (
    <form className="desk-panel item-form-screen" onSubmit={onSubmit}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm font-bold">
          {mode === "create"
            ? "New Item"
            : `Item: ${form.name || form.sku || form.id}`}
        </div>
        <button
          type="button"
          className="desk-btn"
          onClick={() => router.push(homeHref)}
        >
          Close
        </button>
      </div>

      {scanHint ? (
        <div className="mb-2 border border-[#9bb4cc] bg-[#eef5ff] px-3 py-2 text-xs">
          {scanHint}
          {waitingBarcode ? (
            <a
              className="desk-btn ml-2 inline-block no-underline"
              href={`https://www.google.com/search?q=${encodeURIComponent(waitingBarcode)}`}
              target="_blank"
              rel="noreferrer"
            >
              Search on Google
            </a>
          ) : null}
        </div>
      ) : null}
      {catalogMatches.length > 0 ? (
        <div className="mb-2 border border-[#bbb] bg-white px-3 py-2">
          <div className="mb-1 text-[11px] font-bold">
            Names found — tap the right one
          </div>
          <div className="flex flex-col gap-1">
            {catalogMatches.map((match, index) => (
              <button
                key={`${match.name}-${index}`}
                type="button"
                className="text-left text-xs text-[#174a8c] underline"
                // Keep the barcode box from losing focus (its blur starts a new lookup
                // that would put the first name back).
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  // Cancel any lookup still running so it cannot overwrite this choice.
                  lookupSeq.current++;
                  lastLookupCode.current = form.barcode.trim();
                  setForm((prev) => ({
                    ...prev,
                    name: match.name,
                    description: match.description || prev.description,
                  }));
                  fillFirstLotCosts(match.priceEur, match.priceUsd);
                  setScanHint(
                    match.priceUsd != null
                      ? `Name updated. Shop €${Number(match.priceEur || 0).toFixed(2)} → $${Number(match.priceUsd).toFixed(2)} cost.`
                      : "Name updated. You can still edit it."
                  );
                }}
              >
                {match.name}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div className="item-form-layout">
        <div className="desk-form-grid">
          <fieldset className="desk-fieldset">
            <legend>Barcode Scan</legend>
            <div className="desk-form-row">
              <label htmlFor="barcode">Barcode</label>
              <input
                id="barcode"
                ref={barcodeRef}
                value={form.barcode}
                onChange={(e) => {
                  const value = e.target.value;
                  setField("barcode", value);
                  // A new barcode on New Item is a new item: forget the item just saved
                  // (or received) so Save creates a new one instead of overwriting it.
                  // Everything else typed stays filled in.
                  if (mode === "create" && (arrivalOf || form.id)) {
                    setArrivalOf(null);
                    setForm((prev) => ({ ...prev, id: undefined }));
                    setLotRows((rows) => rows.map((row) => ({ ...row, id: undefined })));
                  }
                  if (barcodeLookupTimer.current) {
                    clearTimeout(barcodeLookupTimer.current);
                  }
                  // Only auto-search a complete barcode (valid check digit), so a slow
                  // scanner never triggers a search on half a code. Enter still works for any code.
                  if (isCompleteBarcode(value)) {
                    barcodeLookupTimer.current = setTimeout(() => {
                      void onBarcodeScan(value);
                    }, 350);
                  }
                }}
                onBlur={(e) => {
                  const value = e.currentTarget.value.trim();
                  // Same barcode already looked up: don't search again (and don't
                  // replace the name the user picked).
                  if (value && value !== lastLookupCode.current) {
                    void onBarcodeScan(e.currentTarget.value);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (barcodeLookupTimer.current) {
                      clearTimeout(barcodeLookupTimer.current);
                    }
                    void onBarcodeScan((e.target as HTMLInputElement).value);
                  }
                }}
                placeholder="Scan or type the company barcode"
                autoComplete="off"
              />
            </div>
            <div className="desk-form-row">
              <label htmlFor="unit">Base Unit</label>
              <input
                id="unit"
                value={form.unit}
                onChange={(e) => setField("unit", e.target.value)}
              />
            </div>
          </fieldset>

          <fieldset className="desk-fieldset">
            <legend>General</legend>
            <div className="desk-form-row">
              <label htmlFor="code">Code</label>
              <input
                id="code"
                value={form.sku}
                onChange={(e) => setField("sku", e.target.value)}
              />
            </div>
            <div className="desk-form-row">
              <label htmlFor="name">Name</label>
              <input
                id="name"
                ref={nameRef}
                required
                value={form.name}
                onChange={(e) => setField("name", e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void fillFromCatalog({
                      barcode: form.barcode,
                      name: (e.target as HTMLInputElement).value,
                    });
                  }
                }}
              />
            </div>
            <div className="desk-form-row">
              <label htmlFor="pos-name">POS Name</label>
              <input id="pos-name" value={form.name} readOnly />
            </div>
            <div className="desk-form-row">
              <label htmlFor="category">Category</label>
              <select
                id="category"
                value={form.categoryId}
                onChange={(e) => setField("categoryId", e.target.value)}
              >
                <option value="">—</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="desk-form-row">
              <label htmlFor="desc">Description</label>
              <textarea
                id="desc"
                rows={5}
                value={form.description}
                onChange={(e) => setField("description", e.target.value)}
              />
            </div>
          </fieldset>

          <fieldset className="desk-fieldset">
            <legend>Inventory</legend>
            {fullItemForm ? (
              <div className="mb-2 text-[11px] text-slate-600">
                Container is optional. If you choose one, customs each is the
                item cost times that container’s customs share.
              </div>
            ) : null}
            {fullItemForm ? (
              <div className="mb-2 text-[11px] text-slate-600">
                On hand{" "}
                <strong>
                  {lotRows.reduce(
                    (sum, lot) => sum + (Number(lot.quantity) || 0),
                    0
                  )}
                </strong>
                . Oldest container sells first. The receipt stays one line.
              </div>
            ) : (
            <div className="desk-form-row">
              <label htmlFor="stock">Qty On Hand</label>
              <input
                id="stock"
                type="number"
                value={form.stock}
                onChange={(e) => setField("stock", e.target.value)}
              />
            </div>
            )}
            {fullItemForm ? (
              <div className="mb-2 space-y-2">
                {lotRows.map((lot, index) => (
                  <div
                    key={lot.id || index}
                    className="space-y-1 border border-[#ccc] bg-white p-2"
                  >
                    <div className="desk-form-row">
                      <label htmlFor={`lot-container-${index}`}>Container</label>
                      <select
                        id={`lot-container-${index}`}
                        value={lot.containerId}
                        onChange={(e) =>
                          updateLot(index, { containerId: e.target.value })
                        }
                      >
                        <option value="">No container</option>
                        {containers.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.code} — {c.name}
                            {c.cost > 0
                              ? ` (${((c.totalDuty / c.cost) * 100).toFixed(2)}% customs)`
                              : ""}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="desk-form-row">
                      <label htmlFor={`lot-qty-${index}`}>Qty</label>
                      <input
                        id={`lot-qty-${index}`}
                        type="number"
                        min="0"
                        value={lot.quantity}
                        onChange={(e) =>
                          setLotRows((rows) =>
                            rows.map((row, i) =>
                              i === index
                                ? { ...row, quantity: e.target.value }
                                : row
                            )
                          )
                        }
                      />
                    </div>
                    <div className="desk-form-row">
                      <label htmlFor={`lot-cost-eur-${index}`}>Cost (EUR)</label>
                      <input
                        id={`lot-cost-eur-${index}`}
                        type="number"
                        step="0.01"
                        min="0"
                        value={lot.costEur || ""}
                        onChange={(e) =>
                          updateLot(index, { costEur: e.target.value })
                        }
                      />
                    </div>
                    <div className="desk-form-row">
                      <label htmlFor={`lot-cost-${index}`}>Cost ($)</label>
                      <input
                        id={`lot-cost-${index}`}
                        type="number"
                        step="0.01"
                        min="0"
                        value={lot.cost}
                        onChange={(e) => updateLot(index, { cost: e.target.value })}
                      />
                    </div>
                    <div className="desk-form-row">
                      <label htmlFor={`lot-duty-${index}`}>Customs each</label>
                      <input
                        id={`lot-duty-${index}`}
                        type="number"
                        step="0.01"
                        min="0"
                        value={lot.customsDuty}
                        readOnly={Boolean(lot.containerId)}
                        onChange={(e) =>
                          updateLot(index, { customsDuty: e.target.value })
                        }
                      />
                    </div>
                    <p className="text-[11px] text-slate-500">
                      {(() => {
                        const container = containers.find(
                          (item) => item.id === lot.containerId
                        );
                        if (!container) {
                          return "Choose a container. Customs each is the item cost times that shipment’s customs share.";
                        }
                        if (!(container.cost > 0)) {
                          return "This container has no cost, so customs each stays 0.";
                        }
                        const share = (container.totalDuty / container.cost) * 100;
                        return `Calculated: $${Number(lot.cost || 0).toFixed(2)} × ${share.toFixed(2)}% = $${Number(lot.customsDuty || 0).toFixed(2)} each.`;
                      })()}
                    </p>
                    </div>
                ))}
              </div>
            ) : null}
            <div className="desk-form-row">
              <label htmlFor="min">Min Qty</label>
              <input
                id="min"
                type="number"
                value={form.lowStockAt}
                onChange={(e) => setField("lowStockAt", e.target.value)}
              />
            </div>
            <div className="desk-form-row">
              <label htmlFor="max">Max Qty</label>
              <input
                id="max"
                type="number"
                value={form.maxStock}
                onChange={(e) => setField("maxStock", e.target.value)}
              />
            </div>
          </fieldset>
        </div>

        <div className="desk-form-grid">
          {fullItemForm ? (
          <fieldset className="desk-fieldset">
            <legend>Financial</legend>
            <div className="desk-form-row">
              <label>Next sale cost</label>
              <input
                readOnly
                value={(Number(lotRows[0]?.cost || 0)).toFixed(2)}
              />
            </div>
            <div className="desk-form-row">
              <label>Next sale customs</label>
              <input
                readOnly
                value={(Number(lotRows[0]?.customsDuty || 0)).toFixed(2)}
              />
            </div>
            <div className="desk-form-row">
              <label>Next sale landed cost</label>
              <input
                readOnly
                value={(
                  Number(lotRows[0]?.cost || 0) +
                  Number(lotRows[0]?.customsDuty || 0)
                ).toFixed(2)}
              />
            </div>
            <div className="desk-form-row">
              <label htmlFor="price">Normal Price</label>
              <input
                id="price"
                type="number"
                step="0.01"
                required
                value={form.price}
                onChange={(e) => setField("price", e.target.value)}
              />
            </div>
            <div className="desk-form-row">
              <label htmlFor="online-price">Online Price</label>
              <input
                id="online-price"
                type="number"
                step="0.01"
                min="0"
                value={form.onlinePrice}
                onChange={(e) => setField("onlinePrice", e.target.value)}
                placeholder=""
              />
            </div>
            <div className="desk-form-row">
              <label htmlFor="max-discount">Max discount %</label>
              <input
                id="max-discount"
                type="number"
                step="0.01"
                min="0"
                max="100"
                value={form.maxDiscountPercent}
                onChange={(e) => setField("maxDiscountPercent", e.target.value)}
                placeholder=""
              />
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              Leave this empty and the item takes the full receipt discount.
              A number is the most percent this item can be reduced, even when
              the receipt qualifies for more.
            </p>
            <p className="mt-2 text-[11px] text-slate-500">
              Choose the container, then type the cost. Customs each fills in
              from that shipment. The next sale uses the oldest stock. A later
              shipment sells after that one runs out, at the same price.
            </p>
          </fieldset>
          ) : null}

          <fieldset className="desk-fieldset">
            <legend>Wholesale</legend>
            <p className="mb-2 text-[11px] text-slate-500">
              {wholesaleRuleSet
                ? wholesaleManual
                  ? `You typed your own Wholesale Price, so it stays as you entered it. Calculated would be $${calculatedWholesale.toFixed(2)} (${wholesaleRuleText}).`
                  : `Wholesale Price is calculated: ${wholesaleRuleText} (Preferences). Keep it, or type a different price to replace it.`
                : "Set a wholesale rule in Preferences (Cost $ + amount, or % of normal). Then Wholesale Price fills on every item."}
            </p>
            {fullItemForm ? (
              <div className="desk-form-row">
                <label htmlFor="wholesale">
                  Wholesale Price
                  {wholesaleRuleSet ? ` (${wholesaleRuleText})` : ""}
                </label>
                <input
                  id="wholesale"
                  type="number"
                  step="0.01"
                  min="0"
                  value={form.wholesalePrice}
                  onChange={(e) => {
                    // Typing your own price stops the automatic calculation for this item.
                    setWholesaleManual(true);
                    setField("wholesalePrice", e.target.value);
                  }}
                />
                {wholesaleManual && calculatedWholesale > 0 ? (
                  <button
                    type="button"
                    className="desk-btn ml-2"
                    onClick={() => {
                      setWholesaleManual(false);
                      setField("wholesalePrice", String(calculatedWholesale));
                    }}
                  >
                    Use calculated (${calculatedWholesale.toFixed(2)})
                  </button>
                ) : null}
              </div>
            ) : null}
            <div className="desk-form-row">
              <label htmlFor="ws-min">Min quantity</label>
              <input
                id="ws-min"
                type="number"
                min="0"
                value={form.wholesaleMinQty}
                onChange={(e) =>
                  setField("wholesaleMinQty", e.target.value)
                }
                placeholder=""
              />
            </div>
            <div className="desk-form-row">
              <label htmlFor="ws-max">Max quantity</label>
              <input
                id="ws-max"
                type="number"
                min="0"
                value={form.wholesaleMaxQty}
                onChange={(e) =>
                  setField("wholesaleMaxQty", e.target.value)
                }
                placeholder="0 = no max"
              />
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              In POS the cashier selects this line and presses Fixed WS
              Price. That line uses the wholesale price and skips the
              receipt %. Min/max quantity apply only then.
            </p>
          </fieldset>
        </div>

        <div className="desk-form-grid">
          <fieldset className="desk-fieldset">
            <legend>Options</legend>
            <label className="mb-2 flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={!form.active}
                onChange={(e) => setField("active", !e.target.checked)}
              />
              Is Inactive
            </label>
            <label className="mb-2 flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={form.trackQty}
                onChange={(e) => setField("trackQty", e.target.checked)}
              />
              Track Qty
            </label>
            <label className="mb-2 flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={form.showInPos}
                onChange={(e) => setField("showInPos", e.target.checked)}
              />
              Show in POS
            </label>
          </fieldset>
        </div>
      </div>

      {error ? (
        <div className="mt-3 border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </div>
      ) : null}

      {success ? (
        <div className="mt-3 border border-emerald-400 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-800">
          {success}
          {printLabel ? (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <label htmlFor="label-copies" className="text-sm">
                Copies
              </label>
              <input
                id="label-copies"
                type="number"
                min="1"
                max="200"
                className="w-20"
                value={labelCopies}
                onChange={(e) => setLabelCopies(e.target.value)}
              />
              <button
                type="button"
                className="desk-btn"
                disabled={printingLabel}
                onClick={() => printStickers(Number(labelCopies) || 1)}
              >
                {printingLabel
                  ? "Printing…"
                  : `Print ${Math.min(200, Math.max(1, Math.floor(Number(labelCopies) || 1)))} label${Math.min(200, Math.max(1, Math.floor(Number(labelCopies) || 1))) === 1 ? "" : "s"}`}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {printLabel ? (
        <div className="label-sheet mt-3">
          <div className="label">
            <div className="label-name">{printLabel.name}</div>
            <div className="label-price">{formatUsd(printLabel.price)}</div>
            <Barcode value={printLabel.barcode} />
            <div className="label-code">{printLabel.barcode}</div>
          </div>
        </div>
      ) : null}

      <div className="desk-actions">
        <button
          type="button"
          className="desk-btn"
          onClick={() => {
            setForm(emptyForm);
            setError("");
            setSuccess("");
            setPrintLabel(null);
            setScanHint(
              "Type the name and price. Put the barcode you want on the item, or leave barcode empty and the system creates one."
            );
            router.push("/items/new");
            setTimeout(() => barcodeRef.current?.focus(), 50);
          }}
        >
          New
        </button>
        {mode === "edit" ? (
          <button type="button" className="desk-btn" onClick={removeItem}>
            Remove
          </button>
        ) : null}
        <button type="submit" className="desk-btn" disabled={saving}>
          {saving ? "Saving..." : "Save"}
        </button>
        <button
          type="button"
          className="desk-btn"
          disabled={saving}
          onClick={() => void save(true)}
        >
          Save/Close
        </button>
        <button
          type="button"
          className="desk-btn"
          onClick={() => router.push(homeHref)}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
