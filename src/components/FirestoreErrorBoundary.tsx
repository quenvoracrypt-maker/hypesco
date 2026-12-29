import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class FirestoreErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, errorMessage: '' };

  static getDerivedStateFromError(error: Error): State {
    let readable = 'Terjadi gangguan sinkronisasi database atau sesi sedang dibatasi.';
    try {
      const parsed = JSON.parse(error.message);
      if (parsed && typeof parsed.error === 'string') {
        const msgLower = parsed.error.toLowerCase();
        if (msgLower.includes('permission') || msgLower.includes('insufficient')) {
          readable =
            'Akses database ditolak sementara (kemungkinan Mode NUKE aktif atau sesi perlu login ulang dengan akun terverifikasi).';
        } else {
          readable = `Operasi ${String(parsed.operationType || 'DB').toUpperCase()} dibatasi oleh server keamanan.`;
        }
      } else if (error.message) {
        readable = error.message.slice(0, 180);
      }
    } catch {
      if (error.message) {
        readable = error.message.slice(0, 180);
      }
    }
    return { hasError: true, errorMessage: readable };
  }

  componentDidCatch(error: Error, _info: ErrorInfo) {
    console.error('HyperScope ErrorBoundary:', error.message);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#06080c] text-slate-200 flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-xl border border-rose-500/30 bg-[#0d1118] p-5 space-y-3">
            <div className="flex items-center gap-2 text-rose-400 font-semibold text-sm">
              <AlertTriangle size={18} />
              <span>Sinkronisasi Database / Runtime Terhenti</span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed break-words">
              {this.state.errorMessage}
            </p>
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, errorMessage: '' });
                window.location.reload();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-400/15 text-emerald-300 border border-emerald-400/30 hover:bg-emerald-400/25 transition-colors"
            >
              <RotateCcw size={13} />
              <span>Muat Ulang Aplikasi</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
