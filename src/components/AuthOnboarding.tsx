import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Bike,
  Camera,
  Car,
  CarTaxiFront,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogOut,
  PlusCircle,
  ShieldCheck,
  Smartphone,
  Trash2,
  User,
  UserPlus,
} from 'lucide-react';
import type { User as FirebaseUser } from 'firebase/auth';
import {
  BLUEPRINT_LIMITS,
  DEFAULT_OFFICIAL_TARIFF,
  evaluateDocumentExpiration,
  evaluateLicenseExpiration,
  getTariffForVehicle,
  KYC_DOC_LABELS,
  type KycDocType,
  normalizePlate,
  type UserRole,
  type VehicleType,
} from '../types/motoya';
import type { PhoneAuthSession } from '../lib/authSession';
import {
  type AdditionalVehiclePayload,
  loginWithPhonePassword,
  registerWithPhonePassword,
  sendRegistrationOtp,
  submitKycRegistration,
  verifyRegistrationOtp,
} from '../lib/kycClient';
import { LegalTermsModal } from './LegalTermsModal';
import { LiveCameraCapture } from './LiveCameraCapture';
import { LivePlateCameraModal } from './LivePlateCameraModal';
import { PWAInstallButton } from './PWAInstallButton';

const HERO_IMG = '/src/assets/images/hero_mototaxi_city_1796698232428.jpg';

type VehicleCategory = VehicleType;

const VEHICLE_PRESETS: Record<
  VehicleCategory,
  { label: string; brand: string; model: string; color: string; plateHint: string }
> = {
  moto: {
    label: 'Moto',
    brand: 'Yamaha',
    model: 'FZ 150',
    color: 'Negro',
    plateHint: 'Ej. ABC12D',
  },
  taxi: {
    label: 'Taxi',
    brand: 'Hyundai',
    model: 'Grand i10 Taxi',
    color: 'Amarillo',
    plateHint: 'Ej. ABC123',
  },
  carro: {
    label: 'Carro',
    brand: 'Chevrolet',
    model: 'Spark GT',
    color: 'Gris',
    plateHint: 'Ej. ABC123',
  },
};

interface AuthGateProps {
  onSignIn: () => Promise<void>;
  onPhoneAuthSuccess?: (session: PhoneAuthSession, createdRole?: 'passenger' | 'driver') => Promise<void> | void;
  loading: boolean;
  errorMsg: string | null;
}

function normalizeColombianInputDigits(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.startsWith('57') && digits.length > 10) {
    return digits.slice(2, 12);
  }
  return digits.slice(0, 10);
}

interface CapturedMemoryPhoto {
  file: File;
  previewDataUrl: string;
}

const MAX_RAW_CAMERA_BYTES = 15 * 1024 * 1024;

function compressImageFileToJpeg(
  rawFile: File,
  fallbackName: string
): Promise<CapturedMemoryPhoto> {
  return new Promise((resolve, reject) => {
    if (!rawFile.type || !rawFile.type.startsWith('image/')) {
      reject(new Error('El archivo capturado no es una imagen válida.'));
      return;
    }
    if (rawFile.size > MAX_RAW_CAMERA_BYTES) {
      reject(new Error('La imagen supera el tamaño máximo permitido (15 MB).'));
      return;
    }

    const objectUrl = URL.createObjectURL(rawFile);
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
          reject(new Error('No se pudo procesar la fotografía en el dispositivo.'));
          return;
        }
        ctx.drawImage(img, 0, 0, targetW, targetH);
        const previewDataUrl = canvas.toDataURL('image/jpeg', 0.7);
        canvas.toBlob(
          (blob) => {
            if (!blob) {
              resolve({ file: rawFile, previewDataUrl });
              return;
            }
            const safeName = `${fallbackName}.jpg`;
            const compressedFile = new File([blob], safeName, {
              type: 'image/jpeg',
              lastModified: Date.now(),
            });
            resolve({ file: compressedFile, previewDataUrl });
          },
          'image/jpeg',
          0.7
        );
      } catch (err) {
        reject(
          err instanceof Error
            ? err
            : new Error('No se pudo comprimir la fotografía capturada.')
        );
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('No se pudo leer la fotografía capturada. Intenta tomarla de nuevo.'));
    };
    img.src = objectUrl;
  });
}

function DirectCameraCaptureCard({
  id,
  title,
  subtitle,
  captureMode,
  file,
  previewUrl,
  onCaptured,
  onError,
}: {
  id: string;
  title: string;
  subtitle: string;
  captureMode: 'user' | 'environment';
  file: File | null;
  previewUrl: string;
  onCaptured: (captured: CapturedMemoryPhoto) => void;
  onError: (msg: string) => void;
}) {
  const [processing, setProcessing] = useState(false);
  const inputRef = React.useRef<HTMLInputElement | null>(null);

  const handleChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files?.[0];
    e.target.value = '';
    if (!selected) return;
    setProcessing(true);
    try {
      const captured = await compressImageFileToJpeg(selected, id);
      onCaptured(captured);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'No se pudo capturar la foto.');
    } finally {
      setProcessing(false);
    }
  };

  const hasPhoto = Boolean(file && previewUrl);

  return (
    <div
      className={`rounded-2xl border-2 p-4 sm:p-5 transition-all space-y-3 ${
        hasPhoto
          ? 'border-emerald-500 bg-emerald-50/60'
          : 'border-[#111827] bg-[#FFFBEB] shadow-sm'
      }`}
    >
      <input
        ref={inputRef}
        id={id}
        type="file"
        accept="image/*"
        capture={captureMode}
        className="hidden"
        onChange={(e) => void handleChange(e)}
      />

      {hasPhoto && (
        <div className="flex items-center gap-3.5 bg-white rounded-xl p-2.5 border border-emerald-200">
          <img
            src={previewUrl}
            alt={title}
            className="w-24 h-20 rounded-lg object-cover bg-slate-100 border border-emerald-300 shrink-0"
          />
          <div className="min-w-0 flex-1">
            <div className="text-xs font-extrabold text-emerald-800 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>Vista previa lista</span>
            </div>
            <p className="text-[11px] font-medium text-slate-600 mt-0.5">
              {processing ? 'Procesando nueva foto...' : 'Guardada en memoria · Se subirá al finalizar'}
            </p>
          </div>
        </div>
      )}

      <button
        type="button"
        disabled={processing}
        onClick={() => inputRef.current?.click()}
        className={`w-full min-h-[58px] px-4 py-3.5 rounded-xl font-extrabold text-sm sm:text-base transition-colors flex flex-col sm:flex-row items-center justify-center gap-1.5 sm:gap-2 cursor-pointer disabled:opacity-60 ${
          hasPhoto
            ? 'bg-white border-2 border-emerald-600 text-emerald-900 hover:bg-emerald-50'
            : 'bg-[#111827] text-[#FACC15] hover:bg-black shadow-sm'
        }`}
      >
        <span>{processing ? 'Procesando foto...' : hasPhoto ? `Volver a tomar · ${title}` : title}</span>
      </button>

      {!hasPhoto && (
        <p className="text-[11px] text-slate-600 text-center leading-relaxed">{subtitle}</p>
      )}
    </div>
  );
}

