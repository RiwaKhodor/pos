"use client";

import { FormEvent, useEffect, useState } from "react";

type LabelSize = { widthMm: number; heightMm: number; gapMm: number };

const DEFAULT: LabelSize = { widthMm: 40, heightMm: 30, gapMm: 2 };

/** Size of the stickers on the label printer roll. Saved on this computer. */
export function LabelSizeSettings() {
  const [form, setForm] = useState({
    widthMm: String(DEFAULT.widthMm),
    heightMm: String(DEFAULT.heightMm),
    gapMm: String(DEFAULT.gapMm),
  });
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void fetch("/api/settings/label-size")
      .then((res) => res.json())
      .then((data) => {
        const size = data.labelSize as LabelSize | undefined;
        if (!size) return;
        setForm({
          widthMm: String(size.widthMm),
          heightMm: String(size.heightMm),
          gapMm: String(size.gapMm),
        });
      })
      .catch(() => undefined);
  }, []);

  async function save(e: FormEvent) {
    e.preventDefault();
    setMessage("");
    setError("");
    setBusy(true);
    try {
      const res = await fetch("/api/settings/label-size", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          widthMm: Number(form.widthMm),
          heightMm: Number(form.heightMm),
          gapMm: Number(form.gapMm),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not save the label size");
        return;
      }
      setMessage("Label size saved");
    } catch {
      setError("Could not save the label size");
    } finally {
      setBusy(false);
    }
  }

  async function printTest() {
    setMessage("");
    setError("");
    setBusy(true);
    try {
      const res = await fetch("/api/items/labels/print", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          labels: [{ name: "Test label", price: 12.5, barcode: "1234567890128" }],
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not print the test label");
        return;
      }
      setMessage("Test label sent to the label printer");
    } catch {
      setError("Could not print the test label");
    } finally {
      setBusy(false);
    }
  }

  const fields = [
    ["widthMm", "Width (mm)", "Left to right"],
    ["heightMm", "Height (mm)", "Top to bottom"],
    ["gapMm", "Gap (mm)", "Space between two labels"],
  ] as const;

  return (
    <form onSubmit={save} className="mt-4 max-w-xl">
      <fieldset className="desk-fieldset">
        <legend>Barcode label size</legend>
        <p className="mb-2 text-[11px] text-slate-500">
          Measure one sticker on the roll with a ruler and type it here. When
          you put in a roll of a different size, change these numbers, then
          hold the FEED button on the label printer until it beeps so it finds
          the new labels. The old roll is 40 × 30 mm with a 2 mm gap.
        </p>
        {fields.map(([key, label, hint]) => (
          <div className="desk-form-row" key={key}>
            <label htmlFor={`label-${key}`}>{label}</label>
            <input
              id={`label-${key}`}
              type="number"
              step="0.5"
              min={key === "gapMm" ? 0 : 1}
              required
              value={form[key]}
              title={hint}
              onChange={(e) => setForm({ ...form, [key]: e.target.value })}
            />
          </div>
        ))}
        <div className="mt-2 flex gap-2">
          <button type="submit" className="desk-btn" disabled={busy}>
            Save label size
          </button>
          <button type="button" className="desk-btn" disabled={busy} onClick={printTest}>
            Print test label
          </button>
        </div>
        {message ? <p className="mt-2 text-sm text-emerald-700">{message}</p> : null}
        {error ? <p className="mt-2 text-sm text-red-600">{error}</p> : null}
      </fieldset>
    </form>
  );
}
