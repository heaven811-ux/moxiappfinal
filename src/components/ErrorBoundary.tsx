import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface Props {
  children: React.ReactNode;
}

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMessage: error.message || 'Ocurrió un error inesperado.',
    };
  }

  override render() {
    if (this.state.hasError) {
      let friendly = 'No fue posible completar la operación con la base de datos.';
      try {
        const parsed = JSON.parse(this.state.errorMessage) as { error?: string; operationType?: string };
        if (parsed.error?.includes('Missing or insufficient permissions')) {
          friendly =
            'Permiso denegado al acceder a los registros. Verifica que tu cuenta esté registrada y tu correo verificado.';
        } else if (parsed.error?.includes('Quota exceeded')) {
          friendly = 'Se alcanzó el límite diario de consultas de Firestore. Intenta nuevamente mañana.';
        }
      } catch {
        // Non-JSON error message
      }

      return (
        <div className="min-h-screen bg-[#FEFCE8] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-[#FEF08A] rounded-2xl p-8 text-center shadow-sm">
            <div className="w-12 h-12 rounded-xl bg-[#FACC15] text-[#111827] flex items-center justify-center mx-auto mb-5">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h2 className="text-xl font-bold text-[#111827] mb-2">Algo salió mal</h2>
            <p className="text-sm text-slate-600 leading-relaxed mb-6">{friendly}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#111827] text-white text-sm font-semibold hover:bg-black transition-colors min-h-[44px] cursor-pointer"
            >
              <RotateCcw className="w-4 h-4 text-[#FACC15]" />
              Recargar Moxi
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