export function AuthGate({ onSignIn, onPhoneAuthSuccess, loading, errorMsg }: AuthGateProps) {
  const [authTab, setAuthTab] = useState<'login' | 'register'>('login');
  const [registerRole, setRegisterRole] = useState<'passenger' | 'driver' | null>('passenger');
  const [passengerStep, setPassengerStep] = useState<1 | 2>(1);
  const [fotoPerfilFile, setFotoPerfilFile] = useState<File | null>(null);
  const [fotoPerfilPreview, setFotoPerfilPreview] = useState<string>('');
  const [cedulaFrenteFile, setCedulaFrenteFile] = useState<File | null>(null);
  const [cedulaFrentePreview, setCedulaFrentePreview] = useState<string>('');

  // Login tab state
  const [loginPhone, setLoginPhone] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [loggingInPhone, setLoggingInPhone] = useState(false);

  // Shared signup state
  const [regFullName, setRegFullName] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [showRegPassword, setShowRegPassword] = useState(false);
  const [regCity, setRegCity] = useState('Bogotá');
  const [regAceptoTerminos, setRegAceptoTerminos] = useState(false);
  const [regFechaAceptacion, setRegFechaAceptacion] = useState<string | null>(null);
  const [legalModalSection, setLegalModalSection] = useState<'terms' | 'privacy' | null>(null);

  // Driver signup extra fields
  const [regDocumentNumber, setRegDocumentNumber] = useState('');
  const [regEmergencyName, setRegEmergencyName] = useState('');
  const [regEmergencyPhone, setRegEmergencyPhone] = useState('');
  const [regPlate, setRegPlate] = useState('');
  const [regVehicleType, setRegVehicleType] = useState<VehicleCategory>('moto');
  const [regMotoBrand, setRegMotoBrand] = useState(VEHICLE_PRESETS.moto.brand);
  const [regMotoModel, setRegMotoModel] = useState(VEHICLE_PRESETS.moto.model);
  const [regMotoColor, setRegMotoColor] = useState(VEHICLE_PRESETS.moto.color);
  const [regPhotos, setRegPhotos] = useState<Partial<Record<KycDocType, string>>>({});
  const [regLicenseExpiry, setRegLicenseExpiry] = useState('');
  const [regSoatExpiry, setRegSoatExpiry] = useState('');
  const [regTecnoExpiry, setRegTecnoExpiry] = useState('');
  const [manualPlateMode, setManualPlateMode] = useState(false);
  const [plateScannerTarget, setPlateScannerTarget] = useState<'primary' | 'secondary' | null>(null);

  // Driver signup optional 2nd vehicle (e.g. Moto + Carro/Taxi)
  const [addSecondVehicle, setAddSecondVehicle] = useState(false);
  const [secVehicleType, setSecVehicleType] = useState<VehicleType>('carro');
  const [secPlate, setSecPlate] = useState('');
  const [secMotoBrand, setSecMotoBrand] = useState(VEHICLE_PRESETS.carro.brand);
  const [secMotoModel, setSecMotoModel] = useState(VEHICLE_PRESETS.carro.model);
  const [secMotoColor, setSecMotoColor] = useState(VEHICLE_PRESETS.carro.color);
  const [secPhotos, setSecPhotos] = useState<Partial<Record<KycDocType, string>>>({});
  const [secSoatExpiry, setSecSoatExpiry] = useState('');
  const [secTecnoExpiry, setSecTecnoExpiry] = useState('');
  const [secManualPlateMode, setSecManualPlateMode] = useState(false);

  const [submittingPhoneReg, setSubmittingPhoneReg] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const displayError = localError || errorMsg;

  const handleToggleConsent = (checked: boolean) => {
    setLocalError(null);
    setRegAceptoTerminos(checked);
    setRegFechaAceptacion(checked ? new Date().toISOString() : null);
  };

  const handlePhoneLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    const phone10 = normalizeColombianInputDigits(loginPhone);
    if (!/^3\d{9}$/.test(phone10)) {
      setLocalError('Ingresa tu celular en Colombia (10 dígitos, ej. 3134306763).');
      return;
    }
    if (loginPassword.trim().length < 6) {
      setLocalError('Ingresa tu contraseña (mínimo 6 caracteres o 6 dígitos).');
      return;
    }

    setLoggingInPhone(true);
    try {
      const session = await loginWithPhonePassword({
        phone: phone10,
        password: loginPassword.trim(),
      });
      await onPhoneAuthSuccess?.(session);
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'No pudimos iniciar sesión con tu celular.'
      );
    } finally {
      setLoggingInPhone(false);
    }
  };

  const handlePassengerRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    if (!fotoPerfilFile || !fotoPerfilPreview || !cedulaFrenteFile || !cedulaFrentePreview) {
      setPassengerStep(1);
      setLocalError('Debes tomar tu foto de perfil en vivo y la foto frontal de tu cédula.');
      return;
    }
    const phone10 = normalizeColombianInputDigits(regPhone);
    if (regFullName.trim().length < BLUEPRINT_LIMITS.NAME_MIN) {
      setLocalError('Ingresa tu nombre completo.');
      return;
    }
    if (
      !BLUEPRINT_LIMITS.DOC_REGEX.test(regDocumentNumber.trim()) ||
      regDocumentNumber.trim().length < BLUEPRINT_LIMITS.DOC_MIN
    ) {
      setLocalError('Ingresa tu número de Cédula de Ciudadanía válido (sin espacios).');
      return;
    }
    if (regCity.trim().length < BLUEPRINT_LIMITS.CITY_MIN) {
      setLocalError('Indica tu ciudad.');
      return;
    }
    if (regEmergencyName.trim().length < BLUEPRINT_LIMITS.NAME_MIN) {
      setLocalError('Ingresa el nombre de tu contacto de emergencia.');
      return;
    }
    if (!/^[0-9+\-()\s]{7,20}$/.test(regEmergencyPhone.trim())) {
      setLocalError('Ingresa un teléfono válido para tu contacto de emergencia.');
      return;
    }
    if (!/^3\d{9}$/.test(phone10)) {
      setLocalError('Ingresa un número celular colombiano válido (+57, ej. 3134306763).');
      return;
    }
    if (!/^\d{6}$/.test(regPassword.trim())) {
      setLocalError('Tu contraseña de pasajero debe tener exactamente 6 dígitos numéricos.');
      return;
    }
    if (!regAceptoTerminos) {
      setLocalError('Debes aceptar los Términos y Condiciones y la Política de Privacidad.');
      return;
    }

    setSubmittingPhoneReg(true);
    try {
      const { session } = await registerWithPhonePassword({
        role: 'passenger',
        fullName: regFullName.trim(),
        phone: phone10,
        password: regPassword.trim(),
        city: regCity.trim() || 'Bogotá',
        documentNumber: regDocumentNumber.trim().replace(/[^a-zA-Z0-9-]/g, ''),
        emergencyContactName: regEmergencyName.trim(),
        emergencyContactPhone: regEmergencyPhone.trim(),
        photos: {
          profile_live: fotoPerfilPreview,
          cedula_front: cedulaFrentePreview,
        },
        aceptoTerminos: true,
        fechaAceptacionTerminos: regFechaAceptacion || new Date().toISOString(),
      });
      setFotoPerfilFile(null);
      setFotoPerfilPreview('');
      setCedulaFrenteFile(null);
      setCedulaFrentePreview('');
      await onPhoneAuthSuccess?.(session, 'passenger');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'No pudimos crear tu cuenta de pasajero.');
    } finally {
      setSubmittingPhoneReg(false);
    }
  };

  const handleDriverRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    const phone10 = normalizeColombianInputDigits(regPhone);
    const cleanPlate = normalizePlate(regPlate);

    if (regFullName.trim().length < BLUEPRINT_LIMITS.NAME_MIN) {
      setLocalError('Ingresa tu nombre completo.');
      return;
    }
    if (!/^3\d{9}$/.test(phone10)) {
      setLocalError('Ingresa un número celular colombiano válido (+57, ej. 3134306763).');
      return;
    }
    if (regPassword.trim().length < 6) {
      setLocalError('Crea una contraseña de mínimo 6 caracteres o dígitos.');
      return;
    }
    if (!BLUEPRINT_LIMITS.DOC_REGEX.test(regDocumentNumber.trim()) || regDocumentNumber.trim().length < 5) {
      setLocalError('Ingresa tu número de Cédula de Ciudadanía válido (sin espacios).');
      return;
    }
    if (regEmergencyName.trim().length < 2 || !/^[0-9+\-()\s]{7,20}$/.test(regEmergencyPhone.trim())) {
      setLocalError('Ingresa un nombre y teléfono válido de contacto de emergencia.');
      return;
    }
    if (!regPhotos.profile_live) {
      setLocalError('Debes tomarte tu foto selfie en vivo con la cámara.');
      return;
    }
    if (!BLUEPRINT_LIMITS.PLATE_REGEX.test(cleanPlate) || cleanPlate.length !== 6) {
      setLocalError(
        `Escanea o ingresa la placa de 6 caracteres de tu ${VEHICLE_PRESETS[regVehicleType].label.toLowerCase()} (${VEHICLE_PRESETS[regVehicleType].plateHint}).`
      );
      return;
    }
    if (regMotoBrand.trim().length < 2 || regMotoColor.trim().length < 2) {
      setLocalError(
        `Ingresa la marca y el color de tu ${VEHICLE_PRESETS[regVehicleType].label.toLowerCase()}.`
      );
      return;
    }
    if (!regPhotos.plate_photo) {
      setLocalError('Debes tomar la Foto de placa en vivo de tu vehículo.');
      return;
    }
    if (!regPhotos.vehicle_photo) {
      setLocalError('Debes subir la Foto del vehículo / moto.');
      return;
    }
    if (!regPhotos.property_card) {
      setLocalError('Debes subir la Tarjeta de Propiedad del vehículo.');
      return;
    }
    if (!regSoatExpiry) {
      setLocalError('Debes ingresar la fecha de vencimiento del SOAT de tu vehículo.');
      return;
    }
    if (!regTecnoExpiry) {
      setLocalError('Debes ingresar la fecha de vencimiento de la Revisión Tecnomecánica.');
      return;
    }
    if (!regPhotos.driver_license) {
      setLocalError('Debes subir la Foto de la Licencia de Conducción (Pase).');
      return;
    }
    if (!regLicenseExpiry) {
      setLocalError('Debes ingresar la fecha de vencimiento de tu Licencia de Conducción (Pase).');
      return;
    }

    let secondVehiclePayload: AdditionalVehiclePayload | null = null;
    if (addSecondVehicle) {
      const cleanSecPlate = normalizePlate(secPlate);
      if (!BLUEPRINT_LIMITS.PLATE_REGEX.test(cleanSecPlate) || cleanSecPlate.length !== 6) {
        setLocalError(
          `Escanea o ingresa la placa de 6 caracteres para tu segundo vehículo (${VEHICLE_PRESETS[secVehicleType].plateHint}).`
        );
        return;
      }
      if (cleanSecPlate === cleanPlate) {
        setLocalError('La placa del segundo vehículo debe ser diferente a la placa principal.');
        return;
      }
      if (secMotoBrand.trim().length < 2 || secMotoColor.trim().length < 2) {
        setLocalError('Ingresa la marca y el color de tu segundo vehículo.');
        return;
      }
      if (!secPhotos.plate_photo) {
        setLocalError('Debes tomar la Foto de placa en vivo de tu segundo vehículo.');
        return;
      }
      if (!secPhotos.vehicle_photo) {
        setLocalError('Debes subir la Foto del segundo vehículo / moto.');
        return;
      }
      if (!secPhotos.property_card) {
        setLocalError('Debes subir la Tarjeta de Propiedad del segundo vehículo.');
        return;
      }
      if (!secSoatExpiry) {
        setLocalError('Debes ingresar la fecha de vencimiento del SOAT de tu segundo vehículo.');
        return;
      }
      if (!secTecnoExpiry) {
        setLocalError('Debes ingresar la fecha de vencimiento de la Revisión Tecnomecánica de tu segundo vehículo.');
        return;
      }
      secondVehiclePayload = {
        plate: cleanSecPlate,
        vehicleType: secVehicleType,
        motoBrand: secMotoBrand.trim(),
        motoModel: secMotoModel.trim() || VEHICLE_PRESETS[secVehicleType].model,
        motoColor: secMotoColor.trim(),
        soatVencimiento: secSoatExpiry,
        tecnomecanicaVencimiento: secTecnoExpiry,
        photos: secPhotos,
      };
    }

    if (!regAceptoTerminos) {
      setLocalError('Debes aceptar los Términos y Condiciones y la Política de Privacidad.');
      return;
    }

    setSubmittingPhoneReg(true);
    try {
      const { session } = await registerWithPhonePassword({
        role: 'driver',
        fullName: regFullName.trim(),
        phone: phone10,
        password: regPassword.trim(),
        city: regCity.trim() || 'Bogotá',
        documentNumber: regDocumentNumber.trim().replace(/[^a-zA-Z0-9-]/g, ''),
        emergencyContactName: regEmergencyName.trim(),
        emergencyContactPhone: regEmergencyPhone.trim(),
        plate: cleanPlate,
        vehicleType: regVehicleType,
        motoBrand: regMotoBrand.trim(),
        motoModel: regMotoModel.trim() || VEHICLE_PRESETS[regVehicleType].model,
        motoColor: regMotoColor.trim(),
        soatVencimiento: regSoatExpiry,
        tecnomecanicaVencimiento: regTecnoExpiry,
        photos: regPhotos,
        licenseExpiry: regLicenseExpiry,
        secondVehicle: secondVehiclePayload,
        aceptoTerminos: true,
        fechaAceptacionTerminos: regFechaAceptacion || new Date().toISOString(),
      });
      await onPhoneAuthSuccess?.(session, 'driver');
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'No pudimos enviar tu solicitud de conductor.'
      );
    } finally {
      setSubmittingPhoneReg(false);
    }
  };

  return (
    <section className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-12">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start">
        {/* Brand & Value Proposition */}
        <div className="lg:col-span-5 flex flex-col justify-center space-y-5">
          <div className="flex items-center gap-3.5">
            <img
              src="/logo-moxi.png"
              alt="Logo oficial Moxi"
              className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-white border-2 border-[#FACC15] object-contain p-1 shadow-sm shrink-0"
            />
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-2 self-start px-3 py-1 rounded-lg bg-[#FACC15] border border-[#111827] text-xs font-bold text-[#111827]">
                Moxi · Tu moto-taxi seguro
              </div>
              <div className="text-xs font-semibold text-slate-600 dark:text-[#CBD5E1]">
                Sin correo obligatorio · Entra solo con tu celular
              </div>
            </div>
          </div>

          <h1 className="font-display text-3xl sm:text-4xl font-bold text-[#111827] dark:text-white tracking-tight leading-[1.12] text-balance">
            Viaja o trabaja en moto con acceso directo desde tu celular.
          </h1>

          <p className="text-sm sm:text-base text-slate-600 dark:text-[#CBD5E1] leading-relaxed">
            Crea tu cuenta de Pasajero en segundos con tu número +57 o registra tu moto y documentos
            como Conductor verificado.
          </p>

          <div className="flex flex-wrap items-center gap-3">
            <PWAInstallButton />
          </div>

          <div className="relative h-52 sm:h-60 rounded-3xl overflow-hidden bg-slate-200 hidden lg:block">
            <img
              src={HERO_IMG}
              alt="Motociclista de taxi urbano en la ciudad"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-transparent" />
            <div className="absolute bottom-0 left-0 right-0 p-5 text-white">
              <div className="text-xs font-semibold text-[#FACC15] mb-1">
                Seguridad antifraude en cada viaje Moxi
              </div>
              <div className="font-display text-base font-semibold">
                Taxímetro en tiempo real, ruta GPS y conductores con selfie y SOAT verificados
              </div>
            </div>
          </div>
        </div>

        {/* Dual Auth Card */}
        <div className="lg:col-span-7">
          <div className="bg-white border-2 border-[#FEF08A] rounded-3xl p-5 sm:p-7 shadow-sm space-y-5">
            {/* Two clear top tabs */}
            <div className="grid grid-cols-2 gap-2 p-1.5 rounded-2xl bg-[#FFFBEB] border border-[#FEF08A]">
              <button
                type="button"
                onClick={() => {
                  setLocalError(null);
                  setAuthTab('login');
                }}
                className={`min-h-[46px] px-3 py-2.5 rounded-xl text-sm font-bold transition-all cursor-pointer flex items-center justify-center gap-2 ${
                  authTab === 'login'
                    ? 'bg-[#111827] text-[#FACC15] shadow-sm'
                    : 'text-slate-700 hover:text-[#111827]'
                }`}
              >
                <KeyRound className="w-4 h-4 shrink-0" />
                <span>Iniciar Sesión</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setLocalError(null);
                  setAuthTab('register');
                  setRegisterRole('passenger');
                  setPassengerStep(1);
                  if (!fotoPerfilFile) {
                    window.setTimeout(() => {
                      const el = document.getElementById('reg-foto-perfil-camera');
                      if (el instanceof HTMLInputElement) el.click();
                    }, 60);
                  }
                }}
                className={`min-h-[46px] px-3 py-2.5 rounded-xl text-sm font-bold transition-all cursor-pointer flex items-center justify-center gap-2 ${
                  authTab === 'register'
                    ? 'bg-[#111827] text-[#FACC15] shadow-sm'
                    : 'text-slate-700 hover:text-[#111827]'
                }`}
              >
                <UserPlus className="w-4 h-4 shrink-0" />
                <span>Crear Cuenta Nueva</span>
              </button>
            </div>

            {/* TAB 1: LOGIN CON CELULAR + CONTRASEÑA */}
            {authTab === 'login' && (
              <form onSubmit={handlePhoneLoginSubmit} className="space-y-4">
                <div>
                  <h2 className="font-display text-xl font-bold text-[#111827]">
                    Ingresa con tu celular
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Escribe tu número de celular en Colombia y tu contraseña Moxi.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Número de celular (+57)
                  </label>
                  <div className="flex items-center rounded-xl border border-slate-200 bg-white overflow-hidden focus-within:ring-2 focus-within:ring-[#111827]">
                    <span className="px-3.5 py-3 bg-[#FFFBEB] border-r border-slate-200 text-xs font-mono-tabular font-bold text-[#111827] shrink-0">
                      🇨🇴 +57
                    </span>
                    <input
                      type="tel"
                      inputMode="numeric"
                      required
                      maxLength={13}
                      value={loginPhone}
                      onChange={(e) => setLoginPhone(normalizeColombianInputDigits(e.target.value))}
                      placeholder="3134306763"
                      className="w-full min-h-[46px] px-3.5 py-2 font-mono-tabular text-base font-semibold text-[#111827] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Contraseña
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                    <input
                      type={showLoginPassword ? 'text' : 'password'}
                      required
                      maxLength={64}
                      value={loginPassword}
                      onChange={(e) => setLoginPassword(e.target.value)}
                      placeholder="Tu contraseña de 6 dígitos o más"
                      className="w-full min-h-[46px] pl-10 pr-12 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowLoginPassword((prev) => !prev)}
                      aria-label={showLoginPassword ? 'Ocultar contraseña' : 'Ver contraseña'}
                      className="absolute right-2 top-1.5 min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                    >
                      {showLoginPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {displayError && (
                  <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 flex items-start gap-2 text-xs text-red-700 font-semibold">
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <span>{displayError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loggingInPhone}
                  className="w-full min-h-[50px] px-6 py-3.5 rounded-xl bg-[#FACC15] text-[#111827] font-bold text-base hover:bg-[#EAB308] disabled:opacity-60 transition-colors flex items-center justify-center gap-2 shadow-sm cursor-pointer"
                >
                  <Smartphone className="w-5 h-5" />
                  <span>{loggingInPhone ? 'Verificando acceso...' : 'Entrar a Moxi'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setLocalError(null);
                    setAuthTab('register');
                    setRegisterRole('passenger');
                    setPassengerStep(1);
                    if (!fotoPerfilFile) {
                      window.setTimeout(() => {
                        const el = document.getElementById('reg-foto-perfil-camera');
                        if (el instanceof HTMLInputElement) el.click();
                      }, 60);
                    }
                  }}
                  className="w-full min-h-[46px] px-5 py-2.5 rounded-xl border-2 border-[#111827] bg-white hover:bg-[#FFFBEB] text-[#111827] font-bold text-sm transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>Registrar nuevo usuario</span>
                </button>
              </form>
            )}

            {/* TAB 2: CREAR CUENTA NUEVA -> PERFIL PASAJERO / CONDUCTOR */}
            {authTab === 'register' && registerRole === null && (
              <div className="space-y-4">
                {displayError && (
                  <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 flex items-start gap-2 text-xs text-red-700 font-semibold">
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <span>{displayError}</span>
                  </div>
                )}
                <div>
                  <h2 className="font-display text-xl font-bold text-[#111827]">
                    Elige tu perfil para registrarte
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Selecciona primero cómo usarás Moxi. No necesitas correo Gmail.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <button
                    type="button"
                    onClick={() => {
                      setLocalError(null);
                      setPassengerStep(1);
                      setRegisterRole('passenger');
                      if (!fotoPerfilFile) {
                        window.setTimeout(() => {
                          const el = document.getElementById('reg-foto-perfil-camera');
                          if (el instanceof HTMLInputElement) el.click();
                        }, 60);
                      }
                    }}
                    className="group p-5 rounded-2xl border-2 border-[#111827] bg-[#FFFBEB] hover:bg-[#FACC15] text-left transition-all cursor-pointer flex flex-col justify-between gap-4 min-h-[168px]"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-3xl" aria-hidden="true">
                        🛵
                      </span>
                      <span className="px-2.5 py-1 rounded-lg bg-[#111827] text-[#FACC15] text-[11px] font-bold">
                        2 pasos
                      </span>
                    </div>
                    <div>
                      <div className="font-display text-lg font-extrabold text-[#111827]">
                        Soy Pasajero 🛵
                      </div>
                      <p className="text-xs text-slate-700 mt-1 leading-relaxed">
                        Paso 1: sube tus 2 fotos obligatorias (perfil y cédula frente). Paso 2: completa tus datos personales.
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setLocalError(null);
                      setRegisterRole('driver');
                    }}
                    className="group p-5 rounded-2xl border-2 border-[#111827] bg-[#111827] hover:bg-black text-left transition-all cursor-pointer flex flex-col justify-between gap-4 min-h-[168px] text-white"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-3xl" aria-hidden="true">
                        🪖
                      </span>
                      <span className="px-2.5 py-1 rounded-lg bg-[#FACC15] text-[#111827] text-[11px] font-bold">
                        Aprobación Admin
                      </span>
                    </div>
                    <div>
                      <div className="font-display text-lg font-extrabold text-white">
                        Soy Conductor 🪖
                      </div>
                      <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                        Nombre, celular +57, selfie en vivo, placa de la moto y documentos SOAT, Licencia y Cédula.
                      </p>
                    </div>
                  </button>
                </div>
              </div>
            )}

            {/* FORMULARIO EN 2 PASOS: SOY PASAJERO (FOTOS PRIMERO) */}
            {authTab === 'register' && registerRole === 'passenger' && (
              <form
                onSubmit={
                  passengerStep === 1
                    ? (e) => {
                        e.preventDefault();
                        if (!fotoPerfilFile || !cedulaFrenteFile || !fotoPerfilPreview || !cedulaFrentePreview) {
                          return;
                        }
                        setLocalError(null);
                        setPassengerStep(2);
                      }
                    : handlePassengerRegisterSubmit
                }
                className="space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="font-display text-xl sm:text-2xl font-extrabold text-[#111827] tracking-tight">
                      {passengerStep === 1
                        ? 'PASO 1 DE 2: FOTOS OBLIGATORIAS'
                        : 'Paso 2 de 2: Completa tus datos personales'}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setLocalError(null);
                      setPassengerStep(1);
                      setRegisterRole('driver');
                    }}
                    className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-[11px] font-semibold text-slate-600 hover:bg-slate-50 hover:text-[#111827] inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <Bike className="w-3.5 h-3.5" />
                    ¿Eres conductor?
                  </button>
                </div>

                {/* Progress bar */}
                <div className="grid grid-cols-2 gap-2">
                  <div
                    className={`rounded-xl px-3 py-2 border text-xs font-bold flex items-center gap-2 ${
                      passengerStep === 1
                        ? 'bg-[#111827] text-[#FACC15] border-[#111827]'
                        : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    }`}
                  >
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>1. Fotos de identidad</span>
                  </div>
                  <div
                    className={`rounded-xl px-3 py-2 border text-xs font-bold flex items-center gap-2 ${
                      passengerStep === 2
                        ? 'bg-[#111827] text-[#FACC15] border-[#111827]'
                        : 'bg-slate-50 text-slate-500 border-slate-200'
                    }`}
                  >
                    <User className="w-4 h-4 shrink-0" />
                    <span>2. Datos personales</span>
                  </div>
                </div>

                {passengerStep === 1 ? (
                  <>
                    <p className="text-xs text-slate-600">
                      Toca cada tarjeta para abrir la cámara de tu celular. Ambas fotos se guardan en memoria y se subirán solo cuando finalices tu registro.
                    </p>

                    <div className="space-y-3.5">
                      <DirectCameraCaptureCard
                        id="reg-foto-perfil-camera"
                        title="📸 1. Tomar Foto de Perfil en Vivo"
                        subtitle="Abre la cámara frontal para tomar tu selfie."
                        captureMode="user"
                        file={fotoPerfilFile}
                        previewUrl={fotoPerfilPreview}
                        onCaptured={({ file, previewDataUrl }) => {
                          setLocalError(null);
                          setFotoPerfilFile(file);
                          setFotoPerfilPreview(previewDataUrl);
                          setRegPhotos((prev) => ({ ...prev, profile_live: previewDataUrl }));
                        }}
                        onError={(msg) => setLocalError(msg)}
                      />
                      <DirectCameraCaptureCard
                        id="reg-cedula-frente-camera"
                        title="🪪 2. Tomar Foto de Cédula (Frente)"
                        subtitle="Abre la cámara trasera para capturar la cara frontal."
                        captureMode="environment"
                        file={cedulaFrenteFile}
                        previewUrl={cedulaFrentePreview}
                        onCaptured={({ file, previewDataUrl }) => {
                          setLocalError(null);
                          setCedulaFrenteFile(file);
                          setCedulaFrentePreview(previewDataUrl);
                          setRegPhotos((prev) => ({ ...prev, cedula_front: previewDataUrl }));
                        }}
                        onError={(msg) => setLocalError(msg)}
                      />
                    </div>

                    {(!fotoPerfilFile || !cedulaFrenteFile) && (
                      <p className="text-[11px] font-medium text-slate-500 text-center">
                        Toma ambas fotos para habilitar el botón Continuar a mis datos →.
                      </p>
                    )}

                    {displayError && (
                      <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 flex items-start gap-2 text-xs text-red-700 font-semibold">
                        <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                        <span>{displayError}</span>
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={!fotoPerfilFile || !cedulaFrenteFile}
                      className={`w-full min-h-[52px] px-6 py-3.5 rounded-xl font-bold text-base transition-colors flex items-center justify-center gap-2 ${
                        !fotoPerfilFile || !cedulaFrenteFile
                          ? 'bg-slate-200 text-slate-500 border border-slate-300 cursor-not-allowed shadow-none'
                          : 'bg-[#FACC15] text-[#111827] hover:bg-[#EAB308] shadow-sm cursor-pointer'
                      }`}
                    >
                      <span>Continuar a mis datos →</span>
                    </button>
                  </>
                ) : (
                  <>
                    <div className="grid grid-cols-2 gap-2.5">
                      <div className="flex items-center gap-2 p-2 rounded-xl bg-emerald-50 border border-emerald-200 text-[11px] font-semibold text-emerald-900">
                        {fotoPerfilPreview && (
                          <img
                            src={fotoPerfilPreview}
                            alt="Selfie en memoria"
                            className="w-10 h-10 rounded-lg object-cover border border-emerald-300 shrink-0"
                          />
                        )}
                        <span className="leading-tight">Perfil en memoria</span>
                      </div>
                      <div className="flex items-center gap-2 p-2 rounded-xl bg-emerald-50 border border-emerald-200 text-[11px] font-semibold text-emerald-900">
                        {cedulaFrentePreview && (
                          <img
                            src={cedulaFrentePreview}
                            alt="Cédula en memoria"
                            className="w-10 h-10 rounded-lg object-cover border border-emerald-300 shrink-0"
                          />
                        )}
                        <span className="leading-tight">Cédula en memoria</span>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Nombre completo
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={BLUEPRINT_LIMITS.NAME_MAX}
                        value={regFullName}
                        onChange={(e) => setRegFullName(e.target.value)}
                        placeholder="Ej. Laura Gómez"
                        className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                          Cédula de Ciudadanía
                        </label>
                        <input
                          type="text"
                          required
                          maxLength={BLUEPRINT_LIMITS.DOC_MAX}
                          value={regDocumentNumber}
                          onChange={(e) => setRegDocumentNumber(e.target.value)}
                          placeholder="Ej. 1020456789"
                          className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 font-mono-tabular text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                          Ciudad
                        </label>
                        <input
                          type="text"
                          required
                          maxLength={BLUEPRINT_LIMITS.CITY_MAX}
                          value={regCity}
                          onChange={(e) => setRegCity(e.target.value)}
                          placeholder="Bogotá"
                          className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                          Nombre contacto de emergencia
                        </label>
                        <input
                          type="text"
                          required
                          maxLength={BLUEPRINT_LIMITS.NAME_MAX}
                          value={regEmergencyName}
                          onChange={(e) => setRegEmergencyName(e.target.value)}
                          placeholder="Ej. María Gómez"
                          className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                          Teléfono contacto de emergencia
                        </label>
                        <input
                          type="tel"
                          required
                          maxLength={BLUEPRINT_LIMITS.PHONE_MAX}
                          value={regEmergencyPhone}
                          onChange={(e) => setRegEmergencyPhone(e.target.value)}
                          placeholder="Ej. 3009876543"
                          className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 font-mono-tabular text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                          Celular en Colombia (+57)
                        </label>
                        <div className="flex items-center rounded-xl border border-slate-200 bg-white overflow-hidden focus-within:ring-2 focus-within:ring-[#111827]">
                          <span className="px-3 py-2.5 bg-[#FFFBEB] border-r border-slate-200 text-xs font-mono-tabular font-bold text-[#111827] shrink-0">
                            +57
                          </span>
                          <input
                            type="tel"
                            inputMode="numeric"
                            required
                            maxLength={13}
                            value={regPhone}
                            onChange={(e) => setRegPhone(normalizeColombianInputDigits(e.target.value))}
                            placeholder="3134306763"
                            className="w-full min-h-[44px] px-3 py-2 font-mono-tabular text-sm font-semibold focus:outline-none"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                          Contraseña de 6 dígitos
                        </label>
                        <div className="relative">
                          <input
                            type={showRegPassword ? 'text' : 'password'}
                            inputMode="numeric"
                            required
                            maxLength={6}
                            value={regPassword}
                            onChange={(e) => setRegPassword(e.target.value.replace(/\D/g, '').slice(0, 6))}
                            placeholder="6 dígitos (ej. 123456)"
                            className="w-full min-h-[44px] pl-3.5 pr-11 py-2 rounded-xl border border-slate-200 font-mono-tabular text-sm font-bold tracking-widest focus:outline-none focus:ring-2 focus:ring-[#111827]"
                          />
                          <button
                            type="button"
                            onClick={() => setShowRegPassword((prev) => !prev)}
                            aria-label={showRegPassword ? 'Ocultar contraseña' : 'Ver contraseña'}
                            className="absolute right-1.5 top-1 min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                          >
                            {showRegPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>
                    </div>

                    <div
                      className={`rounded-2xl border p-3.5 transition-colors ${
                        regAceptoTerminos
                          ? 'bg-emerald-50/70 border-emerald-200'
                          : 'bg-[#FFFBEB] border-[#FEF08A]'
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        <label
                          htmlFor="phone-reg-consent-passenger"
                          className="min-w-[44px] min-h-[44px] -m-2 flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          <input
                            id="phone-reg-consent-passenger"
                            type="checkbox"
                            checked={regAceptoTerminos}
                            onChange={(e) => handleToggleConsent(e.target.checked)}
                            className="w-5 h-5 rounded border-slate-300 text-[#111827] accent-[#111827] cursor-pointer"
                          />
                        </label>
                        <div className="text-xs leading-relaxed text-slate-700 pt-0.5">
                          Acepto los{' '}
                          <button
                            type="button"
                            onClick={() => setLegalModalSection('terms')}
                            className="font-bold text-[#111827] underline underline-offset-2 cursor-pointer"
                          >
                            Términos y Condiciones
                          </button>{' '}
                          y la{' '}
                          <button
                            type="button"
                            onClick={() => setLegalModalSection('privacy')}
                            className="font-bold text-[#111827] underline underline-offset-2 cursor-pointer"
                          >
                            Política de Privacidad
                          </button>{' '}
                          de Moxi.
                        </div>
                      </div>
                    </div>

                    {displayError && (
                      <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 flex items-start gap-2 text-xs text-red-700 font-semibold">
                        <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                        <span>{displayError}</span>
                      </div>
                    )}

                    <div className="flex gap-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          setLocalError(null);
                          setPassengerStep(1);
                        }}
                        className="min-h-[50px] px-4 py-3 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                      >
                        <ArrowLeft className="w-4 h-4" />
                        Fotos
                      </button>
                      <button
                        type="submit"
                        disabled={submittingPhoneReg || !regAceptoTerminos}
                        className="flex-1 min-h-[50px] px-6 py-3.5 rounded-xl bg-[#FACC15] text-[#111827] font-bold text-base hover:bg-[#EAB308] disabled:opacity-50 transition-colors flex items-center justify-center gap-2 shadow-sm cursor-pointer"
                      >
                        <CheckCircle2 className="w-5 h-5" />
                        <span>
                          {submittingPhoneReg ? 'Finalizando registro...' : 'Finalizar registro'}
                        </span>
                      </button>
                    </div>
                  </>
                )}
              </form>
            )}

            {/* FORMULARIO COMPLETO: SOY CONDUCTOR */}
            {authTab === 'register' && registerRole === 'driver' && (
              <form onSubmit={handleDriverRegisterSubmit} className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-[#111827] uppercase tracking-wide">
                      Registro de Conductor 🪖
                    </div>
                    <h2 className="font-display text-xl font-bold text-[#111827]">
                      Datos, selfie, moto y documentos
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setLocalError(null);
                      setRegisterRole(null);
                    }}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Cambiar perfil
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Nombre completo
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={BLUEPRINT_LIMITS.NAME_MAX}
                      value={regFullName}
                      onChange={(e) => setRegFullName(e.target.value)}
                      placeholder="Ej. Carlos Mendoza"
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Celular (+57)
                    </label>
                    <div className="flex items-center rounded-xl border border-slate-200 bg-white overflow-hidden focus-within:ring-2 focus-within:ring-[#111827]">
                      <span className="px-2.5 py-2 bg-[#FFFBEB] border-r border-slate-200 text-xs font-mono-tabular font-bold text-[#111827] shrink-0">
                        +57
                      </span>
                      <input
                        type="tel"
                        inputMode="numeric"
                        required
                        maxLength={13}
                        value={regPhone}
                        onChange={(e) => setRegPhone(normalizeColombianInputDigits(e.target.value))}
                        placeholder="3134306763"
                        className="w-full min-h-[42px] px-3 py-2 font-mono-tabular text-sm font-semibold focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Contraseña (mín. 6 caracteres)
                    </label>
                    <div className="relative">
                      <input
                        type={showRegPassword ? 'text' : 'password'}
                        required
                        maxLength={64}
                        value={regPassword}
                        onChange={(e) => setRegPassword(e.target.value)}
                        placeholder="Crea tu contraseña"
                        className="w-full min-h-[42px] pl-3 pr-10 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowRegPassword((prev) => !prev)}
                        aria-label={showRegPassword ? 'Ocultar contraseña' : 'Ver contraseña'}
                        className="absolute right-1.5 top-1 min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                      >
                        {showRegPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Cédula de Ciudadanía
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={BLUEPRINT_LIMITS.DOC_MAX}
                      value={regDocumentNumber}
                      onChange={(e) => setRegDocumentNumber(e.target.value)}
                      placeholder="Ej. 1020456789"
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 font-mono-tabular text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Ciudad</label>
                    <input
                      type="text"
                      required
                      maxLength={BLUEPRINT_LIMITS.CITY_MAX}
                      value={regCity}
                      onChange={(e) => setRegCity(e.target.value)}
                      placeholder="Bogotá"
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Nombre contacto emergencia
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={BLUEPRINT_LIMITS.NAME_MAX}
                      value={regEmergencyName}
                      onChange={(e) => setRegEmergencyName(e.target.value)}
                      placeholder="Ej. María Mendoza"
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Teléfono contacto emergencia
                    </label>
                    <input
                      type="tel"
                      required
                      maxLength={BLUEPRINT_LIMITS.PHONE_MAX}
                      value={regEmergencyPhone}
                      onChange={(e) => setRegEmergencyPhone(e.target.value)}
                      placeholder="Ej. 3009876543"
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 font-mono-tabular text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                    />
                  </div>
                </div>

                {/* Live Selfie */}
                <LiveCameraCapture
                  label="1. Foto selfie en vivo (obligatoria)"
                  helperText="Tómate una selfie en vivo con la cámara para validar tu identidad."
                  defaultFacing="user"
                  value={regPhotos.profile_live}
                  onCapture={(url) => setRegPhotos((prev) => ({ ...prev, profile_live: url }))}
                />

                {/* Tipo de vehículo, Placa y Datos del Vehículo */}
                <div className="rounded-2xl border border-[#FEF08A] bg-[#FFFBEB] p-4 space-y-3">
                  <div>
                    <label className="block text-xs font-bold text-[#111827] mb-2">
                      2. Tipo de vehículo y placa colombiana
                    </label>
                    <div className="grid grid-cols-3 gap-2">
                      {(['moto', 'taxi', 'carro'] as const).map((typeKey) => {
                        const preset = VEHICLE_PRESETS[typeKey];
                        const isSelected = regVehicleType === typeKey;
                        return (
                          <button
                            key={typeKey}
                            type="button"
                            onClick={() => {
                              setRegVehicleType(typeKey);
                              setRegMotoBrand(preset.brand);
                              setRegMotoModel(preset.model);
                              setRegMotoColor(preset.color);
                            }}
                            className={`min-h-[42px] px-2.5 py-2 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                              isSelected
                                ? 'bg-[#111827] text-[#FACC15] border-[#111827] shadow-sm'
                                : 'bg-white text-slate-700 border-slate-200 hover:border-[#111827]'
                            }`}
                          >
                            {typeKey === 'moto' ? (
                              <Bike className="w-4 h-4 shrink-0" />
                            ) : typeKey === 'taxi' ? (
                              <CarTaxiFront className="w-4 h-4 shrink-0" />
                            ) : (
                              <Car className="w-4 h-4 shrink-0" />
                            )}
                            <span>{preset.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 flex-wrap pt-1">
                    <label className="block text-xs font-bold text-[#111827]">
                      Placa del {VEHICLE_PRESETS[regVehicleType].label.toLowerCase()} (6 caracteres)
                    </label>
                    <button
                      type="button"
                      onClick={() => setManualPlateMode((prev) => !prev)}
                      className="text-[11px] font-bold text-[#111827] underline underline-offset-2 cursor-pointer"
                    >
                      {manualPlateMode ? 'Bloquear manual' : '¿Escribir placa manualmente?'}
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setLocalError(null);
                      setPlateScannerTarget('primary');
                    }}
                    className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#FACC15] text-[#111827] text-xs font-bold hover:bg-[#EAB308] inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Camera className="w-4 h-4" />
                    {regPlate ? 'Volver a escanear placa con foto' : 'Escanear placa con cámara'}
                  </button>

                  <input
                    type="text"
                    required
                    readOnly={!manualPlateMode}
                    maxLength={6}
                    value={regPlate}
                    onChange={(e) => setRegPlate(normalizePlate(e.target.value))}
                    placeholder={
                      manualPlateMode
                        ? VEHICLE_PRESETS[regVehicleType].plateHint
                        : 'Se rellena al escanear o habilita escritura manual'
                    }
                    className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white font-mono-tabular uppercase font-bold tracking-[0.16em] text-sm text-[#111827]"
                  />

                  <LiveCameraCapture
                    label="Foto de placa en vivo *"
                    helperText="Obligatoria. Se guarda en la carpeta exclusiva de este vehículo."
                    value={regPhotos.plate_photo}
                    onCapture={(url) => setRegPhotos((prev) => ({ ...prev, plate_photo: url }))}
                  />

                  <div className="grid grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">Marca *</label>
                      <input
                        type="text"
                        required
                        value={regMotoBrand}
                        onChange={(e) => setRegMotoBrand(e.target.value)}
                        className="w-full min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">Modelo *</label>
                      <input
                        type="text"
                        required
                        value={regMotoModel}
                        onChange={(e) => setRegMotoModel(e.target.value)}
                        className="w-full min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">Color *</label>
                      <input
                        type="text"
                        required
                        value={regMotoColor}
                        onChange={(e) => setRegMotoColor(e.target.value)}
                        placeholder="Ej. Negro Mate"
                        className="w-full min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs"
                      />
                    </div>
                  </div>
                </div>

                {/* Segundo vehículo opcional (Moto + Carro/Taxi) */}
                <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div>
                      <div className="text-xs font-bold text-[#111827]">
                        ¿También trabajas con otro vehículo? (Opcional)
                      </div>
                      <p className="text-[11px] text-slate-500">
                        Puedes registrar una segunda modalidad (Moto, Taxi o Carro) en tu misma cuenta.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setLocalError(null);
                        if (!addSecondVehicle) {
                          const alt: VehicleType = regVehicleType === 'moto' ? 'carro' : 'moto';
                          setSecVehicleType(alt);
                          setSecMotoBrand(VEHICLE_PRESETS[alt].brand);
                          setSecMotoModel(VEHICLE_PRESETS[alt].model);
                          setSecMotoColor(VEHICLE_PRESETS[alt].color);
                          setAddSecondVehicle(true);
                        } else {
                          setAddSecondVehicle(false);
                        }
                      }}
                      className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                        addSecondVehicle
                          ? 'bg-red-50 text-red-700 border border-red-200 hover:bg-red-100'
                          : 'bg-[#111827] text-[#FACC15] hover:bg-black'
                      }`}
                    >
                      {addSecondVehicle ? (
                        <>
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Quitar 2º vehículo</span>
                        </>
                      ) : (
                        <>
                          <PlusCircle className="w-3.5 h-3.5" />
                          <span>Agregar 2º vehículo</span>
                        </>
                      )}
                    </button>
                  </div>

                  {addSecondVehicle && (
                    <div className="space-y-3 pt-2 border-t border-slate-200">
                      <div className="grid grid-cols-3 gap-2">
                        {(['moto', 'taxi', 'carro'] as const).map((typeKey) => {
                          const preset = VEHICLE_PRESETS[typeKey];
                          const isSelected = secVehicleType === typeKey;
                          return (
                            <button
                              key={typeKey}
                              type="button"
                              onClick={() => {
                                setSecVehicleType(typeKey);
                                setSecMotoBrand(preset.brand);
                                setSecMotoModel(preset.model);
                                setSecMotoColor(preset.color);
                              }}
                              className={`min-h-[40px] px-2.5 py-1.5 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                                isSelected
                                  ? 'bg-[#111827] text-[#FACC15] border-[#111827] shadow-sm'
                                  : 'bg-white text-slate-700 border-slate-200 hover:border-[#111827]'
                              }`}
                            >
                              {typeKey === 'moto' ? (
                                <Bike className="w-4 h-4 shrink-0" />
                              ) : typeKey === 'taxi' ? (
                                <CarTaxiFront className="w-4 h-4 shrink-0" />
                              ) : (
                                <Car className="w-4 h-4 shrink-0" />
                              )}
                              <span>{preset.label}</span>
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <label className="block text-xs font-bold text-[#111827]">
                          Placa del 2º {VEHICLE_PRESETS[secVehicleType].label.toLowerCase()} (6 caracteres)
                        </label>
                        <button
                          type="button"
                          onClick={() => setSecManualPlateMode((prev) => !prev)}
                          className="text-[11px] font-bold text-[#111827] underline underline-offset-2 cursor-pointer"
                        >
                          {secManualPlateMode ? 'Bloquear manual' : '¿Escribir placa manualmente?'}
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setLocalError(null);
                          setPlateScannerTarget('secondary');
                        }}
                        className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-[#FACC15] text-[#111827] text-xs font-bold hover:bg-[#EAB308] inline-flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <Camera className="w-4 h-4" />
                        {secPlate ? 'Volver a escanear 2ª placa' : 'Escanear placa del 2º vehículo'}
                      </button>

                      <input
                        type="text"
                        readOnly={!secManualPlateMode}
                        maxLength={6}
                        value={secPlate}
                        onChange={(e) => setSecPlate(normalizePlate(e.target.value))}
                        placeholder={
                          secManualPlateMode
                            ? VEHICLE_PRESETS[secVehicleType].plateHint
                            : 'Se rellena al escanear o habilita escritura manual'
                        }
                        className="w-full min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white font-mono-tabular uppercase font-bold tracking-[0.16em] text-sm text-[#111827]"
                      />

                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-700 mb-1">Marca *</label>
                          <input
                            type="text"
                            required
                            value={secMotoBrand}
                            onChange={(e) => setSecMotoBrand(e.target.value)}
                            className="w-full min-h-[36px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-700 mb-1">Modelo *</label>
                          <input
                            type="text"
                            required
                            value={secMotoModel}
                            onChange={(e) => setSecMotoModel(e.target.value)}
                            className="w-full min-h-[36px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-700 mb-1">Color *</label>
                          <input
                            type="text"
                            required
                            value={secMotoColor}
                            onChange={(e) => setSecMotoColor(e.target.value)}
                            placeholder="Ej. Blanco"
                            className="w-full min-h-[36px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                        <div className="rounded-xl border border-[#FEF08A] bg-[#FFFBEB] p-2.5 space-y-1.5">
                          <label className="block text-[11px] font-bold text-[#111827]">
                            Vencimiento SOAT (2º vehículo) *
                          </label>
                          <input
                            type="date"
                            required
                            value={secSoatExpiry}
                            onChange={(e) => setSecSoatExpiry(e.target.value)}
                            className="w-full min-h-[38px] px-2.5 py-1 rounded-lg border border-amber-300 bg-white text-xs font-mono-tabular text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#111827]"
                          />
                          {secSoatExpiry && (() => {
                            const st = evaluateDocumentExpiration(secSoatExpiry, 'SOAT');
                            return (
                              <div className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-bold ${st.badgeClass}`}>
                                {st.label}
                              </div>
                            );
                          })()}
                        </div>
                        <div className="rounded-xl border border-[#FEF08A] bg-[#FFFBEB] p-2.5 space-y-1.5">
                          <label className="block text-[11px] font-bold text-[#111827]">
                            Vencimiento Tecnomecánica (2º vehículo) *
                          </label>
                          <input
                            type="date"
                            required
                            value={secTecnoExpiry}
                            onChange={(e) => setSecTecnoExpiry(e.target.value)}
                            className="w-full min-h-[38px] px-2.5 py-1 rounded-lg border border-amber-300 bg-white text-xs font-mono-tabular text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#111827]"
                          />
                          {secTecnoExpiry && (() => {
                            const st = evaluateDocumentExpiration(secTecnoExpiry, 'Tecnomecánica');
                            return (
                              <div className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-bold ${st.badgeClass}`}>
                                {st.label}
                              </div>
                            );
                          })()}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                        <LiveCameraCapture
                          label="Foto de placa en vivo (2º vehículo) *"
                          helperText="Obligatoria. Guardada en la subcarpeta del 2º vehículo."
                          value={secPhotos.plate_photo}
                          onCapture={(url) =>
                            setSecPhotos((prev) => ({ ...prev, plate_photo: url }))
                          }
                        />
                        <LiveCameraCapture
                          label="Foto del 2º vehículo / moto *"
                          helperText="Obligatoria. Fotografía completa donde se vea el vehículo."
                          value={secPhotos.vehicle_photo}
                          onCapture={(url) =>
                            setSecPhotos((prev) => ({ ...prev, vehicle_photo: url }))
                          }
                        />
                        <LiveCameraCapture
                          label="Tarjeta de Propiedad (2º vehículo) *"
                          helperText="Obligatoria. Licencia de tránsito del 2º vehículo."
                          value={secPhotos.property_card}
                          onCapture={(url) => setSecPhotos((prev) => ({ ...prev, property_card: url }))}
                        />
                        <LiveCameraCapture
                          label="Foto SOAT del 2º vehículo"
                          helperText="Póliza SOAT del 2º vehículo."
                          value={secPhotos.soat}
                          onCapture={(url) => setSecPhotos((prev) => ({ ...prev, soat: url }))}
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Documentos SOAT / Licencia / Cédula / Tarjeta */}
                <div className="space-y-3">
                  <div>
                    <div className="text-xs font-bold text-[#111827]">
                      3. Documentos obligatorios del vehículo y conductor
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Cada foto del vehículo se guarda por separado en kyc-documentos/{'{userId}'}/{regVehicleType}/...
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-2">
                      <LiveCameraCapture
                        label="SOAT vigente"
                        helperText="Captura nítida de tu póliza SOAT."
                        value={regPhotos.soat}
                        onCapture={(url) => setRegPhotos((prev) => ({ ...prev, soat: url }))}
                      />
                      <div className="rounded-xl border border-[#FEF08A] bg-[#FFFBEB] p-2.5 space-y-1.5">
                        <label className="block text-[11px] font-bold text-[#111827]">
                          Fecha de vencimiento del SOAT *
                        </label>
                        <input
                          type="date"
                          required
                          value={regSoatExpiry}
                          onChange={(e) => setRegSoatExpiry(e.target.value)}
                          className="w-full min-h-[40px] px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-xs font-mono-tabular text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#111827]"
                        />
                        {regSoatExpiry && (() => {
                          const status = evaluateDocumentExpiration(regSoatExpiry, 'SOAT');
                          return (
                            <div className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-bold ${status.badgeClass}`}>
                              {status.label}
                            </div>
                          );
                        })()}
                      </div>
                      <div className="rounded-xl border border-[#FEF08A] bg-[#FFFBEB] p-2.5 space-y-1.5">
                        <label className="block text-[11px] font-bold text-[#111827]">
                          Fecha de vencimiento Revisión Tecnomecánica *
                        </label>
                        <input
                          type="date"
                          required
                          value={regTecnoExpiry}
                          onChange={(e) => setRegTecnoExpiry(e.target.value)}
                          className="w-full min-h-[40px] px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-xs font-mono-tabular text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#111827]"
                        />
                        {regTecnoExpiry && (() => {
                          const status = evaluateDocumentExpiration(regTecnoExpiry, 'Tecnomecánica');
                          return (
                            <div className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-bold ${status.badgeClass}`}>
                              {status.label}
                            </div>
                          );
                        })()}
                      </div>
                    </div>
                    <div className="space-y-2">
                      <LiveCameraCapture
                        label="Foto de la Licencia de Conducción (Pase) *"
                        helperText="Obligatoria. Categoría A1/A2/B1/C1 vigente y legible."
                        value={regPhotos.driver_license}
                        onCapture={(url) => setRegPhotos((prev) => ({ ...prev, driver_license: url }))}
                      />
                      <div className="rounded-xl border border-[#FEF08A] bg-[#FFFBEB] p-2.5 space-y-1.5">
                        <label className="block text-[11px] font-bold text-[#111827]">
                          Fecha de vencimiento de la licencia (Pase) *
                        </label>
                        <input
                          type="date"
                          required
                          value={regLicenseExpiry}
                          onChange={(e) => setRegLicenseExpiry(e.target.value)}
                          className="w-full min-h-[40px] px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-xs font-mono-tabular text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#111827]"
                        />
                        {regLicenseExpiry && (() => {
                          const status = evaluateLicenseExpiration(regLicenseExpiry);
                          return (
                            <div className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-bold ${status.badgeClass}`}>
                              {status.label}
                            </div>
                          );
                        })()}
                      </div>
                    </div>
                    <LiveCameraCapture
                      label="Foto del vehículo / moto *"
                      helperText="Obligatoria. Foto completa donde se vea el vehículo."
                      value={regPhotos.vehicle_photo}
                      onCapture={(url) => setRegPhotos((prev) => ({ ...prev, vehicle_photo: url }))}
                    />
                    <LiveCameraCapture
                      label="Tarjeta de Propiedad *"
                      helperText="Obligatoria. Licencia de tránsito del vehículo."
                      value={regPhotos.property_card}
                      onCapture={(url) => setRegPhotos((prev) => ({ ...prev, property_card: url }))}
                    />
                    <LiveCameraCapture
                      label="Cédula (Frente)"
                      helperText="Cara frontal de tu cédula."
                      value={regPhotos.cedula_front}
                      onCapture={(url) => setRegPhotos((prev) => ({ ...prev, cedula_front: url }))}
                    />
                    <LiveCameraCapture
                      label="Cédula (Reverso)"
                      helperText="Respaldo de tu cédula."
                      value={regPhotos.cedula_back}
                      onCapture={(url) => setRegPhotos((prev) => ({ ...prev, cedula_back: url }))}
                    />
                    <LiveCameraCapture
                      label="Selfie con cédula"
                      helperText="Tu rostro junto a tu cédula."
                      defaultFacing="user"
                      value={regPhotos.selfie_with_id}
                      onCapture={(url) => setRegPhotos((prev) => ({ ...prev, selfie_with_id: url }))}
                    />
                  </div>
                </div>

                <div
                  className={`rounded-2xl border p-3.5 transition-colors ${
                    regAceptoTerminos
                      ? 'bg-emerald-50/70 border-emerald-200'
                      : 'bg-[#FFFBEB] border-[#FEF08A]'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <label
                      htmlFor="phone-reg-consent-driver"
                      className="min-w-[44px] min-h-[44px] -m-2 flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <input
                        id="phone-reg-consent-driver"
                        type="checkbox"
                        checked={regAceptoTerminos}
                        onChange={(e) => handleToggleConsent(e.target.checked)}
                        className="w-5 h-5 rounded border-slate-300 text-[#111827] accent-[#111827] cursor-pointer"
                      />
                    </label>
                    <div className="text-xs leading-relaxed text-slate-700 pt-0.5">
                      Acepto los{' '}
                      <button
                        type="button"
                        onClick={() => setLegalModalSection('terms')}
                        className="font-bold text-[#111827] underline underline-offset-2 cursor-pointer"
                      >
                        Términos y Condiciones
                      </button>{' '}
                      y la{' '}
                      <button
                        type="button"
                        onClick={() => setLegalModalSection('privacy')}
                        className="font-bold text-[#111827] underline underline-offset-2 cursor-pointer"
                      >
                        Política de Privacidad
                      </button>{' '}
                      de Moxi.
                    </div>
                  </div>
                </div>

                {displayError && (
                  <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 flex items-start gap-2 text-xs text-red-700 font-semibold">
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <span>{displayError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submittingPhoneReg || !regAceptoTerminos}
                  className="w-full min-h-[50px] px-6 py-3.5 rounded-xl bg-[#111827] text-[#FACC15] font-bold text-base hover:bg-black disabled:opacity-50 transition-colors flex items-center justify-center gap-2 shadow-sm cursor-pointer"
                >
                  <ShieldCheck className="w-5 h-5" />
                  <span>
                    {submittingPhoneReg
                      ? 'Enviando solicitud...'
                      : 'Enviar solicitud de Conductor'}
                  </span>
                </button>
              </form>
            )}

            {/* Opción secundaria discreta para Google (oculta durante Paso 1 de fotos) */}
            {!(authTab === 'register' && registerRole === 'passenger' && passengerStep === 1) && (
              <div className="pt-4 border-t border-slate-100 flex flex-col items-center gap-2">
                <span className="text-[11px] text-slate-400">
                  ¿Ya tienes cuenta vinculada a correo Gmail?
                </span>
                <button
                  type="button"
                  onClick={onSignIn}
                  disabled={loading}
                  className="min-h-[38px] px-4 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-xs font-medium disabled:opacity-50 transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <svg className="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                    />
                  </svg>
                  <span>{loading ? 'Conectando...' : 'Continuar con Google'}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {plateScannerTarget !== null && (
        <LivePlateCameraModal
          mode="read-fill"
          onClose={() => setPlateScannerTarget(null)}
          onPlateRead={(detectedPlate, imageDataUrl) => {
            if (plateScannerTarget === 'secondary') {
              setSecPlate(normalizePlate(detectedPlate));
              setSecPhotos((prev) => ({ ...prev, plate_photo: imageDataUrl }));
            } else {
              setRegPlate(normalizePlate(detectedPlate));
              setRegPhotos((prev) => ({ ...prev, plate_photo: imageDataUrl }));
            }
            setPlateScannerTarget(null);
          }}
        />
      )}

      <LegalTermsModal
        open={legalModalSection !== null}
        focusSection={legalModalSection || 'terms'}
        alreadyAccepted={regAceptoTerminos}
        onClose={() => setLegalModalSection(null)}
        onAcceptAndClose={() => {
          if (!regAceptoTerminos) {
            handleToggleConsent(true);
          }
          setLegalModalSection(null);
        }}
      />
    </section>
  );
}

export interface OnboardingSubmitPayload {
  fullName: string;
  phone: string;
  documentNumber: string;
  city: string;
  role: UserRole;
  emergencyContactName: string;
  emergencyContactPhone: string;
  phoneVerified: boolean;
  plate: string;
  motoBrand: string;
  motoModel: string;
  motoColor: string;
  baseFare: number;
  ratePerMinute: number;
  photos: Partial<Record<KycDocType, string>>;
}

interface RegistrationFormProps {
  firebaseUser: FirebaseUser;
  onSubmit: (data: OnboardingSubmitPayload) => Promise<void>;
  submitting: boolean;
  isAdmin?: boolean;
  onOpenAdminShortcut?: () => void;
  onSignOut?: () => Promise<void>;
}

export function RegistrationForm({
  firebaseUser,
  onSubmit,
  submitting,
  isAdmin = false,
  onOpenAdminShortcut,
  onSignOut,
}: RegistrationFormProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);

  // Step 1: Phone OTP verification
  const [phone, setPhone] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpSentPhone, setOtpSentPhone] = useState<string | null>(null);
  const [previewOtpCode, setPreviewOtpCode] = useState<string | null>(null);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [verifyingOtp, setVerifyingOtp] = useState(false);
  const [phoneVerified, setPhoneVerified] = useState(false);

  // Step 2: Passenger / Identity + Emergency Contact + Live Profile Photo
  const [role, setRole] = useState<UserRole>('passenger');
  const [passengerSubStep, setPassengerSubStep] = useState<1 | 2>(1);
  const [fotoPerfilFile, setFotoPerfilFile] = useState<File | null>(null);
  const [cedulaFrenteFile, setCedulaFrenteFile] = useState<File | null>(null);
  const [fullName, setFullName] = useState(firebaseUser.displayName || '');
  const [documentNumber, setDocumentNumber] = useState('');
  const [city, setCity] = useState('Bogotá');
  const [emergencyContactName, setEmergencyContactName] = useState('');
  const [emergencyContactPhone, setEmergencyContactPhone] = useState('');

  // Step 3: Driver Vehicle (Moto, Taxi, Carro) + High-security live documents
  const [plate, setPlate] = useState('');
  const [vehicleType, setVehicleType] = useState<VehicleCategory>('moto');
  const [motoBrand, setMotoBrand] = useState(VEHICLE_PRESETS.moto.brand);
  const [motoModel, setMotoModel] = useState(VEHICLE_PRESETS.moto.model);
  const [motoColor, setMotoColor] = useState(VEHICLE_PRESETS.moto.color);

  const [photos, setPhotos] = useState<Partial<Record<KycDocType, string>>>({});
  const [licenseExpiry, setLicenseExpiry] = useState('');
  const [soatExpiry, setSoatExpiry] = useState('');
  const [tecnoExpiry, setTecnoExpiry] = useState('');
  const [savingAll, setSavingAll] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [plateScannerTarget, setPlateScannerTarget] = useState<'primary' | 'secondary' | null>(null);
  const [manualPlateMode, setManualPlateMode] = useState(false);
  const [addSecondVehicle, setAddSecondVehicle] = useState(false);
  const [secVehicleType, setSecVehicleType] = useState<VehicleType>('carro');
  const [secPlate, setSecPlate] = useState('');
  const [secMotoBrand, setSecMotoBrand] = useState(VEHICLE_PRESETS.carro.brand);
  const [secMotoModel, setSecMotoModel] = useState(VEHICLE_PRESETS.carro.model);
  const [secMotoColor, setSecMotoColor] = useState(VEHICLE_PRESETS.carro.color);
  const [secPhotos, setSecPhotos] = useState<Partial<Record<KycDocType, string>>>({});
  const [secSoatExpiry, setSecSoatExpiry] = useState('');
  const [secTecnoExpiry, setSecTecnoExpiry] = useState('');
  const [secManualPlateMode, setSecManualPlateMode] = useState(false);
  const [aceptoTerminos, setAceptoTerminos] = useState(false);
  const [fechaAceptacionTerminos, setFechaAceptacionTerminos] = useState<string | null>(null);
  const [legalModalSection, setLegalModalSection] = useState<'terms' | 'privacy' | null>(null);

  const isDriverRole = role === 'driver' || role === 'both';

  const handleToggleLegalConsent = (checked: boolean) => {
    setErrorMsg(null);
    setAceptoTerminos(checked);
    setFechaAceptacionTerminos(checked ? new Date().toISOString() : null);
  };

  const setCapturedPhoto = (docType: KycDocType, dataUrl: string) => {
    setPhotos((prev) => ({ ...prev, [docType]: dataUrl }));
  };

  const handleSendOtp = async () => {
    setErrorMsg(null);
    const digits = phone.replace(/\D/g, '');
    if (!/^\d{10,12}$/.test(digits)) {
      setErrorMsg('Ingresa un número celular válido de 10 dígitos (ej. 3104567890).');
      return;
    }

    setSendingOtp(true);
    try {
      const res = await sendRegistrationOtp(digits);
      setOtpSentPhone(res.phone);
      setPhoneVerified(false);
      setOtpCode('');
      setPreviewOtpCode(res.deliveryMode === 'preview' ? res.previewCode || null : null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo enviar el código OTP.');
    } finally {
      setSendingOtp(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const digits = phone.replace(/\D/g, '');
    if (!/^\d{6}$/.test(otpCode.trim())) {
      setErrorMsg('Ingresa el código de verificación de 6 dígitos.');
      return;
    }

    setVerifyingOtp(true);
    try {
      await verifyRegistrationOtp(digits, otpCode.trim());
      setPhoneVerified(true);
      setStep(2);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Código OTP incorrecto.');
    } finally {
      setVerifyingOtp(false);
    }
  };

  const validateStep2 = (): boolean => {
    if (fullName.trim().length < BLUEPRINT_LIMITS.NAME_MIN) {
      setErrorMsg('Ingresa tu nombre completo.');
      return false;
    }
    if (
      !BLUEPRINT_LIMITS.DOC_REGEX.test(documentNumber.trim()) ||
      documentNumber.trim().length < BLUEPRINT_LIMITS.DOC_MIN
    ) {
      setErrorMsg('Ingresa tu número de Cédula de Ciudadanía válido (sin espacios).');
      return false;
    }
    if (city.trim().length < BLUEPRINT_LIMITS.CITY_MIN) {
      setErrorMsg('Indica tu ciudad.');
      return false;
    }
    if (emergencyContactName.trim().length < BLUEPRINT_LIMITS.NAME_MIN) {
      setErrorMsg('Ingresa el nombre completo de tu contacto de emergencia.');
      return false;
    }
    if (
      !BLUEPRINT_LIMITS.PHONE_REGEX.test(emergencyContactPhone.trim()) ||
      emergencyContactPhone.trim().length < BLUEPRINT_LIMITS.PHONE_MIN
    ) {
      setErrorMsg('Ingresa un teléfono válido para tu contacto de emergencia.');
      return false;
    }
    if (!photos.profile_live) {
      setErrorMsg('Debes tomar tu foto de perfil directamente con la cámara en vivo.');
      return false;
    }
    if (!isDriverRole) {
      if (!photos.cedula_front) {
        setErrorMsg('Debes tomar con cámara en vivo la foto frontal de tu Cédula de Ciudadanía.');
        return false;
      }
    }
    return true;
  };

  const handleStep2Continue = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!phoneVerified) {
      setStep(1);
      setErrorMsg('Primero verifica tu celular con el código de 6 dígitos.');
      return;
    }
    if (!validateStep2()) return;

    if (isDriverRole) {
      setStep(3);
      return;
    }

    if (!aceptoTerminos) {
      setErrorMsg(
        'Debes marcar la casilla de Términos y Condiciones y Política de Privacidad para completar tu registro.'
      );
      return;
    }

    await finalizeRegistration();
  };

  const driverStep3DocTypes: readonly KycDocType[] = [
    'plate_photo',
    'vehicle_photo',
    'cedula_front',
    'cedula_back',
    'driver_license',
    'soat',
    'property_card',
    'selfie_with_id',
  ];
  const pendingDriverDocs = driverStep3DocTypes.filter((d) => !photos[d]);

  const handleStep3Submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const cleanPlate = normalizePlate(plate);
    if (!BLUEPRINT_LIMITS.PLATE_REGEX.test(cleanPlate) || cleanPlate.length !== 6) {
      setErrorMsg(
        `Escanea la placa con foto o ingrésala manualmente (6 caracteres, ${VEHICLE_PRESETS[vehicleType].plateHint}).`
      );
      return;
    }
    if (motoBrand.trim().length < 2 || motoColor.trim().length < 2) {
      setErrorMsg(
        `Ingresa la marca y el color de tu ${VEHICLE_PRESETS[vehicleType].label.toLowerCase()}.`
      );
      return;
    }
    if (!photos.plate_photo) {
      setErrorMsg('Debes tomar la Foto de placa en vivo de tu vehículo.');
      return;
    }
    if (!photos.vehicle_photo) {
      setErrorMsg('Debes subir la Foto del vehículo / moto.');
      return;
    }
    if (!photos.property_card) {
      setErrorMsg('Debes subir la Tarjeta de Propiedad del vehículo.');
      return;
    }
    if (!soatExpiry) {
      setErrorMsg('Debes ingresar la fecha de vencimiento del SOAT de tu vehículo.');
      return;
    }
    if (!tecnoExpiry) {
      setErrorMsg('Debes ingresar la fecha de vencimiento de la Revisión Tecnomecánica.');
      return;
    }
    if (!photos.driver_license) {
      setErrorMsg('Debes subir la Foto de la Licencia de Conducción (Pase).');
      return;
    }
    if (!licenseExpiry) {
      setErrorMsg('Debes ingresar la fecha de vencimiento de tu Licencia de Conducción (Pase).');
      return;
    }

    if (addSecondVehicle) {
      const cleanSecPlate = normalizePlate(secPlate);
      if (!BLUEPRINT_LIMITS.PLATE_REGEX.test(cleanSecPlate) || cleanSecPlate.length !== 6) {
        setErrorMsg(
          `Escanea o ingresa la placa de 6 caracteres para tu segundo vehículo (${VEHICLE_PRESETS[secVehicleType].plateHint}).`
        );
        return;
      }
      if (cleanSecPlate === cleanPlate) {
        setErrorMsg('La placa del segundo vehículo debe ser diferente a la placa principal.');
        return;
      }
      if (secMotoBrand.trim().length < 2 || secMotoColor.trim().length < 2) {
        setErrorMsg('Ingresa la marca y el color de tu segundo vehículo.');
        return;
      }
      if (!secPhotos.plate_photo) {
        setErrorMsg('Debes tomar la Foto de placa en vivo de tu segundo vehículo.');
        return;
      }
      if (!secPhotos.vehicle_photo) {
        setErrorMsg('Debes subir la Foto del segundo vehículo / moto.');
        return;
      }
      if (!secPhotos.property_card) {
        setErrorMsg('Debes subir la Tarjeta de Propiedad del segundo vehículo.');
        return;
      }
      if (!secSoatExpiry) {
        setErrorMsg('Debes ingresar la fecha de vencimiento del SOAT de tu segundo vehículo.');
        return;
      }
      if (!secTecnoExpiry) {
        setErrorMsg('Debes ingresar la fecha de vencimiento de la Revisión Tecnomecánica de tu segundo vehículo.');
        return;
      }
    }

    if (!aceptoTerminos) {
      setErrorMsg(
        'Debes marcar la casilla de Términos y Condiciones y Política de Privacidad antes de enviar tu solicitud.'
      );
      return;
    }

    await finalizeRegistration();
  };

  const finalizeRegistration = async () => {
    setSavingAll(true);
    setErrorMsg(null);
    const cleanPhone = phone.replace(/\D/g, '');
    const cleanPlate = isDriverRole ? normalizePlate(plate) : '';
    const acceptedIso = fechaAceptacionTerminos || new Date().toISOString();
    const secondVehiclePayload: AdditionalVehiclePayload | null =
      isDriverRole && addSecondVehicle
        ? {
            plate: normalizePlate(secPlate),
            vehicleType: secVehicleType,
            motoBrand: secMotoBrand.trim(),
            motoModel: secMotoModel.trim() || VEHICLE_PRESETS[secVehicleType].model,
            motoColor: secMotoColor.trim(),
            soatVencimiento: secSoatExpiry,
            tecnomecanicaVencimiento: secTecnoExpiry,
            photos: secPhotos,
          }
        : null;

    try {
      await submitKycRegistration({
        fullName: fullName.trim(),
        phone: cleanPhone,
        documentNumber: documentNumber.trim().replace(/[^a-zA-Z0-9-]/g, ''),
        city: city.trim(),
        role,
        emergencyContactName: emergencyContactName.trim(),
        emergencyContactPhone: emergencyContactPhone.trim(),
        photoUrl: firebaseUser.photoURL || '',
        plate: cleanPlate,
        vehicleType,
        motoBrand: motoBrand.trim(),
        motoModel: motoModel.trim() || VEHICLE_PRESETS[vehicleType].model,
        motoColor: motoColor.trim(),
        photos,
        licenseExpiry: isDriverRole ? licenseExpiry : undefined,
        soatVencimiento: isDriverRole ? soatExpiry : undefined,
        tecnomecanicaVencimiento: isDriverRole ? tecnoExpiry : undefined,
        secondVehicle: secondVehiclePayload,
        aceptoTerminos: true,
        fechaAceptacionTerminos: acceptedIso,
      });

      const activeScheme = getTariffForVehicle(DEFAULT_OFFICIAL_TARIFF, vehicleType);
      await onSubmit({
        fullName: fullName.trim(),
        phone: cleanPhone,
        documentNumber: documentNumber.trim().replace(/[^a-zA-Z0-9-]/g, ''),
        city: city.trim(),
        role,
        emergencyContactName: emergencyContactName.trim(),
        emergencyContactPhone: emergencyContactPhone.trim(),
        phoneVerified: true,
        plate: cleanPlate,
        motoBrand: motoBrand.trim(),
        motoModel: motoModel.trim() || VEHICLE_PRESETS[vehicleType].model,
        motoColor: motoColor.trim(),
        baseFare: activeScheme.baseFare,
        ratePerMinute: activeScheme.ratePerMinute,
        photos,
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No pudimos completar el registro de seguridad.'
      );
    } finally {
      setSavingAll(false);
    }
  };

  const totalSteps = isDriverRole ? 3 : 2;

  return (
    <section className="max-w-3xl mx-auto px-4 sm:px-6 py-8 sm:py-12">
      <div className="bg-white border border-[#FEF08A] rounded-2xl p-6 sm:p-8 space-y-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <img
              src="/logo-moxi.png"
              alt="Logo oficial Moxi"
              className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-white border-2 border-[#FACC15] object-contain p-1 shadow-sm shrink-0"
            />
            <div>
              <div className="inline-block px-2.5 py-0.5 rounded-lg bg-[#FACC15] text-xs font-bold text-[#111827] mb-1.5">
                Registro de Alta Seguridad · Paso {step} de {totalSteps}
              </div>
              <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#111827] dark:text-white">
                Verificación de identidad Moxi
              </h1>
              <p className="text-sm text-slate-600 dark:text-[#CBD5E1] mt-1">
                Tu moto-taxi seguro: validamos tu celular, fotografía en vivo y documentos para prevenir suplantaciones.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {isAdmin && onOpenAdminShortcut && (
              <button
                type="button"
                onClick={onOpenAdminShortcut}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#111827] text-[#FACC15] text-xs font-semibold hover:bg-black cursor-pointer"
              >
                Entrar como Administrador
              </button>
            )}
            {onSignOut && (
              <button
                type="button"
                onClick={() => void onSignOut()}
                className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 text-slate-700 text-xs font-semibold hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Cerrar sesión
              </button>
            )}
          </div>
        </div>

        {/* Stepper progress bar */}
        <div className="grid grid-cols-3 gap-2 text-xs font-semibold">
          <div
            className={`px-3 py-2 rounded-xl border ${
              step === 1
                ? 'border-[#111827] bg-[#FACC15] text-[#111827] font-bold'
                : phoneVerified
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : 'border-slate-200 text-slate-400'
            }`}
          >
            1. Celular OTP
          </div>
          <div
            className={`px-3 py-2 rounded-xl border ${
              step === 2
                ? 'border-[#111827] bg-[#FACC15] text-[#111827] font-bold'
                : step === 3
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : 'border-slate-200 text-slate-400'
            }`}
          >
            2. Datos y Cámara
          </div>
          <div
            className={`px-3 py-2 rounded-xl border ${
              step === 3
                ? 'border-[#111827] bg-[#FACC15] text-[#111827] font-bold'
                : 'border-slate-200 text-slate-400'
            }`}
          >
            3. {isDriverRole ? 'Docs Piloto' : 'Finalizar'}
          </div>
        </div>

        {/* STEP 1: Phone OTP */}
        {step === 1 && (
          <form onSubmit={handleVerifyOtp} className="space-y-5">
            <div className="space-y-2.5">
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700">
                1. ¿Cómo quieres registrarte en Moxi?
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setErrorMsg(null);
                    setRole('passenger');
                  }}
                  className={`min-h-[58px] px-4 py-3.5 rounded-2xl border-2 text-left transition-all cursor-pointer flex items-center gap-3 ${
                    role === 'passenger'
                      ? 'border-[#111827] bg-[#111827] text-white font-bold shadow-sm'
                      : 'border-[#FEF08A] bg-[#FFFBEB] text-[#111827] hover:border-[#111827]'
                  }`}
                >
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      role === 'passenger'
                        ? 'bg-[#FACC15] text-[#111827]'
                        : 'bg-white border border-[#FEF08A] text-[#111827]'
                    }`}
                  >
                    <User className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-bold leading-snug">
                      Registrarme como Usuario (Pasajero)
                    </div>
                    <div
                      className={`text-[11px] mt-0.5 ${
                        role === 'passenger' ? 'text-slate-300' : 'text-slate-600'
                      }`}
                    >
                      Viaja seguro (2 fotos obligatorias)
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setErrorMsg(null);
                    setRole('driver');
                  }}
                  className={`min-h-[58px] px-4 py-3.5 rounded-2xl border-2 text-left transition-all cursor-pointer flex items-center gap-3 ${
                    role === 'driver'
                      ? 'border-[#111827] bg-[#111827] text-white font-bold shadow-sm'
                      : 'border-[#FEF08A] bg-[#FFFBEB] text-[#111827] hover:border-[#111827]'
                  }`}
                >
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      role === 'driver'
                        ? 'bg-[#FACC15] text-[#111827]'
                        : 'bg-white border border-[#FEF08A] text-[#111827]'
                    }`}
                  >
                    <Bike className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-bold leading-snug">
                      Registrarme como Conductor (Piloto)
                    </div>
                    <div
                      className={`text-[11px] mt-0.5 ${
                        role === 'driver' ? 'text-slate-300' : 'text-slate-600'
                      }`}
                    >
                      Registra tu moto y documentos
                    </div>
                  </div>
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  setRole('both');
                }}
                className={`w-full min-h-[40px] px-4 py-2 rounded-xl border text-xs font-semibold transition-colors cursor-pointer flex items-center justify-center gap-2 ${
                  role === 'both'
                    ? 'border-[#111827] bg-[#FACC15] text-[#111827] font-bold'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>También puedo usar Ambos modos (Usuario + Conductor)</span>
              </button>
            </div>

            <div className="rounded-2xl bg-[#FFFBEB] border border-[#FEF08A] p-4 space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-[#111827]">
                <Smartphone className="w-4 h-4 text-[#111827]" />
                <span>Verificación de teléfono celular (código de 6 dígitos)</span>
              </div>
              <p className="text-xs text-slate-600">
                Debes validar tu número celular con un código OTP de 6 dígitos antes de avanzar al registro.
              </p>

              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="tel"
                  inputMode="numeric"
                  required
                  maxLength={12}
                  value={phone}
                  onChange={(e) => {
                    setPhone(e.target.value.replace(/\D/g, '').slice(0, 12));
                    setPhoneVerified(false);
                  }}
                  placeholder="Ej. 3104567890"
                  className="flex-1 min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white font-mono-tabular text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                />
                <button
                  type="button"
                  onClick={handleSendOtp}
                  disabled={sendingOtp}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-[#111827] text-white text-xs font-semibold hover:bg-black disabled:opacity-50 cursor-pointer shrink-0"
                >
                  {sendingOtp ? 'Enviando...' : otpSentPhone ? 'Reenviar código' : 'Enviar código OTP'}
                </button>
              </div>
            </div>

            {previewOtpCode && (
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-3.5 text-xs text-amber-900">
                <span className="font-semibold">Código OTP de verificación (vista previa): </span>
                <span className="font-mono-tabular text-sm font-bold text-[#111827] tracking-widest">
                  {previewOtpCode}
                </span>
              </div>
            )}

            {otpSentPhone && (
              <div className="space-y-2">
                <label className="block text-xs font-medium text-slate-700">
                  Ingresa el código de 6 dígitos enviado a{' '}
                  <span className="font-mono-tabular font-semibold">{otpSentPhone}</span>
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                  <input
                    type="text"
                    inputMode="numeric"
                    required
                    maxLength={6}
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="000000"
                    className="w-full min-h-[46px] pl-10 pr-4 py-2 rounded-xl border border-slate-200 font-mono-tabular text-lg font-bold tracking-[0.35em] focus:outline-none focus:ring-2 focus:ring-[#111827]"
                  />
                </div>
              </div>
            )}

            {errorMsg && (
              <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 flex items-start gap-2 text-xs text-red-700 font-semibold">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={!otpSentPhone || verifyingOtp || otpCode.length !== 6}
              className="w-full min-h-[48px] px-6 py-3 rounded-xl bg-[#FACC15] text-[#111827] font-bold text-sm hover:bg-[#EAB308] disabled:opacity-50 transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              {verifyingOtp ? 'Verificando código...' : 'Verificar código y continuar'}
            </button>
          </form>
        )}

        {/* STEP 2: Passenger (2 sub-steps: Photos first, then personal data) & Driver Identity */}
        {step === 2 && (
          <form
            onSubmit={
              !isDriverRole && passengerSubStep === 1
                ? (e) => {
                    e.preventDefault();
                    if (!photos.profile_live || !photos.cedula_front) return;
                    setErrorMsg(null);
                    setPassengerSubStep(2);
                  }
                : handleStep2Continue
            }
            className="space-y-6"
          >
            {(isDriverRole || passengerSubStep === 2) && (
              <div className="space-y-2.5">
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-700">
                  Elige cómo quieres registrarte en Moxi
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setErrorMsg(null);
                      setRole('passenger');
                      setPassengerSubStep(1);
                    }}
                    className={`min-h-[58px] px-4 py-3.5 rounded-2xl border-2 text-left transition-all cursor-pointer flex items-center gap-3 ${
                      role === 'passenger'
                        ? 'border-[#111827] bg-[#111827] text-white font-bold shadow-sm'
                        : 'border-[#FEF08A] bg-[#FFFBEB] text-[#111827] hover:border-[#111827]'
                    }`}
                  >
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                        role === 'passenger' ? 'bg-[#FACC15] text-[#111827]' : 'bg-white border border-[#FEF08A] text-[#111827]'
                      }`}
                    >
                      <User className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-bold leading-snug">
                        Registrarme como Usuario (Pasajero)
                      </div>
                      <div className={`text-[11px] mt-0.5 ${role === 'passenger' ? 'text-slate-300' : 'text-slate-600'}`}>
                        Viaja en moto-taxi verificado (2 fotos KYC)
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setErrorMsg(null);
                      setRole('driver');
                    }}
                    className={`min-h-[58px] px-4 py-3.5 rounded-2xl border-2 text-left transition-all cursor-pointer flex items-center gap-3 ${
                      role === 'driver'
                        ? 'border-[#111827] bg-[#111827] text-white font-bold shadow-sm'
                        : 'border-[#FEF08A] bg-[#FFFBEB] text-[#111827] hover:border-[#111827]'
                    }`}
                  >
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                        role === 'driver' ? 'bg-[#FACC15] text-[#111827]' : 'bg-white border border-[#FEF08A] text-[#111827]'
                      }`}
                    >
                      <Bike className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-bold leading-snug">
                        Registrarme como Conductor (Piloto)
                      </div>
                      <div className={`text-[11px] mt-0.5 ${role === 'driver' ? 'text-slate-300' : 'text-slate-600'}`}>
                        Registra tu moto y documentos de piloto
                      </div>
                    </div>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setErrorMsg(null);
                    setRole('both');
                  }}
                  className={`w-full min-h-[42px] px-4 py-2 rounded-xl border text-xs font-semibold transition-colors cursor-pointer flex items-center justify-center gap-2 ${
                    role === 'both'
                      ? 'border-[#111827] bg-[#FACC15] text-[#111827] font-bold'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>También puedo usar Ambos modos (Usuario + Conductor)</span>
                </button>
              </div>
            )}

            {!isDriverRole && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h2 className="font-display text-xl sm:text-2xl font-extrabold text-[#111827] tracking-tight">
                    {passengerSubStep === 1
                      ? 'PASO 1 DE 2: FOTOS OBLIGATORIAS'
                      : 'Paso 2 de 2: Completa tus datos personales'}
                  </h2>
                  {passengerSubStep === 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        setErrorMsg(null);
                        setRole('driver');
                      }}
                      className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-[11px] font-semibold text-slate-600 hover:bg-slate-50 hover:text-[#111827] inline-flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      <Bike className="w-3.5 h-3.5" />
                      ¿Eres conductor?
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div
                    className={`rounded-xl px-3 py-2 border text-xs font-bold flex items-center gap-2 ${
                      passengerSubStep === 1
                        ? 'bg-[#111827] text-[#FACC15] border-[#111827]'
                        : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    }`}
                  >
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>1. Fotos de identidad</span>
                  </div>
                  <div
                    className={`rounded-xl px-3 py-2 border text-xs font-bold flex items-center gap-2 ${
                      passengerSubStep === 2
                        ? 'bg-[#111827] text-[#FACC15] border-[#111827]'
                        : 'bg-slate-50 text-slate-500 border-slate-200'
                    }`}
                  >
                    <User className="w-4 h-4 shrink-0" />
                    <span>2. Datos personales</span>
                  </div>
                </div>
              </div>
            )}

            {/* PASSENGER SUB-STEP 1: ONLY 2 DIRECT CAMERA CARDS */}
            {!isDriverRole && passengerSubStep === 1 ? (
              <>
                <div className="space-y-3.5">
                  <p className="text-xs text-slate-600">
                    Toca cada tarjeta para abrir la cámara de tu celular. Ambas fotos se guardan en memoria y se subirán solo cuando finalices tu registro.
                  </p>
                  <DirectCameraCaptureCard
                    id="onb-foto-perfil-camera"
                    title="📸 1. Tomar Foto de Perfil en Vivo"
                    subtitle="Abre la cámara frontal para tomar tu selfie."
                    captureMode="user"
                    file={fotoPerfilFile}
                    previewUrl={photos.profile_live || ''}
                    onCaptured={({ file, previewDataUrl }) => {
                      setErrorMsg(null);
                      setFotoPerfilFile(file);
                      setCapturedPhoto('profile_live', previewDataUrl);
                    }}
                    onError={(msg) => setErrorMsg(msg)}
                  />
                  <DirectCameraCaptureCard
                    id="onb-cedula-frente-camera"
                    title="🪪 2. Tomar Foto de Cédula (Frente)"
                    subtitle="Abre la cámara trasera para capturar la cara frontal."
                    captureMode="environment"
                    file={cedulaFrenteFile}
                    previewUrl={photos.cedula_front || ''}
                    onCaptured={({ file, previewDataUrl }) => {
                      setErrorMsg(null);
                      setCedulaFrenteFile(file);
                      setCapturedPhoto('cedula_front', previewDataUrl);
                    }}
                    onError={(msg) => setErrorMsg(msg)}
                  />
                </div>

                {(!fotoPerfilFile || !cedulaFrenteFile) && (
                  <p className="text-[11px] font-medium text-slate-500 text-center">
                    Toma ambas fotos para habilitar el botón Continuar a mis datos →.
                  </p>
                )}

                {errorMsg && (
                  <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 flex items-start gap-2 text-xs text-red-700 font-semibold">
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setErrorMsg(null);
                      setStep(1);
                    }}
                    className="min-h-[50px] px-4 py-3 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    Teléfono
                  </button>

                  <button
                    type="submit"
                    disabled={!fotoPerfilFile || !cedulaFrenteFile || !photos.profile_live || !photos.cedula_front}
                    className={`flex-1 min-h-[50px] px-6 py-3 rounded-xl font-bold text-sm transition-colors flex items-center justify-center gap-2 ${
                      !fotoPerfilFile || !cedulaFrenteFile || !photos.profile_live || !photos.cedula_front
                        ? 'bg-slate-200 text-slate-500 border border-slate-300 cursor-not-allowed'
                        : 'bg-[#FACC15] text-[#111827] hover:bg-[#EAB308] shadow-sm cursor-pointer'
                    }`}
                  >
                    <span>Continuar a mis datos →</span>
                  </button>
                </div>
              </>
            ) : (
              <>
                {!isDriverRole && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Foto de perfil en vivo cargada
                    </span>
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Cédula (Frente) cargada
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">Nombre completo</label>
                    <input
                      type="text"
                      required
                      maxLength={BLUEPRINT_LIMITS.NAME_MAX}
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Ej. Carlos Mendoza"
                      className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Número de Cédula de Ciudadanía
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={BLUEPRINT_LIMITS.DOC_MAX}
                      value={documentNumber}
                      onChange={(e) => setDocumentNumber(e.target.value)}
                      placeholder="Ej. 1020456789"
                      className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 font-mono-tabular text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">Correo verificado</label>
                    <input
                      type="email"
                      disabled
                      value={firebaseUser.email || ''}
                      className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-100 text-slate-600 text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">Ciudad</label>
                    <input
                      type="text"
                      required
                      maxLength={BLUEPRINT_LIMITS.CITY_MAX}
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      placeholder="Ej. Medellín"
                      className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                    />
                  </div>
                </div>

                <div className="pt-4 border-t border-slate-200 space-y-3">
                  <div>
                    <h3 className="text-sm font-bold text-[#111827]">Contacto de emergencia</h3>
                    <p className="text-xs text-slate-500">
                      Persona de confianza a contactar en caso de incidente durante un viaje.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">
                        Nombre del contacto de emergencia
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={BLUEPRINT_LIMITS.NAME_MAX}
                        value={emergencyContactName}
                        onChange={(e) => setEmergencyContactName(e.target.value)}
                        placeholder="Ej. María Mendoza"
                        className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">
                        Teléfono del contacto de emergencia
                      </label>
                      <input
                        type="tel"
                        required
                        maxLength={BLUEPRINT_LIMITS.PHONE_MAX}
                        value={emergencyContactPhone}
                        onChange={(e) => setEmergencyContactPhone(e.target.value)}
                        placeholder="Ej. 3009876543"
                        className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 font-mono-tabular text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                      />
                    </div>
                  </div>
                </div>

                {isDriverRole ? (
                  <div className="space-y-4">
                    <LiveCameraCapture
                      label="1. Foto de perfil en vivo (obligatoria)"
                      helperText="Tómala directamente con la cámara de tu dispositivo. No se permite cargar fotos antiguas desde la galería."
                      defaultFacing="user"
                      value={photos.profile_live}
                      onCapture={(url) => setCapturedPhoto('profile_live', url)}
                    />
                  </div>
                ) : (
                  <>
                    <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-900">
                      <strong>Revisión de seguridad:</strong> Al completar tu registro como Usuario (Pasajero), tu cuenta quedará en estado <strong>PENDIENTE</strong> hasta que el Administrador o un Moderador aprueben tus 2 fotografías (Foto de perfil y Cédula frente).
                    </div>

                    <div
                      className={`rounded-2xl border p-4 transition-colors ${
                        aceptoTerminos
                          ? 'bg-emerald-50/70 border-emerald-200'
                          : 'bg-[#FFFBEB] border-[#FEF08A]'
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        <label
                          htmlFor="legal-consent-passenger"
                          className="min-w-[44px] min-h-[44px] -m-2 flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          <input
                            id="legal-consent-passenger"
                            type="checkbox"
                            checked={aceptoTerminos}
                            onChange={(e) => handleToggleLegalConsent(e.target.checked)}
                            className="w-5 h-5 rounded border-slate-300 text-[#111827] focus:ring-[#111827] accent-[#111827] cursor-pointer"
                          />
                        </label>
                        <div className="text-xs sm:text-[13px] leading-relaxed text-slate-700 pt-0.5">
                          He leído y acepto los{' '}
                          <button
                            type="button"
                            onClick={() => setLegalModalSection('terms')}
                            className="font-bold text-[#111827] underline underline-offset-2 hover:text-black cursor-pointer"
                          >
                            Términos y Condiciones
                          </button>{' '}
                          y autorizo de manera previa, expresa e informada el tratamiento de mis datos
                          personales y biométricos conforme a la{' '}
                          <button
                            type="button"
                            onClick={() => setLegalModalSection('privacy')}
                            className="font-bold text-[#111827] underline underline-offset-2 hover:text-black cursor-pointer"
                          >
                            Política de Privacidad
                          </button>{' '}
                          de Moxi.
                        </div>
                      </div>
                    </div>
                  </>
                )}

                {errorMsg && (
                  <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 flex items-start gap-2 text-xs text-red-700 font-semibold">
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setErrorMsg(null);
                      if (!isDriverRole) {
                        setPassengerSubStep(1);
                      } else {
                        setStep(1);
                      }
                    }}
                    className="min-h-[48px] px-4 py-3 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    {!isDriverRole ? 'Volver a las fotos' : 'Teléfono'}
                  </button>

                  <button
                    type="submit"
                    disabled={savingAll || submitting || (!isDriverRole && !aceptoTerminos)}
                    className="flex-1 min-h-[48px] px-6 py-3 rounded-xl bg-[#FACC15] text-[#111827] font-bold text-sm hover:bg-[#EAB308] disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {isDriverRole ? (
                      <>
                        <span>Continuar a documentos de conductor</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-4 h-4" />
                        <span>{savingAll || submitting ? 'Finalizando registro...' : 'Finalizar registro'}</span>
                      </>
                    )}
                  </button>
                </div>
              </>
            )}
          </form>
        )}

        {/* STEP 3: Driver High-Security Moto & Live Document Captures */}
        {step === 3 && isDriverRole && (
          <form onSubmit={handleStep3Submit} className="space-y-6">
            <div className="space-y-4">
              <div>
                <h3 className="text-base font-bold text-[#121619]">Datos de tu vehículo</h3>
                <p className="text-xs text-slate-500">
                  Elige Moto, Taxi o Carro; placa, marca y color verificables por el pasajero y el administrador.
                </p>
              </div>

              <div className="grid grid-cols-3 gap-2">
                {(['moto', 'taxi', 'carro'] as const).map((typeKey) => {
                  const preset = VEHICLE_PRESETS[typeKey];
                  const isSelected = vehicleType === typeKey;
                  return (
                    <button
                      key={typeKey}
                      type="button"
                      onClick={() => {
                        setVehicleType(typeKey);
                        setMotoBrand(preset.brand);
                        setMotoModel(preset.model);
                        setMotoColor(preset.color);
                      }}
                      className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                        isSelected
                          ? 'bg-[#111827] text-[#FACC15] border-[#111827] shadow-sm'
                          : 'bg-white text-slate-700 border-slate-200 hover:border-[#111827]'
                      }`}
                    >
                      {typeKey === 'moto' ? (
                        <Bike className="w-4 h-4 shrink-0" />
                      ) : typeKey === 'taxi' ? (
                        <CarTaxiFront className="w-4 h-4 shrink-0" />
                      ) : (
                        <Car className="w-4 h-4 shrink-0" />
                      )}
                      <span>{preset.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2 rounded-2xl border border-[#FEF08A] bg-[#FFFBEB] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <label className="block text-xs font-bold text-[#111827]">
                      Placa del {VEHICLE_PRESETS[vehicleType].label.toLowerCase()} (reconocimiento automático)
                    </label>
                    <button
                      type="button"
                      onClick={() => setManualPlateMode((prev) => !prev)}
                      className="text-[11px] font-bold text-[#111827] underline underline-offset-2 hover:text-black cursor-pointer"
                    >
                      {manualPlateMode
                        ? 'Bloquear edición manual'
                        : '¿Placa sucia o borrosa? Editar manualmente'}
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setErrorMsg(null);
                      setPlateScannerTarget('primary');
                    }}
                    className="w-full min-h-[54px] px-5 py-3.5 rounded-2xl bg-[#FACC15] text-[#111827] text-sm font-bold hover:bg-[#EAB308] transition-colors inline-flex items-center justify-center gap-2.5 shadow-sm cursor-pointer"
                  >
                    <Camera className="w-5 h-5" />
                    {plate ? 'Volver a escanear placa con foto' : 'Escanear placa con foto'}
                  </button>

                  <p className="text-[11px] text-slate-600">
                    Cámara en vivo únicamente (sin galería). Al tomar la foto, Gemini lee la placa y la guarda como evidencia en Supabase Storage.
                  </p>

                  <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                    <input
                      type="text"
                      required
                      readOnly={!manualPlateMode}
                      maxLength={6}
                      value={plate}
                      onChange={(e) => setPlate(normalizePlate(e.target.value))}
                      placeholder={
                        manualPlateMode
                          ? `${VEHICLE_PRESETS[vehicleType].plateHint}`
                          : 'Se rellena automáticamente al escanear'
                      }
                      className={`flex-1 min-h-[46px] px-3.5 py-2 rounded-xl border font-mono-tabular uppercase font-bold tracking-[0.16em] text-base text-[#111827] focus:outline-none ${
                        manualPlateMode
                          ? 'bg-white border-[#111827] focus:ring-2 focus:ring-[#111827]'
                          : 'bg-white border-slate-200'
                      }`}
                    />

                    {photos.plate_photo && (
                      <div className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 shrink-0">
                        <img
                          src={photos.plate_photo}
                          alt="Evidencia de placa capturada"
                          className="w-12 h-8 rounded-md object-cover border border-emerald-300"
                        />
                        <div className="text-[11px] leading-tight text-emerald-900 font-semibold">
                          Foto guardada en
                          <div className="font-mono-tabular">kyc-documentos</div>
                        </div>
                      </div>
                    )}
                  </div>

                  <LiveCameraCapture
                    label="Foto de placa en vivo *"
                    helperText="Obligatoria. Capturada al escanear arriba o directamente aquí."
                    value={photos.plate_photo}
                    onCapture={(url) => setCapturedPhoto('plate_photo', url)}
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">Marca *</label>
                  <input
                    type="text"
                    required
                    maxLength={BLUEPRINT_LIMITS.BRAND_MAX}
                    value={motoBrand}
                    onChange={(e) => setMotoBrand(e.target.value)}
                    placeholder="Ej. Yamaha"
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">Modelo / Línea *</label>
                  <input
                    type="text"
                    required
                    maxLength={BLUEPRINT_LIMITS.MODEL_MAX}
                    value={motoModel}
                    onChange={(e) => setMotoModel(e.target.value)}
                    placeholder="Ej. FZ 150"
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">Color *</label>
                  <input
                    type="text"
                    required
                    maxLength={BLUEPRINT_LIMITS.COLOR_MAX}
                    value={motoColor}
                    onChange={(e) => setMotoColor(e.target.value)}
                    placeholder="Ej. Negro Mate"
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#111827]"
                  />
                </div>

                <div className="sm:col-span-2 rounded-2xl border border-[#FEF08A] bg-[#FFFBEB] p-3.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap text-xs font-bold text-[#111827]">
                    <span className="inline-flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 text-[#111827]" />
                      <span>
                        Tarifario oficial protegido ({vehicleType === 'moto' ? 'Moto' : 'Carro / Taxi'})
                      </span>
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600">
                    Las tarifas son definidas y administradas exclusivamente por la administración de Moxi para proteger a pasajeros y conductores.
                  </p>
                </div>
                <div className="sm:col-span-2 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div>
                      <div className="text-xs font-bold text-[#111827]">
                        ¿También tienes Moto, Taxi o Carro adicional? (Opcional)
                      </div>
                      <p className="text-[11px] text-slate-500">
                        Registra un segundo vehículo ahora o agrégalo después desde tu perfil de conductor.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setErrorMsg(null);
                        if (!addSecondVehicle) {
                          const alt: VehicleType = vehicleType === 'moto' ? 'carro' : 'moto';
                          setSecVehicleType(alt);
                          setSecMotoBrand(VEHICLE_PRESETS[alt].brand);
                          setSecMotoModel(VEHICLE_PRESETS[alt].model);
                          setSecMotoColor(VEHICLE_PRESETS[alt].color);
                          setAddSecondVehicle(true);
                        } else {
                          setAddSecondVehicle(false);
                        }
                      }}
                      className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                        addSecondVehicle
                          ? 'bg-red-50 text-red-700 border border-red-200 hover:bg-red-100'
                          : 'bg-[#111827] text-[#FACC15] hover:bg-black'
                      }`}
                    >
                      {addSecondVehicle ? (
                        <>
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Quitar 2º vehículo</span>
                        </>
                      ) : (
                        <>
                          <PlusCircle className="w-3.5 h-3.5" />
                          <span>Agregar 2º vehículo</span>
                        </>
                      )}
                    </button>
                  </div>

                  {addSecondVehicle && (
                    <div className="space-y-3 pt-2 border-t border-slate-200">
                      <div className="grid grid-cols-3 gap-2">
                        {(['moto', 'taxi', 'carro'] as const).map((typeKey) => {
                          const preset = VEHICLE_PRESETS[typeKey];
                          const isSelected = secVehicleType === typeKey;
                          return (
                            <button
                              key={typeKey}
                              type="button"
                              onClick={() => {
                                setSecVehicleType(typeKey);
                                setSecMotoBrand(preset.brand);
                                setSecMotoModel(preset.model);
                                setSecMotoColor(preset.color);
                              }}
                              className={`min-h-[42px] px-2.5 py-2 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                                isSelected
                                  ? 'bg-[#111827] text-[#FACC15] border-[#111827] shadow-sm'
                                  : 'bg-white text-slate-700 border-slate-200 hover:border-[#111827]'
                              }`}
                            >
                              {typeKey === 'moto' ? (
                                <Bike className="w-4 h-4 shrink-0" />
                              ) : typeKey === 'taxi' ? (
                                <CarTaxiFront className="w-4 h-4 shrink-0" />
                              ) : (
                                <Car className="w-4 h-4 shrink-0" />
                              )}
                              <span>{preset.label}</span>
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <label className="block text-xs font-bold text-[#111827]">
                          Placa del 2º {VEHICLE_PRESETS[secVehicleType].label.toLowerCase()} (6 caracteres)
                        </label>
                        <button
                          type="button"
                          onClick={() => setSecManualPlateMode((prev) => !prev)}
                          className="text-[11px] font-bold text-[#111827] underline underline-offset-2 cursor-pointer"
                        >
                          {secManualPlateMode ? 'Bloquear manual' : '¿Escribir placa manualmente?'}
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setErrorMsg(null);
                          setPlateScannerTarget('secondary');
                        }}
                        className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-[#FACC15] text-[#111827] text-xs font-bold hover:bg-[#EAB308] inline-flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <Camera className="w-4 h-4" />
                        {secPlate ? 'Volver a escanear 2ª placa' : 'Escanear placa del 2º vehículo'}
                      </button>

                      <input
                        type="text"
                        readOnly={!secManualPlateMode}
                        maxLength={6}
                        value={secPlate}
                        onChange={(e) => setSecPlate(normalizePlate(e.target.value))}
                        placeholder={
                          secManualPlateMode
                            ? VEHICLE_PRESETS[secVehicleType].plateHint
                            : 'Se rellena al escanear o habilita escritura manual'
                        }
                        className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white font-mono-tabular uppercase font-bold tracking-[0.16em] text-sm text-[#111827]"
                      />

                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-700 mb-1">Marca *</label>
                          <input
                            type="text"
                            required
                            value={secMotoBrand}
                            onChange={(e) => setSecMotoBrand(e.target.value)}
                            className="w-full min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-700 mb-1">Modelo *</label>
                          <input
                            type="text"
                            required
                            value={secMotoModel}
                            onChange={(e) => setSecMotoModel(e.target.value)}
                            className="w-full min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-700 mb-1">Color *</label>
                          <input
                            type="text"
                            required
                            value={secMotoColor}
                            onChange={(e) => setSecMotoColor(e.target.value)}
                            placeholder="Ej. Blanco"
                            className="w-full min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                        <div className="rounded-xl border border-[#FEF08A] bg-[#FFFBEB] p-2.5 space-y-1.5">
                          <label className="block text-[11px] font-bold text-[#111827]">
                            Vencimiento SOAT (2º vehículo) *
                          </label>
                          <input
                            type="date"
                            required
                            value={secSoatExpiry}
                            onChange={(e) => setSecSoatExpiry(e.target.value)}
                            className="w-full min-h-[38px] px-2.5 py-1 rounded-lg border border-amber-300 bg-white text-xs font-mono-tabular text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#111827]"
                          />
                          {secSoatExpiry && (() => {
                            const st = evaluateDocumentExpiration(secSoatExpiry, 'SOAT');
                            return (
                              <div className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-bold ${st.badgeClass}`}>
                                {st.label}
                              </div>
                            );
                          })()}
                        </div>
                        <div className="rounded-xl border border-[#FEF08A] bg-[#FFFBEB] p-2.5 space-y-1.5">
                          <label className="block text-[11px] font-bold text-[#111827]">
                            Vencimiento Tecnomecánica (2º vehículo) *
                          </label>
                          <input
                            type="date"
                            required
                            value={secTecnoExpiry}
                            onChange={(e) => setSecTecnoExpiry(e.target.value)}
                            className="w-full min-h-[38px] px-2.5 py-1 rounded-lg border border-amber-300 bg-white text-xs font-mono-tabular text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#111827]"
                          />
                          {secTecnoExpiry && (() => {
                            const st = evaluateDocumentExpiration(secTecnoExpiry, 'Tecnomecánica');
                            return (
                              <div className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-bold ${st.badgeClass}`}>
                                {st.label}
                              </div>
                            );
                          })()}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                        <LiveCameraCapture
                          label="Foto de placa en vivo (2º vehículo) *"
                          helperText="Obligatoria. Guardada en la subcarpeta del 2º vehículo."
                          value={secPhotos.plate_photo}
                          onCapture={(url) =>
                            setSecPhotos((prev) => ({ ...prev, plate_photo: url }))
                          }
                        />
                        <LiveCameraCapture
                          label="Foto del 2º vehículo / moto *"
                          helperText="Obligatoria. Fotografía completa donde se vea el vehículo."
                          value={secPhotos.vehicle_photo}
                          onCapture={(url) =>
                            setSecPhotos((prev) => ({ ...prev, vehicle_photo: url }))
                          }
                        />
                        <LiveCameraCapture
                          label="Tarjeta de propiedad (2º vehículo) *"
                          helperText="Obligatoria. Licencia de tránsito del 2º vehículo."
                          value={secPhotos.property_card}
                          onCapture={(url) => setSecPhotos((prev) => ({ ...prev, property_card: url }))}
                        />
                        <LiveCameraCapture
                          label="Foto SOAT del 2º vehículo"
                          helperText="Póliza SOAT del 2º vehículo."
                          value={secPhotos.soat}
                          onCapture={(url) => setSecPhotos((prev) => ({ ...prev, soat: url }))}
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-200 space-y-4">
              <div>
                <h3 className="text-base font-bold text-[#121619]">
                  Documentos del conductor con cámara en vivo
                </h3>
                <p className="text-xs text-slate-500">
                  Sube los documentos que tengas a la mano ahora. Si te falta alguno (como el SOAT o la Tarjeta de Propiedad), igual puedes enviar tu solicitud y completarlo después desde tu Perfil.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <LiveCameraCapture
                  label="Cédula de Ciudadanía (Frente)"
                  helperText="Captura nítida de la cara frontal de tu cédula."
                  value={photos.cedula_front}
                  onCapture={(url) => setCapturedPhoto('cedula_front', url)}
                />

                <LiveCameraCapture
                  label="Cédula de Ciudadanía (Reverso)"
                  helperText="Captura del respaldo con código de barras y huella."
                  value={photos.cedula_back}
                  onCapture={(url) => setCapturedPhoto('cedula_back', url)}
                />

                <div className="space-y-2">
                  <LiveCameraCapture
                    label="Foto de la Licencia de Conducción (Pase) *"
                    helperText="Obligatoria. Categoría vigente y completamente legible."
                    value={photos.driver_license}
                    onCapture={(url) => setCapturedPhoto('driver_license', url)}
                  />
                  <div className="rounded-xl border border-[#FEF08A] bg-[#FFFBEB] p-3 space-y-1.5">
                    <label className="block text-xs font-bold text-[#111827]">
                      Fecha de vencimiento de la licencia (Pase) *
                    </label>
                    <input
                      type="date"
                      required
                      value={licenseExpiry}
                      onChange={(e) => setLicenseExpiry(e.target.value)}
                      className="w-full min-h-[42px] px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-sm font-mono-tabular text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#111827]"
                    />
                    {licenseExpiry && (() => {
                      const status = evaluateLicenseExpiration(licenseExpiry);
                      return (
                        <div className={`inline-flex items-center px-2.5 py-0.5 rounded-md border text-[11px] font-bold ${status.badgeClass}`}>
                          {status.label}
                        </div>
                      );
                    })()}
                  </div>
                </div>

                <div className="space-y-2">
                  <LiveCameraCapture
                    label="SOAT vigente"
                    helperText="Póliza SOAT del vehículo registrado."
                    value={photos.soat}
                    onCapture={(url) => setCapturedPhoto('soat', url)}
                  />
                  <div className="rounded-xl border border-[#FEF08A] bg-[#FFFBEB] p-3 space-y-1.5">
                    <label className="block text-xs font-bold text-[#111827]">
                      Fecha de vencimiento del SOAT *
                    </label>
                    <input
                      type="date"
                      required
                      value={soatExpiry}
                      onChange={(e) => setSoatExpiry(e.target.value)}
                      className="w-full min-h-[42px] px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-sm font-mono-tabular text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#111827]"
                    />
                    {soatExpiry && (() => {
                      const status = evaluateDocumentExpiration(soatExpiry, 'SOAT');
                      return (
                        <div className={`inline-flex items-center px-2.5 py-0.5 rounded-md border text-[11px] font-bold ${status.badgeClass}`}>
                          {status.label}
                        </div>
                      );
                    })()}
                  </div>
                  <div className="rounded-xl border border-[#FEF08A] bg-[#FFFBEB] p-3 space-y-1.5">
                    <label className="block text-xs font-bold text-[#111827]">
                      Fecha de vencimiento Revisión Tecnomecánica *
                    </label>
                    <input
                      type="date"
                      required
                      value={tecnoExpiry}
                      onChange={(e) => setTecnoExpiry(e.target.value)}
                      className="w-full min-h-[42px] px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-sm font-mono-tabular text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#111827]"
                    />
                    {tecnoExpiry && (() => {
                      const status = evaluateDocumentExpiration(tecnoExpiry, 'Tecnomecánica');
                      return (
                        <div className={`inline-flex items-center px-2.5 py-0.5 rounded-md border text-[11px] font-bold ${status.badgeClass}`}>
                          {status.label}
                        </div>
                      );
                    })()}
                  </div>
                </div>

                <LiveCameraCapture
                  label="Foto del vehículo / moto *"
                  helperText="Obligatoria. Fotografía completa donde se vea el vehículo."
                  value={photos.vehicle_photo}
                  onCapture={(url) => setCapturedPhoto('vehicle_photo', url)}
                />

                <LiveCameraCapture
                  label="Tarjeta de Propiedad *"
                  helperText="Obligatoria. Licencia de tránsito donde figure la placa del vehículo."
                  value={photos.property_card}
                  onCapture={(url) => setCapturedPhoto('property_card', url)}
                />

                <LiveCameraCapture
                  label="Selfie sosteniendo tu cédula (Prueba de vida)"
                  helperText="Foto en vivo de tu rostro sosteniendo tu cédula al lado."
                  defaultFacing="user"
                  value={photos.selfie_with_id}
                  onCapture={(url) => setCapturedPhoto('selfie_with_id', url)}
                />
              </div>

              {pendingDriverDocs.length > 0 && (
                <div className="rounded-xl bg-orange-50 border border-orange-200 px-3.5 py-3 text-xs text-orange-900 space-y-1">
                  <div className="font-semibold">
                    Quedarán como pendientes ({pendingDriverDocs.length} de {driverStep3DocTypes.length}):
                  </div>
                  <p className="text-orange-800">
                    {pendingDriverDocs.map((d) => KYC_DOC_LABELS[d]).join(', ')}. Podrás subirlos más adelante desde <strong>Mi Perfil</strong>.
                  </p>
                </div>
              )}
            </div>

            <div
              className={`rounded-2xl border p-4 transition-colors ${
                aceptoTerminos
                  ? 'bg-emerald-50/70 border-emerald-200'
                  : 'bg-[#FFFBEB] border-[#FEF08A]'
              }`}
            >
              <div className="flex items-start gap-2.5">
                <label
                  htmlFor="legal-consent-driver"
                  className="min-w-[44px] min-h-[44px] -m-2 flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <input
                    id="legal-consent-driver"
                    type="checkbox"
                    checked={aceptoTerminos}
                    onChange={(e) => handleToggleLegalConsent(e.target.checked)}
                    className="w-5 h-5 rounded border-slate-300 text-[#111827] focus:ring-[#111827] accent-[#111827] cursor-pointer"
                  />
                </label>
                <div className="text-xs sm:text-[13px] leading-relaxed text-slate-700 pt-0.5">
                  He leído y acepto los{' '}
                  <button
                    type="button"
                    onClick={() => setLegalModalSection('terms')}
                    className="font-bold text-[#111827] underline underline-offset-2 hover:text-black cursor-pointer"
                  >
                    Términos y Condiciones
                  </button>{' '}
                  y autorizo de manera previa, expresa e informada el tratamiento de mis datos
                  personales y biométricos conforme a la{' '}
                  <button
                    type="button"
                    onClick={() => setLegalModalSection('privacy')}
                    className="font-bold text-[#111827] underline underline-offset-2 hover:text-black cursor-pointer"
                  >
                    Política de Privacidad
                  </button>{' '}
                  de Moxi.
                </div>
              </div>
            </div>

            {errorMsg && (
              <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 flex items-start gap-2 text-xs text-red-700 font-semibold">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  setStep(2);
                }}
                className="min-h-[48px] px-4 py-3 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                Atrás
              </button>

              <button
                type="submit"
                disabled={savingAll || submitting || !aceptoTerminos}
                className="flex-1 min-h-[48px] px-6 py-3 rounded-xl bg-[#FACC15] text-[#111827] font-bold text-sm hover:bg-[#EAB308] disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-2 cursor-pointer"
              >
                <ShieldCheck className="w-5 h-5" />
                {savingAll || submitting
                  ? 'Enviando solicitud...'
                  : pendingDriverDocs.length > 0
                  ? 'Finalizar inscripción (con docs pendientes)'
                  : 'Enviar solicitud para aprobación'}
              </button>
            </div>
          </form>
        )}
      </div>

      {plateScannerTarget !== null && (
        <LivePlateCameraModal
          mode="read-fill"
          onClose={() => setPlateScannerTarget(null)}
          onPlateRead={(detectedPlate, imageDataUrl) => {
            if (plateScannerTarget === 'secondary') {
              setSecPlate(normalizePlate(detectedPlate));
              setSecPhotos((prev) => ({ ...prev, plate_photo: imageDataUrl }));
            } else {
              setPlate(normalizePlate(detectedPlate));
              setCapturedPhoto('plate_photo', imageDataUrl);
            }
            setPlateScannerTarget(null);
          }}
        />
      )}

      <LegalTermsModal
        open={legalModalSection !== null}
        focusSection={legalModalSection || 'terms'}
        alreadyAccepted={aceptoTerminos}
        onClose={() => setLegalModalSection(null)}
        onAcceptAndClose={() => {
          if (!aceptoTerminos) {
            handleToggleLegalConsent(true);
          }
          setLegalModalSection(null);
        }}
      />
    </section>
  );
}
