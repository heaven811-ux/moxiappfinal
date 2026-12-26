import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  RefreshCw,
  RotateCcw,
  ScanLine,
  ShieldAlert,
  SwitchCamera,
  X,
} from 'lucide-react';
import {
  scanPlateWithCamera,
  verifyPassengerRidePlate,
  verifyPlateAndGoOnline,
} from '../lib/supabaseService';
import type { MotorcyclePlate, RideSession } from '../types/motoya';

interface LivePlateCameraModalProps {
  mode: 'verify-connect' | 'read-fill' | 'passenger-verify';
  expectedPlate?: string;
  rideId?: string;
  title?: string;
  subtitle?: string;
  onClose: () => void;
  onPlateRead?: (plateText: string, imageDataUrl: string) => void;
  onVerifiedConnect?: (vehicle: MotorcyclePlate, detectedPlate: string) => Promise<void> | void;
  onPassengerVerified?: (ride: RideSession, detectedPlate: string) => Promise<void> | void;
  onPassengerMismatch?: (
    detectedPlate?: string,
    expectedPlate?: string,
    errorMsg?: string
  ) => void;
}

export function LivePlateCameraModal({
  mode,
  expectedPlate,
  rideId,
  title,
  subtitle,
  onClose,
  onPlateRead,
  onVerifiedConnect,
  onPassengerVerified,
  onPassengerMismatch,
}: LivePlateCameraModalProps) {
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [startingCamera, setStartingCamera] = useState(true);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [capturedPreview, setCapturedPreview] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [isMismatchError, setIsMismatchError] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const startStream = useCallback(
    async (facing: 'environment' | 'user') => {
      stopStream();
      setCameraError(null);
      setStartingCamera(true);
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          setCameraError(
            'Tu navegador no permite usar la cámara en vivo. Abre Moxi en Chrome o Safari con HTTPS.'
          );
          return;
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facing },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
      } catch {
        setCameraError(
          'No se pudo activar la cámara en vivo. Concede permiso de cámara para escanear la placa (no se permite subir fotos de la galería).'
        );
      } finally {
        setStartingCamera(false);
      }
    },
    [stopStream]
  );

  useEffect(() => {
    if (capturedPreview) {
      stopStream();
      return;
    }
    void startStream(facingMode);
    return () => {
      stopStream();
    };
  }, [capturedPreview, facingMode, startStream, stopStream]);

  const handleCaptureAndScan = async () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) {
      setCameraError('La cámara aún está enfocando. Espera un segundo e intenta de nuevo.');
      return;
    }

    const maxWidth = 900;
    const scale = Math.min(1, maxWidth / video.videoWidth);
    const targetW = Math.round(video.videoWidth * scale);
    const targetH = Math.round(video.videoHeight * scale);

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.drawImage(video, 0, 0, targetW, targetH);
    const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.7);

    setCapturedPreview(jpegDataUrl);
    setScanError(null);
    setIsMismatchError(false);
    setAnalyzing(true);
    stopStream();

    try {
      if (mode === 'verify-connect') {
        if (!expectedPlate) {
          throw new Error('No hay una placa aprobada asociada para verificar.');
        }
        const result = await verifyPlateAndGoOnline(expectedPlate, jpegDataUrl);
        await onVerifiedConnect?.(result.vehicle, result.detectedPlate);
        onClose();
      } else if (mode === 'passenger-verify') {
        if (!rideId) {
          throw new Error('No encontramos el viaje activo para validar la placa.');
        }
        const result = await verifyPassengerRidePlate(rideId, jpegDataUrl);
        if (result.matched) {
          await onPassengerVerified?.(result.ride, result.detectedPlate);
          onClose();
        } else if (result.mismatch) {
          const mismatchMsg =
            result.error ||
            '¡ALERTA! Esta placa no corresponde a tu conductor asignado. No te subas';
          setIsMismatchError(true);
          setScanError(mismatchMsg);
          onPassengerMismatch?.(result.detectedPlate, result.expectedPlate, mismatchMsg);
        } else {
          setIsMismatchError(false);
          setScanError(
            result.error ||
              'No se pudo leer la placa. Toma una foto más nítida enfocando la placa.'
          );
        }
      } else {
        const result = await scanPlateWithCamera(jpegDataUrl);
        onPlateRead?.(result.plateText, jpegDataUrl);
        onClose();
      }
    } catch (err) {
      setIsMismatchError(false);
      setScanError(
        err instanceof Error
          ? err.message
          : 'No se pudo validar la placa. Toma una foto más nítida enfocando la placa.'
      );
    } finally {
      setAnalyzing(false);
    }
  };

  const handleRetake = () => {
    setCapturedPreview(null);
    setScanError(null);
    setIsMismatchError(false);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Escáner automático de placa con cámara en vivo"
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
    >
      <div className="bg-white border border-[#FEF08A] rounded-3xl max-w-lg w-full p-5 sm:p-6 space-y-4 my-auto shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-xs font-bold text-[#111827] flex items-center gap-1.5">
              <ScanLine className="w-4 h-4" />
              <span>Escáner de placa con cámara en vivo</span>
            </div>
            <h3 className="font-display text-lg sm:text-xl font-bold text-[#111827] mt-0.5">
              {title
                ? title
                : mode === 'verify-connect'
                ? 'Confirma la placa de tu moto para conectarte'
                : mode === 'passenger-verify'
                ? 'Valida la placa de la moto que llegó'
                : 'Lee automáticamente la placa de tu moto'}
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">
              {subtitle
                ? subtitle
                : mode === 'passenger-verify' && expectedPlate
                ? `Apunta la cámara en vivo a la placa de la moto antes de subirte. Debe coincidir con ${expectedPlate} (solo cámara en vivo, sin galería).`
                : mode === 'verify-connect' && expectedPlate
                ? `Toma una foto en vivo de la placa ${expectedPlate}. No se permite cargar fotos de galería.`
                : 'Enfoca la placa colombiana (ej. ABC12D o ABC123) con la cámara en vivo. Se leerá automáticamente y se guardará como evidencia.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[40px] min-h-[40px] rounded-xl hover:bg-slate-100 flex items-center justify-center cursor-pointer shrink-0"
            aria-label="Cerrar escáner"
          >
            <X className="w-5 h-5 text-slate-600" />
          </button>
        </div>

        <div className="rounded-2xl bg-[#111827] p-3 space-y-3 text-white">
          <div className="relative aspect-[4/3] w-full rounded-xl overflow-hidden bg-black flex items-center justify-center">
            {capturedPreview ? (
              <img
                src={capturedPreview}
                alt="Captura en vivo de placa"
                className="w-full h-full object-cover"
              />
            ) : (
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover"
              />
            )}

            {!capturedPreview && !startingCamera && !cameraError && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
                <div className="w-56 sm:w-64 h-28 border-2 border-[#FACC15] rounded-xl bg-black/15 flex items-end justify-center pb-2">
                  <span className="text-[11px] font-mono-tabular font-semibold text-[#FACC15] bg-black/65 px-2 py-0.5 rounded">
                    Encuadra la placa aquí
                  </span>
                </div>
              </div>
            )}

            {startingCamera && !capturedPreview && (
              <div className="absolute inset-0 bg-black/75 flex items-center justify-center text-xs text-slate-200">
                Iniciando cámara en vivo...
              </div>
            )}

            {analyzing && (
              <div className="absolute inset-0 bg-black/75 flex flex-col items-center justify-center gap-2 text-xs text-white px-4 text-center">
                <RefreshCw className="w-6 h-6 text-[#FACC15] animate-spin" />
                <span className="font-semibold">Leyendo placa con visión Gemini...</span>
                <span className="text-slate-300">
                  {mode === 'passenger-verify'
                    ? 'Comparando con la placa oficial de tu conductor asignado en Supabase'
                    : 'Verificando coincidencia con tu moto aprobada en Supabase'}
                </span>
              </div>
            )}
          </div>

          {cameraError && (
            <div className="rounded-xl bg-red-950/85 border border-red-500/40 p-3 text-xs text-red-200 space-y-2">
              <p>{cameraError}</p>
              <button
                type="button"
                onClick={() => void startStream(facingMode)}
                className="min-h-[36px] px-3 py-1.5 rounded-lg bg-white text-[#111827] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Reintentar cámara
              </button>
            </div>
          )}

          {scanError && (
            <div
              role="alert"
              className={
                isMismatchError
                  ? 'rounded-2xl bg-red-600 border-2 border-red-300 p-4 text-white flex items-start gap-3 shadow-lg'
                  : 'rounded-xl bg-red-950/90 border border-red-400/50 p-3 text-xs text-red-100 flex items-start gap-2'
              }
            >
              {isMismatchError ? (
                <ShieldAlert className="w-6 h-6 text-white shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-red-300 shrink-0 mt-0.5" />
              )}
              <div className="space-y-1">
                <div className={isMismatchError ? 'text-sm sm:text-base font-bold leading-snug' : ''}>
                  {scanError}
                </div>
                {isMismatchError && (
                  <p className="text-xs text-red-100">
                    El inicio del viaje permanece bloqueado por tu seguridad. Verifica la placa oficial o cancela cuando esté disponible.
                  </p>
                )}
              </div>
            </div>
          )}

          {capturedPreview ? (
            <div className="flex gap-2.5">
              <button
                type="button"
                disabled={analyzing}
                onClick={handleRetake}
                className="flex-1 min-h-[46px] px-4 py-2.5 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-[#111827] disabled:opacity-50 text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                Tomar foto de nuevo
              </button>
              <button
                type="button"
                disabled={analyzing}
                onClick={onClose}
                className="min-h-[46px] px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-medium cursor-pointer"
              >
                Cancelar
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() =>
                  setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'))
                }
                className="min-h-[44px] px-2 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-[11px] font-medium inline-flex items-center justify-center gap-1 cursor-pointer"
              >
                <SwitchCamera className="w-3.5 h-3.5" />
                Voltear
              </button>
              <button
                type="button"
                disabled={startingCamera || Boolean(cameraError) || analyzing}
                onClick={() => void handleCaptureAndScan()}
                className="min-h-[44px] px-3 py-2 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-[#111827] disabled:opacity-50 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Camera className="w-4 h-4" />
                Escanear
              </button>
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-2 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-[11px] font-medium inline-flex items-center justify-center gap-1 cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5 hidden" />
                Cerrar
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
