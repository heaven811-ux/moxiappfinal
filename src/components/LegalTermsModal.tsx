import { useEffect, useRef } from 'react';
import { CheckCircle2, FileText, X } from 'lucide-react';

interface LegalTermsModalProps {
  open: boolean;
  focusSection?: 'terms' | 'privacy';
  alreadyAccepted: boolean;
  onClose: () => void;
  onAcceptAndClose: () => void;
}

export function LegalTermsModal({
  open,
  focusSection = 'terms',
  alreadyAccepted,
  onClose,
  onAcceptAndClose,
}: LegalTermsModalProps) {
  const privacySectionRef = useRef<HTMLDivElement | null>(null);
  const bodyScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    const timer = window.setTimeout(() => {
      if (focusSection === 'privacy' && privacySectionRef.current) {
        privacySectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else if (bodyScrollRef.current) {
        bodyScrollRef.current.scrollTop = 0;
      }
    }, 40);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.clearTimeout(timer);
    };
  }, [open, focusSection, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="legal-modal-title"
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[88vh] bg-white border border-[#FEF08A] rounded-3xl overflow-hidden flex flex-col shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 sm:px-6 sm:py-5 border-b border-[#FEF08A] flex items-start justify-between gap-4 bg-[#FFFBEB]">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#FACC15] text-[#111827] border border-[#111827] flex items-center justify-center shrink-0">
              <FileText className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold text-[#111827]">
                Cumplimiento Legal · Ley 1581 de 2012 (Colombia)
              </div>
              <h2
                id="legal-modal-title"
                className="font-display text-base sm:text-lg font-bold text-[#111827] leading-snug mt-0.5"
              >
                TÉRMINOS Y CONDICIONES DE USO Y POLÍTICA DE PROTECCIÓN DE DATOS – MOXI
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar ventana legal"
            className="min-w-[44px] min-h-[44px] rounded-xl text-slate-500 hover:text-[#111827] hover:bg-slate-200/70 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div
          ref={bodyScrollRef}
          className="p-5 sm:p-6 overflow-y-auto space-y-5 text-[15px] leading-relaxed text-slate-700"
        >
          <section className="space-y-1.5">
            <h3 className="text-sm sm:text-base font-bold text-[#111827]">
              1. Naturaleza de la Plataforma:
            </h3>
            <p>
              Moxi es exclusivamente una plataforma tecnológica de intermediación y contacto entre
              usuarios particulares. Moxi no es una empresa prestadora de servicio público de
              transporte ni posee flota propia de vehículos. Cada conductor actúa de manera
              independiente y es el único responsable del cumplimiento de las normas de tránsito
              vigentes en Colombia, así como de mantener al día su licencia de conducción, SOAT y
              revisión técnico-mecánica.
            </p>
          </section>

          <section className="space-y-1.5 pt-4 border-t border-slate-100">
            <h3 className="text-sm sm:text-base font-bold text-[#111827]">
              2. Seguridad y Verificación (KYC):
            </h3>
            <p>
              Con el fin de prevenir suplantaciones de identidad y garantizar la seguridad de la
              comunidad, Moxi realiza validación documental y biométrica (cédula de ciudadanía,
              documentos del vehículo y fotografía en tiempo real). El uso de información falsa o de
              terceros ocasionará el bloqueo inmediato de la cuenta y el reporte a las autoridades
              competentes.
            </p>
          </section>

          <section
            ref={privacySectionRef}
            className={`space-y-1.5 pt-4 border-t border-slate-100 rounded-2xl transition-colors ${
              focusSection === 'privacy' ? 'bg-[#FACC15]/15 p-4 border border-[#FACC15]' : ''
            }`}
          >
            <h3 className="text-sm sm:text-base font-bold text-[#111827]">
              3. Autorización de Tratamiento de Datos Personales (Ley 1581 de 2012 - Habeas Data):
            </h3>
            <p>
              Al marcar la casilla de aceptación, el titular autoriza de manera previa, expresa e
              informada a Moxi para recolectar, almacenar, verificar y usar sus datos personales, de
              contacto, ubicación GPS y datos biométricos (fotografía de rostro y documentos de
              identidad) exclusivamente para: (a) verificar su identidad y antecedentes; (b) conectar
              solicitudes entre usuarios; (c) gestionar pagos y comprobantes a través de pasarelas
              autorizadas; y (d) brindar soporte y seguridad durante los recorridos.
            </p>
          </section>

          <section className="space-y-1.5 pt-4 border-t border-slate-100">
            <h3 className="text-sm sm:text-base font-bold text-[#111827]">
              4. Derechos del Titular:
            </h3>
            <p>
              Como titular de los datos, usted tiene derecho a conocer, actualizar, rectificar y
              solicitar la supresión de su información personal o revocar esta autorización en
              cualquier momento a través de los canales de soporte de la aplicación, conforme a la
              Ley 1581 de 2012 y el Decreto 1377 de 2013 de la República de Colombia.
            </p>
          </section>
        </div>

        <div className="px-5 py-4 sm:px-6 border-t border-[#FEF08A] bg-[#FFFBEB] flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            Cerrar
          </button>

          <button
            type="button"
            onClick={onAcceptAndClose}
            className="min-h-[48px] px-5 py-2.5 rounded-xl bg-[#FACC15] text-[#111827] text-sm font-bold hover:bg-[#EAB308] inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4" />
            {alreadyAccepted ? 'Aceptado · Cerrar' : 'Aceptar Términos y Política'}
          </button>
        </div>
      </div>
    </div>
  );
}
