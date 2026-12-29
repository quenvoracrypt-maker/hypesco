import { useEffect, useState } from 'react';
import { RotateCcw, Sliders, X } from 'lucide-react';
import {
  DEFAULT_LOCAL_AI_SETTINGS,
  SYSTEM_PROMPT_TEMPLATES,
  type LocalAiSettings,
} from '../indicators';

interface LocalAiSettingsModalProps {
  open: boolean;
  lang: 'id' | 'en';
  settings: LocalAiSettings;
  onSave: (next: LocalAiSettings) => void;
  onClose: () => void;
}

export function LocalAiSettingsModal({
  open,
  lang,
  settings,
  onSave,
  onClose,
}: LocalAiSettingsModalProps) {
  const [draft, setDraft] = useState<LocalAiSettings>(settings);

  useEffect(() => {
    if (open) setDraft(settings);
  }, [open, settings]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const isId = lang === 'id';
  const tempLabel =
    draft.temperature <= 0.3
      ? isId
        ? 'Deterministik Quant (Ketat & Konsisten)'
        : 'Deterministic Quant (Strict & Consistent)'
      : draft.temperature <= 0.65
      ? isId
        ? 'Adaptif Seimbang'
        : 'Balanced Adaptive'
      : isId
      ? 'Eksploratif (Sensitif Sinyal Sekunder)'
      : 'Exploratory (Sensitive to Secondary Signals)';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Local AI Settings"
    >
      <div
        className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-xl border border-white/[0.12] bg-[#0b0f17] shadow-2xl overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <Sliders size={16} className="text-emerald-400 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-white truncate">
                {isId
                  ? 'Pengaturan Engine AI Lokal (On-Chain Self-Hosted)'
                  : 'Local AI Settings (Self-Hosted On-Chain Engine)'}
              </h3>
              <p className="text-[11px] text-slate-400 truncate">
                {isId
                  ? '100% lokal tanpa API eksternal — atur prompt sistem, temperature & ambang pemicu.'
                  : 'Zero external APIs — configure system directive, temperature, and trigger thresholds.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors"
          >
            <X size={16} />
          </button>
        </div>

        {/* Scrollable Settings Body */}
        <div className="p-5 overflow-y-auto space-y-5 text-xs">
          {/* 1. Custom System Prompt */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="local-ai-prompt" className="font-semibold text-white">
                {isId ? 'System Prompt & Arahan Analisa' : 'Custom System Prompt / Directive'}
              </label>
              <div className="flex flex-wrap items-center gap-1">
                {SYSTEM_PROMPT_TEMPLATES.map(tpl => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => setDraft(d => ({ ...d, systemPrompt: tpl.prompt }))}
                    className="px-2 py-1 rounded text-[11px] bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-slate-300 transition-colors whitespace-nowrap"
                  >
                    {isId ? tpl.labelId : tpl.labelEn}
                  </button>
                ))}
              </div>
            </div>
            <textarea
              id="local-ai-prompt"
              rows={3}
              value={draft.systemPrompt}
              onChange={e => setDraft(d => ({ ...d, systemPrompt: e.target.value }))}
              placeholder={
                isId
                  ? 'Tulis instruksi prioritas untuk mesin AI lokal Anda…'
                  : 'Enter custom instructions for your local market analysis engine…'
              }
              className="w-full rounded-lg bg-[#07090d] border border-white/[0.1] px-3 py-2 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-emerald-400/50 leading-relaxed"
            />
          </div>

          {/* 2. Temperature Slider */}
          <div className="rounded-lg bg-[#07090d] border border-white/[0.08] p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="font-semibold text-white">
                  {isId ? 'Temperature Penalaran Model' : 'Inference Temperature'}
                </div>
                <div className="text-[11px] text-slate-400">{tempLabel}</div>
              </div>
              <span className="text-sm font-bold text-emerald-400 tabular">
                {draft.temperature.toFixed(2)}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={draft.temperature}
              onChange={e => setDraft(d => ({ ...d, temperature: +e.target.value }))}
              aria-label="Local AI temperature"
              className="w-full h-1.5 accent-emerald-400 cursor-pointer"
            />
            <div className="flex justify-between text-[10px] text-slate-500 tabular">
              <span>0.00 · Strict Quant</span>
              <span>0.50 · Adaptive</span>
              <span>1.00 · Aggressive</span>
            </div>
          </div>

          {/* 3. Decision & On-Chain Trigger Thresholds */}
          <div className="space-y-2.5">
            <div className="font-semibold text-white">
              {isId ? 'Ambang Pemicu Keputusan & Data On-Chain' : 'Decision & On-Chain Trigger Thresholds'}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 tabular">
              <label className="rounded-lg bg-[#07090d] border border-white/[0.08] p-2.5 space-y-1 block">
                <span className="text-[11px] text-slate-400 block">
                  {isId ? 'Skor Sinyal Kuat (Strong)' : 'Strong Verdict Score'}
                </span>
                <input
                  type="number"
                  min={20}
                  max={75}
                  value={draft.strongSignalThreshold}
                  onChange={e =>
                    setDraft(d => ({
                      ...d,
                      strongSignalThreshold: Math.max(20, Math.min(75, +e.target.value || 36)),
                    }))
                  }
                  className="w-full bg-white/[0.03] border border-white/[0.08] rounded px-2 py-1 text-white focus:outline-none focus:border-emerald-400/50"
                />
              </label>

              <label className="rounded-lg bg-[#07090d] border border-white/[0.08] p-2.5 space-y-1 block">
                <span className="text-[11px] text-slate-400 block">
                  {isId ? 'Skor Bias Awal (Selective)' : 'Bias Entry Score'}
                </span>
                <input
                  type="number"
                  min={4}
                  max={35}
                  value={draft.biasThreshold}
                  onChange={e =>
                    setDraft(d => ({
                      ...d,
                      biasThreshold: Math.max(4, Math.min(35, +e.target.value || 12)),
                    }))
                  }
                  className="w-full bg-white/[0.03] border border-white/[0.08] rounded px-2 py-1 text-white focus:outline-none focus:border-emerald-400/50"
                />
              </label>

              <label className="rounded-lg bg-[#07090d] border border-white/[0.08] p-2.5 space-y-1 block">
                <span className="text-[11px] text-slate-400 block">
                  {isId ? 'Min Keyakinan Entry (%)' : 'Min Confidence Gate (%)'}
                </span>
                <input
                  type="number"
                  min={20}
                  max={85}
                  value={draft.minConfidencePct}
                  onChange={e =>
                    setDraft(d => ({
                      ...d,
                      minConfidencePct: Math.max(20, Math.min(85, +e.target.value || 50)),
                    }))
                  }
                  className="w-full bg-white/[0.03] border border-white/[0.08] rounded px-2 py-1 text-white focus:outline-none focus:border-emerald-400/50"
                />
              </label>

              <label className="rounded-lg bg-[#07090d] border border-white/[0.08] p-2.5 space-y-1 block">
                <span className="text-[11px] text-slate-400 block">
                  {isId ? 'Min Eksposur Whale L1 ($)' : 'Min Whale Notional ($)'}
                </span>
                <input
                  type="number"
                  min={50000}
                  step={50000}
                  value={draft.minWhaleUsdThreshold}
                  onChange={e =>
                    setDraft(d => ({
                      ...d,
                      minWhaleUsdThreshold: Math.max(50000, +e.target.value || 250000),
                    }))
                  }
                  className="w-full bg-white/[0.03] border border-white/[0.08] rounded px-2 py-1 text-white focus:outline-none focus:border-emerald-400/50"
                />
              </label>

              <label className="rounded-lg bg-[#07090d] border border-white/[0.08] p-2.5 space-y-1 block">
                <span className="text-[11px] text-slate-400 block">
                  {isId ? 'Funding Ekstrem APR (%)' : 'Extreme Funding APR (%)'}
                </span>
                <input
                  type="number"
                  min={20}
                  max={200}
                  value={draft.fundingExtremeApr}
                  onChange={e =>
                    setDraft(d => ({
                      ...d,
                      fundingExtremeApr: Math.max(20, Math.min(200, +e.target.value || 65)),
                    }))
                  }
                  className="w-full bg-white/[0.03] border border-white/[0.08] rounded px-2 py-1 text-white focus:outline-none focus:border-emerald-400/50"
                />
              </label>

              <label className="rounded-lg bg-[#07090d] border border-white/[0.08] p-2.5 space-y-1 block">
                <span className="text-[11px] text-slate-400 block">
                  {isId ? 'Ambang Imbalance L2 (%)' : 'L2 Imbalance Trigger (%)'}
                </span>
                <input
                  type="number"
                  min={3}
                  max={50}
                  value={draft.l2ImbalanceThresholdPct}
                  onChange={e =>
                    setDraft(d => ({
                      ...d,
                      l2ImbalanceThresholdPct: Math.max(3, Math.min(50, +e.target.value || 12)),
                    }))
                  }
                  className="w-full bg-white/[0.03] border border-white/[0.08] rounded px-2 py-1 text-white focus:outline-none focus:border-emerald-400/50"
                />
              </label>
            </div>
          </div>

          {/* 4. On-Chain & Quant Training Window Settings */}
          <div className="space-y-2">
            <div className="font-semibold text-white">
              {isId ? 'Parameter Training Dataset On-Chain L1 & Quant SMA' : 'On-Chain & Quant SMA Parameters'}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 tabular">
              <label className="rounded-lg bg-[#07090d] border border-white/[0.08] p-2.5 flex items-center justify-between gap-3">
                <span className="text-[11px] text-slate-400">
                  {isId ? 'Horizon Prediksi (Bar)' : 'Forward Label Horizon'}
                </span>
                <select
                  value={draft.trainingHorizonBars}
                  onChange={e => setDraft(d => ({ ...d, trainingHorizonBars: +e.target.value }))}
                  className="bg-white/[0.04] border border-white/[0.08] rounded px-2 py-1 text-white focus:outline-none"
                >
                  {[4, 8, 12, 24].map(n => (
                    <option key={n} value={n} className="bg-[#0b0f17]">
                      {n} bars
                    </option>
                  ))}
                </select>
              </label>

              <label className="rounded-lg bg-[#07090d] border border-white/[0.08] p-2.5 flex items-center justify-between gap-3">
                <span className="text-[11px] text-slate-400">
                  {isId ? 'Histori On-Chain (Hari)' : 'On-Chain Lookback Window'}
                </span>
                <select
                  value={draft.trainingLookbackDays}
                  onChange={e => setDraft(d => ({ ...d, trainingLookbackDays: +e.target.value }))}
                  className="bg-white/[0.04] border border-white/[0.08] rounded px-2 py-1 text-white focus:outline-none"
                >
                  {[7, 14, 21, 30].map(d => (
                    <option key={d} value={d} className="bg-[#0b0f17]">
                      {d} days
                    </option>
                  ))}
                </select>
              </label>

              <label className="rounded-lg bg-[#07090d] border border-white/[0.08] p-2.5 flex items-center justify-between gap-3">
                <span className="text-[11px] text-slate-400">
                  {isId ? 'Quant SMA Short Window' : 'Quant SMA Short'}
                </span>
                <input
                  type="number"
                  min={2}
                  max={100}
                  value={draft.quantShortWindow ?? 20}
                  onChange={e =>
                    setDraft(d => ({
                      ...d,
                      quantShortWindow: Math.max(2, Math.min(100, +e.target.value || 20)),
                    }))
                  }
                  className="w-20 bg-white/[0.04] border border-white/[0.08] rounded px-2 py-1 text-white text-right focus:outline-none"
                />
              </label>

              <label className="rounded-lg bg-[#07090d] border border-white/[0.08] p-2.5 flex items-center justify-between gap-3">
                <span className="text-[11px] text-slate-400">
                  {isId ? 'Quant SMA Long Window' : 'Quant SMA Long'}
                </span>
                <input
                  type="number"
                  min={5}
                  max={300}
                  value={draft.quantLongWindow ?? 50}
                  onChange={e =>
                    setDraft(d => ({
                      ...d,
                      quantLongWindow: Math.max(5, Math.min(300, +e.target.value || 50)),
                    }))
                  }
                  className="w-20 bg-white/[0.04] border border-white/[0.08] rounded px-2 py-1 text-white text-right focus:outline-none"
                />
              </label>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3 border-t border-white/[0.08] bg-[#07090d]/80 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setDraft({ ...DEFAULT_LOCAL_AI_SETTINGS })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-white/[0.08] text-slate-300 hover:text-white hover:bg-white/[0.06] transition-colors whitespace-nowrap"
          >
            <RotateCcw size={12} />
            <span>{isId ? 'Reset Default' : 'Reset Defaults'}</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 rounded-lg text-xs font-medium border border-white/[0.08] text-slate-300 hover:text-white hover:bg-white/[0.06] transition-colors whitespace-nowrap"
            >
              {isId ? 'Batal' : 'Cancel'}
            </button>
            <button
              type="button"
              onClick={() => {
                onSave(draft);
                onClose();
              }}
              className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-200 transition-colors whitespace-nowrap"
            >
              {isId ? 'Simpan Pengaturan' : 'Save Settings'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
