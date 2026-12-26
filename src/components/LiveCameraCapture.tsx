import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  Camera,
  CheckCircle2,
  Clock,
  RefreshCw,
  RotateCcw,
  SwitchCamera,
  Upload,
  X,
} from 'lucide-react';

interface LiveCameraCaptureProps {
  label: string;
  helperText: string;
  value?: string;
  defaultFacing?: 'user' | 'environment';
  replaceButtonLabel?: string;
  allowReplace?: boolean;
  allowFileUpload?: boolean;
  cameraButtonLabel?: string;
  uploadButtonLabel?: string;
  largeButtons?: boolean;
  busy?: boolean;
  statusText?: string;
  underReview?: boolean;
  reviewBadgeText?: string;
  onCapture: (dataUrl: string) => void | Promise<void>;
}

const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_RAW_UPLOAD_BYTES = 10 * 1024 * 1024;

export function LiveCameraCapture({
  label,
  helperText,
  value,
  defaultFacing = 'environment',
  replaceButtonLabel = 'Cambiar / Volver a tomar foto',
  allowReplace = true,
  allowFileUpload = false,
  cameraButtonLabel,
  uploadButtonLabel = 'Subir foto',
  largeButtons = false,
  busy = false,
  statusText,
  underReview = false,
  reviewBadgeText = 'Cambio en revisión por el administrador',
  onCapture,
}: LiveCameraCaptureProps) {
  const [cameraOpen, setCameraOpen] = useState(false);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>(defaultFacing);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [compressingUpload, setCompressingUpload] = useState(false);
  const [startingCamera, setStartingCamera] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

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
    async (facing: 'user' | 'environment') => {
      stopStream();
      setCameraError(null);
      setStartingCamera(true);
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          setCameraError(
            allowFileUpload
              ? 'Tu navegador no permite acceso directo a la cámara en vivo. Puedes usar el botón "Subir foto" para elegir una imagen.'
              : 'Tu navegador no permite acceso directo a la cámara en vivo. Abre Moxi en Chrome o Safari con HTTPS.'
          );
          return;
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facing },
            width: { ideal: 960 },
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
          allowFileUpload
            ? 'No se pudo acceder a la cámara en vivo. Concede permiso de cámara o usa el botón "Subir foto".'
            : 'No se pudo acceder a la cámara en vivo. Concede permiso de cámara para tomar esta fotografía (no se permite subir imágenes de la galería).'
        );
      } finally {
        setStartingCamera(false);
      }
    },
    [allowFileUpload, stopStream]
  );

  useEffect(() => {
    if (!cameraOpen) {
      stopStream();
      return;
    }
    void startStream(facingMode);
    return () => {
      stopStream();
    };
  }, [cameraOpen, facingMode, startStream, stopStream]);

  const handleTakePhoto = () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) {
      setCameraError('La cámara aún está iniciando. Espera un segundo e intenta de nuevo.');
      return;
    }

    const maxWidth = allowFileUpload ? 800 : 900;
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
    setUploadError(null);
    void onCapture(jpegDataUrl);
    setCameraOpen(false);
    stopStream();
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploadError(null);
    if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
      setUploadError('Formato no válido. Selecciona una imagen JPG, PNG o WEBP.');
      return;
    }
    if (file.size > MAX_RAW_UPLOAD_BYTES) {
      setUploadError('La imagen supera el tamaño máximo permitido (10 MB).');
      return;
    }

    setCompressingUpload(true);
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const maxWidth = 800;
        const scale = Math.min(1, maxWidth / Math.max(1, img.naturalWidth));
        const targetW = Math.max(1, Math.round(img.naturalWidth * scale));
        const targetH = Math.max(1, Math.round(img.naturalHeight * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          setUploadError('No se pudo procesar la imagen seleccionada.');
          return;
        }
        ctx.drawImage(img, 0, 0, targetW, targetH);
        const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.7);
        void onCapture(jpegDataUrl);
      } catch {
        setUploadError('No se pudo comprimir la imagen seleccionada. Intenta con otra foto.');
      } finally {
        URL.revokeObjectURL(objectUrl);
        setCompressingUpload(false);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      setCompressingUpload(false);
      setUploadError('No se pudo leer la imagen seleccionada. Verifica el archivo.');
    };
    img.src = objectUrl;
  };

  const resolvedCameraLabel =
    cameraButtonLabel ||
    (allowFileUpload
      ? defaultFacing === 'user'
        ? 'Tomar foto (cámara frontal)'
        : 'Tomar foto con cámara'
      : 'Abrir cámara en vivo (sin galería)');

  return (
    <div
      className={`rounded-2xl border p-4 space-y-3 transition-colors ${
        value
          ? 'border-emerald-300 bg-emerald-50/40'
          : 'border-[#FEF08A] bg-[#FFFBEB]'
      }`}
    >
      {allowFileUpload && (
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={handleFileChange}
        />
      )}

      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-bold text-[#111827] flex items-center gap-1.5">
            {value ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <Camera className="w-4 h-4 text-[#111827] shrink-0" />
            )}
            <span>{label}</span>
          </div>
          <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">{helperText}</p>
        </div>
      </div>

      {uploadError && (
        <div
          role="alert"
          className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-[11px] text-red-700 font-semibold"
        >
          {uploadError}
        </div>
      )}

      {value && !cameraOpen && (
        <div
          className={`flex flex-wrap sm:flex-nowrap items-center gap-3 bg-white rounded-xl p-2.5 border ${
            underReview ? 'border-orange-300 ring-1 ring-orange-200' : 'border-emerald-200'
          }`}
        >
          <div className="relative shrink-0">
            <img
              src={value}
              alt={label}
              className="w-24 h-20 rounded-lg object-cover bg-slate-100 border border-slate-200"
            />
            {underReview && (
              <span className="absolute -top-1.5 -right-1.5 px-1.5 py-0.5 rounded-md bg-orange-500 text-white font-bold text-[9px] shadow-xs">
                En revisión
              </span>
            )}
          </div>
          <div className="min-w-0 flex-1 space-y-1.5">
            {underReview ? (
              <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-orange-100 border border-orange-300 text-orange-950 font-bold text-[11px]">
                <Clock className="w-3.5 h-3.5 text-orange-700 shrink-0" />
                <span>{reviewBadgeText}</span>
              </div>
            ) : (
              <div className="text-xs font-semibold text-emerald-700">
                {busy || compressingUpload
                  ? 'Procesando imagen...'
                  : statusText || 'Foto cargada con vista previa'}
              </div>
            )}
            {allowReplace && (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy || compressingUpload}
                  onClick={() => {
                    setUploadError(null);
                    setCameraOpen(true);
                  }}
                  className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-[#FFFBEB] text-xs font-semibold text-[#111827] hover:bg-[#FEF08A] disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <RotateCcw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                  {busy ? 'Subiendo foto...' : replaceButtonLabel}
                </button>
                {allowFileUpload && (
                  <button
                    type="button"
                    disabled={busy || compressingUpload}
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {compressingUpload ? 'Procesando...' : 'Subir otra'}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {!value && !cameraOpen && (
        allowFileUpload ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={busy || compressingUpload}
              onClick={() => {
                setUploadError(null);
                setCameraOpen(true);
              }}
              className={`w-full px-4 rounded-xl bg-[#111827] text-white font-bold hover:bg-slate-800 disabled:opacity-50 transition-colors inline-flex items-center justify-center gap-2 cursor-pointer ${
                largeButtons ? 'min-h-[56px] py-3.5 text-sm' : 'min-h-[44px] py-2.5 text-xs'
              }`}
            >
              <Camera className={`${largeButtons ? 'w-5 h-5' : 'w-4 h-4'} text-[#FACC15] shrink-0`} />
              <span>{busy ? 'Subiendo foto...' : resolvedCameraLabel}</span>
            </button>
            <button
              type="button"
              disabled={busy || compressingUpload}
              onClick={() => fileInputRef.current?.click()}
              className={`w-full px-4 rounded-xl bg-white border-2 border-[#111827] text-[#111827] font-bold hover:bg-[#FEF08A]/50 disabled:opacity-50 transition-colors inline-flex items-center justify-center gap-2 cursor-pointer ${
                largeButtons ? 'min-h-[56px] py-3.5 text-sm' : 'min-h-[44px] py-2.5 text-xs'
              }`}
            >
              <Upload className={`${largeButtons ? 'w-5 h-5' : 'w-4 h-4'} shrink-0`} />
              <span>{compressingUpload ? 'Procesando...' : uploadButtonLabel}</span>
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => setCameraOpen(true)}
            className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#111827] text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50 transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <Camera className="w-4 h-4 text-[#FACC15]" />
            {busy ? 'Subiendo foto...' : resolvedCameraLabel}
          </button>
        )
      )}

      {cameraOpen && (
        <div className="rounded-xl bg-[#111827] p-3 space-y-3 text-white">
          <div className="relative aspect-[4/3] w-full rounded-lg overflow-hidden bg-black flex items-center justify-center">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="w-full h-full object-cover"
            />
            {startingCamera && (
              <div className="absolute inset-0 bg-black/70 flex items-center justify-center text-xs text-slate-200">
                Activando cámara en vivo...
              </div>
            )}
          </div>

          {cameraError && (
            <div className="rounded-lg bg-red-950/80 border border-red-500/40 p-2.5 text-[11px] text-red-200 space-y-2">
              <p>{cameraError}</p>
              <button
                type="button"
                onClick={() => void startStream(facingMode)}
                className="px-3 py-1.5 rounded-lg bg-white text-[#111827] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                Reintentar cámara
              </button>
            </div>
          )}

          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() =>
                setFacingMode((prev) => (prev === 'user' ? 'environment' : 'user'))
              }
              className="min-h-[42px] px-2 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-medium inline-flex items-center justify-center gap-1 cursor-pointer"
            >
              <SwitchCamera className="w-3.5 h-3.5" />
              Voltear
            </button>

            <button
              type="button"
              onClick={handleTakePhoto}
              disabled={startingCamera || Boolean(cameraError)}
              className="min-h-[42px] px-3 py-2 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] text-[#111827] disabled:opacity-50 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Camera className="w-4 h-4" />
              Tomar foto
            </button>

            <button
              type="button"
              onClick={() => setCameraOpen(false)}
              className="min-h-[42px] px-2 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-medium inline-flex items-center justify-center gap-1 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              Cerrar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
