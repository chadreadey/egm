import { useEffect, useState, type FormEvent } from "react";
import type { MapRunInput } from "@egm/shared";
import { getProviders, type ProviderProfile } from "../api/client";

const CONTEXT_MAX = 200;

export interface InputRailProps {
  /** `provider` is the selected profile id (e.g. "groq") — always sent, even when it's
   * still the server-supplied default, so the choice is explicit in the request. */
  onSubmit: (input: MapRunInput, provider: string) => void;
  /** Disabled while a run is submitting/running (server accepts one job at a time; the UI
   * mirrors that rather than letting a second submission queue silently). */
  disabled: boolean;
}

/**
 * The run-launch form (EGM-11). Drug is required; context is capped at 200 chars with a
 * live counter and the "do not enter patient information" copy (security-privacy.md);
 * analyst note is collapsed by default — ADR-015 defaults every run to free public data,
 * and the note only ever narrows that, never widens it to patient data. The Model select
 * lists every named provider profile from `GET /api/providers`; the server's
 * default profile is preselected and unavailable profiles (missing API key) are shown
 * disabled with "(no key)" rather than omitted, so the operator can see what exists without
 * being able to pick something that will 503.
 */
export function InputRail({ onSubmit, disabled }: InputRailProps) {
  const [drug, setDrug] = useState("");
  const [context, setContext] = useState("");
  const [analystNote, setAnalystNote] = useState("");
  const [noteOpen, setNoteOpen] = useState(false);
  const [providers, setProviders] = useState<ProviderProfile[]>([]);
  const [provider, setProvider] = useState<string>("");

  useEffect(() => {
    let cancelled = false;
    getProviders()
      .then((res) => {
        if (cancelled) return;
        setProviders(res.profiles);
        setProvider(res.default);
      })
      .catch(() => {
        // The model select degrades to empty (server falls back to its own default when
        // `provider` is omitted downstream) — never blocks the rest of the form.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const trimmedDrug = drug.trim();
  const contextTooLong = context.length > CONTEXT_MAX;
  const canSubmit = trimmedDrug.length > 0 && !contextTooLong && !disabled;

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    const input: MapRunInput = { subjects: [trimmedDrug] };
    if (context.trim().length > 0) input.context = context.trim();
    if (analystNote.trim().length > 0) input.analyst_note = analystNote.trim();
    onSubmit(input, provider);
  }

  return (
    <form onSubmit={handleSubmit} className="font-sans text-sm text-ink space-y-3" aria-label="Start a new run">
      <div>
        <label htmlFor="egm-drug" className="block text-[10px] uppercase tracking-[.08em] text-muted font-semibold mb-1">
          Drug
        </label>
        <input
          id="egm-drug"
          type="text"
          required
          value={drug}
          onChange={(e) => setDrug(e.target.value)}
          disabled={disabled}
          placeholder="e.g. ustekinumab"
          className="w-full border border-line rounded-sm px-2 py-1.5 disabled:opacity-60"
        />
      </div>

      <div>
        <label htmlFor="egm-context" className="block text-[10px] uppercase tracking-[.08em] text-muted font-semibold mb-1">
          Context (optional)
        </label>
        <textarea
          id="egm-context"
          value={context}
          maxLength={CONTEXT_MAX}
          onChange={(e) => setContext(e.target.value)}
          disabled={disabled}
          rows={2}
          className="w-full border border-line rounded-sm px-2 py-1.5 disabled:opacity-60"
        />
        <div className={`font-mono text-[11px] mt-1 ${contextTooLong ? "text-error" : "text-muted"}`}>
          {context.length}/{CONTEXT_MAX} — do not enter patient information
        </div>
      </div>

      <div>
        <label htmlFor="egm-provider" className="block text-[10px] uppercase tracking-[.08em] text-muted font-semibold mb-1">
          Model
        </label>
        <select
          id="egm-provider"
          value={provider}
          onChange={(e) => setProvider(e.target.value)}
          disabled={disabled}
          className="w-full border border-line rounded-sm px-2 py-1.5 disabled:opacity-60"
        >
          {providers.map((p) => (
            <option key={p.id} value={p.id} disabled={!p.available}>
              {p.label}
              {p.available ? "" : " (no key)"}
            </option>
          ))}
        </select>
        <p className="text-[11px] text-muted mt-1">The model you pick is recorded in the run's provenance.</p>
      </div>

      <div>
        <button
          type="button"
          onClick={() => setNoteOpen((v) => !v)}
          aria-expanded={noteOpen}
          className="text-[10px] uppercase tracking-[.08em] text-muted font-semibold hover:text-ink"
        >
          {noteOpen ? "Hide" : "Show"} analyst note (optional)
        </button>
        <p className="text-[11px] text-muted mt-1">
          Defaults to free public data only unless you add sources here (ADR-015).
        </p>
        {noteOpen && (
          <textarea
            id="egm-analyst-note"
            aria-label="Analyst note"
            value={analystNote}
            onChange={(e) => setAnalystNote(e.target.value)}
            disabled={disabled}
            rows={2}
            className="w-full border border-line rounded-sm px-2 py-1.5 mt-2 disabled:opacity-60"
          />
        )}
      </div>

      <button
        type="submit"
        disabled={!canSubmit}
        className="font-sans text-sm bg-ink text-paper rounded-sm px-3 py-1.5 disabled:opacity-50"
      >
        {disabled ? "Running…" : "Run map"}
      </button>
    </form>
  );
}
