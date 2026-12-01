"use client";

import { useState } from "react";

export function ServiceCheck() {
  const [state, setState] = useState("Not checked");
  const [busy, setBusy] = useState(false);
  async function check() {
    setBusy(true);
    setState("Checking API...");
    try {
      const response = await fetch("/api/foundation", { cache: "no-store" });
      if (!response.ok) throw new Error("API unavailable");
      const data: unknown = await response.json();
      if (
        typeof data !== "object" ||
        data === null ||
        !("mode" in data) ||
        data.mode !== "mock" ||
        !("contract_version" in data) ||
        data.contract_version !== "0.1.0"
      )
        throw new Error("Incompatible foundation API");
      setState("API ready · Mock mode · Contract v0.1.0");
    } catch {
      setState("API unavailable. Start the API and try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mt-6 flex flex-wrap items-center gap-4">
      <button
        type="button"
        disabled={busy}
        onClick={check}
        className="rounded-lg bg-teal-800 px-5 py-3 font-semibold text-white hover:bg-teal-900 disabled:opacity-60"
      >
        {busy ? "Checking..." : "Check services"}
      </button>
      <p role="status" className="text-sm text-slate-600">
        {state}
      </p>
    </div>
  );
}
