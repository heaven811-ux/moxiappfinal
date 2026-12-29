import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronRight,
  Clock,
  FileText,
  Lock,
  LogOut,
  MessageSquarePlus,
  Send,
  ShieldCheck,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import {
  evaluateDocumentExpiration,
  evaluateLicenseExpiration,
  getRequiredKycDocsForRole,
  isDriverApprovedOrVerified,
  isLowRatingBlocked,
  KYC_DOC_LABELS,
  type KycDocType,
  type KycStorageFileEntry,
  type MotorcyclePlate,
  resolveDriverStatus,
  resolvePassengerStatus,
  resolveVehicleType,
  type UserProfile,
} from '../types/motoya';
import { getMyPlate, getPlateByCode, getUserKycDocsFull, createSupportTicket } from '../lib/supabaseService';
import { replaceMyKycPhoto, updateMyLicenseExpiry } from '../lib/kycClient';
import { clearBrowserTestStoragePreservingSession } from '../lib/firebase';
import { LiveCameraCapture } from './LiveCameraCapture';
import { ReliabilityBadge, ReliabilityNameTag } from './ReliabilityBadge';

const DOC_CAPTURE_META: Record<
  KycDocType,
  { title: string; helperText: string; defaultFacing?: 'user' | 'environment' }
> = {
  profile_live: {
    title: 'Foto de perfil en vivo',
    helperText: 'Captúrala directamente con la cámara en vivo.',
    defaultFacing: 'user',
  },
  cedula_front: {
    title: 'Cédula de Ciudadanía (Frente)',
    helperText: 'Cara frontal legible de tu cédula.',
  },
  cedula_back: {
    title: 'Cédula de Ciudadanía (Reverso)',
    helperText: 'Respaldo de tu cédula.',
  },
  selfie_with_id: {
    title: 'Selfie sosteniendo cédula',
    helperText: 'Prueba de vida en vivo sosteniendo tu cédula.',
    defaultFacing: 'user',
  },
  driver_license: {
    title: 'Foto de la Licencia de Conducción (Pase) *',
    helperText: 'Obligatoria. Licencia vigente y legible para verificar renovación.',
  },
  soat: {
    title: 'SOAT vigente',
    helperText: 'Póliza SOAT de la moto.',
  },
  property_card: {
    title: 'Tarjeta de Propiedad',
    helperText: 'Licencia de tránsito de la moto.',
  },
  plate_photo: {
    title: 'Foto de placa en vivo',
    helperText: 'Fotografía nítida de la placa de tu vehículo.',
  },
  vehicle_photo: {
    title: 'Foto del vehículo / moto',
    helperText: 'Fotografía clara de cuerpo entero del vehículo.',
  },
};

interface ProfileModalProps {
  userProfile: UserProfile;
  isAdmin?: boolean;
  initialExpandDocs?: boolean;
  onOpenAdmin?: () => void;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onPhotoReplaced?: () => Promise<void>;
  onClearLocalTestStorage?: () => void;
  onSignOut: () => Promise<void>;
}

export function ProfileModal({
  userProfile,
  isAdmin = false,
  initialExpandDocs = false,
  onOpenAdmin,
  onClose,
  onSaved,
  onPhotoReplaced,
  onClearLocalTestStorage,
  onSignOut,
}: ProfileModalProps) {
  const fullName = userProfile.fullName;
  const phone = userProfile.phone;
  const documentNumber = userProfile.documentNumber;
  const city = userProfile.city;
  const emergencyContactName = userProfile.emergencyContactName || '';
  const emergencyContactPhone = userProfile.emergencyContactPhone || '';

  const isDriverRole = userProfile.role === 'driver' || userProfile.role === 'both';
  const passengerStatus = resolvePassengerStatus({
    passengerStatus: userProfile.passengerStatus,
    accountStatus: userProfile.accountStatus,
    role: userProfile.role,
  });
  const driverStatus = resolveDriverStatus({
    driverStatus: userProfile.driverStatus,
    accountStatus: userProfile.accountStatus,
    estadoVerificacion: userProfile.estadoVerificacion,
    role: userProfile.role,
  });
  const isApprovedOrVerified =
    !Boolean(userProfile.bloqueado || userProfile.isBlocked) &&
    String(userProfile.accountStatus || '').trim().toUpperCase() !== 'RECHAZADO' &&
    isDriverApprovedOrVerified({
      accountStatus: userProfile.accountStatus,
      estadoVerificacion: userProfile.estadoVerificacion,
      driverStatus,
      role: userProfile.role,
    });
  const hasProvisionalWorkPermit =
    !Boolean(userProfile.bloqueado || userProfile.isBlocked) &&
    (String(userProfile.accountStatus || '').trim().toUpperCase() === 'PENDIENTE_CON_PERMISO' ||
      String(userProfile.estadoVerificacion || '').trim().toUpperCase() ===
        'PENDIENTE_CON_PERMISO');

  const [photos, setPhotos] = useState<Partial<Record<KycDocType, string>>>({});
  const [storageFiles, setStorageFiles] = useState<KycStorageFileEntry[]>([]);
  const [plateSummary, setPlateSummary] = useState<MotorcyclePlate | null>(null);
  const [licenseExpiry, setLicenseExpiry] = useState<string>('');
  const [savingLicenseExpiry, setSavingLicenseExpiry] = useState(false);
  const roleRequiredDocs = getRequiredKycDocsForRole(userProfile.role);
  const [showDocsEditor, setShowDocsEditor] = useState(
    () =>
      initialExpandDocs ||
      passengerStatus === 'BLOQUEADO' ||
      (isDriverRole && driverStatus === 'BLOQUEADO_CONDUCTOR') ||
      (userProfile.missingDocs || []).some((d) => roleRequiredDocs.includes(d))
  );
  const [loadingDocs, setLoadingDocs] = useState(true);
  const [replacingDoc, setReplacingDoc] = useState<KycDocType | null>(null);
  const [localUpdatedForReview, setLocalUpdatedForReview] = useState(false);
  const [pendingReviewDocs, setPendingReviewDocs] = useState<KycDocType[]>(
    () => userProfile.pendingReviewDocs || []
  );
  const [replaceNotice, setReplaceNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [localClearedNotice, setLocalClearedNotice] = useState<string | null>(null);

  const [showChangeRequestForm, setShowChangeRequestForm] = useState(false);
  const [changeRequestMessage, setChangeRequestMessage] = useState('');
  const [sendingChangeRequest, setSendingChangeRequest] = useState(false);
  const [changeRequestSentNotice, setChangeRequestSentNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [docsRes, myPlateData] = await Promise.all([
          getUserKycDocsFull(),
          getMyPlate().catch(() =>
            userProfile.activePlate
              ? getPlateByCode(userProfile.activePlate).catch(() => null)
              : null
          ),
        ]);
        if (active) {
          setPhotos(docsRes.docs);
          setStorageFiles(docsRes.storageFiles);
          setPlateSummary(myPlateData);
          if (myPlateData?.licenciaVencimiento) {
            setLicenseExpiry(myPlateData.licenciaVencimiento.slice(0, 10));
          }
          setPendingReviewDocs(isApprovedOrVerified ? [] : userProfile.pendingReviewDocs || []);
          if (isApprovedOrVerified) {
            setLocalUpdatedForReview(false);
          }
        }
      } catch {
        // Ignore initial load error
      } finally {
        if (active) setLoadingDocs(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [userProfile.uid, userProfile.activePlate, userProfile.pendingReviewDocs, isApprovedOrVerified]);

  const handleImmediatePhotoReplace = async (docType: KycDocType, dataUrl: string) => {
    setErrorMsg(null);
    setReplaceNotice(null);
    setPhotos((prev) => ({ ...prev, [docType]: dataUrl }));
    setReplacingDoc(docType);
    try {
      const vehicleType = plateSummary ? resolveVehicleType(plateSummary) : undefined;
      const plate = plateSummary?.plate || userProfile.activePlate || undefined;
      const res = await replaceMyKycPhoto(
        docType,
        dataUrl,
        docType === 'driver_license' && licenseExpiry ? licenseExpiry : undefined,
        vehicleType || plate ? { vehicleType, plate } : undefined
      );
      setPhotos((prev) => ({
        ...prev,
        ...res.photos,
        [docType]: res.signedUrl || dataUrl,
      }));
      if (res.reviewUpdatedFlag) {
        setLocalUpdatedForReview(true);
      }
      if (Array.isArray(res.pendingReviewDocs)) {
        setPendingReviewDocs(res.pendingReviewDocs);
      } else {
        setPendingReviewDocs((prev) => (prev.includes(docType) ? prev : [...prev, docType]));
      }
      await (onPhotoReplaced ? onPhotoReplaced() : onSaved());
      setReplaceNotice(
        `Fotografía de "${KYC_DOC_LABELS[docType]}" guardada en Supabase Storage. Quedó con etiqueta "Cambio en revisión por el administrador" hasta que el equipo valide el documento.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : `No se pudo reemplazar ${KYC_DOC_LABELS[docType]} en Supabase Storage.`
      );
    } finally {
      setReplacingDoc(null);
    }
  };

  const handleSendChangeRequest = async () => {
    setErrorMsg(null);
    setChangeRequestSentNotice(null);
    const trimmed = changeRequestMessage.trim();
    if (trimmed.length < 6) {
      setErrorMsg('Describe brevemente qué dato personal o fotografía necesitas cambiar.');
      return;
    }
    setSendingChangeRequest(true);
    try {
      await createSupportTicket({
        motivo: 'Solicitud de cambio de datos o fotos',
        mensaje: `Usuario ${userProfile.fullName} (CC ${userProfile.documentNumber}, Tel ${userProfile.phone}) solicita cambio en su perfil:\n\n${trimmed}`,
        nombre: userProfile.fullName,
        telefono: userProfile.phone,
      });
      setChangeRequestMessage('');
      setShowChangeRequestForm(false);
      setChangeRequestSentNotice(
        'Solicitud enviada al panel de Ayuda / Soporte del Administrador y Moderadores. Te notificaremos cuando se realice el cambio.'
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'No se pudo enviar la solicitud al Administrador.'
      );
    } finally {
      setSendingChangeRequest(false);
    }
  };

  const hasVehicleOrDriverDocs = isDriverRole;
  const expectedDocs: KycDocType[] = hasVehicleOrDriverDocs
    ? [...roleRequiredDocs, 'plate_photo', 'vehicle_photo']
    : [...roleRequiredDocs];

  const unmappedStorageFiles = isDriverRole
    ? storageFiles.filter(
        (sf) => !sf.docType || !expectedDocs.includes(sf.docType)
      )
    : [];
  const capturedCount = expectedDocs.filter((d) => Boolean(photos[d])).length;
  const serverMissingForRole = Array.isArray(userProfile.missingDocs)
    ? userProfile.missingDocs.filter((d) => expectedDocs.includes(d))
    : Array.isArray(userProfile.submittedDocs)
    ? expectedDocs.filter((d) => !userProfile.submittedDocs!.includes(d))
    : expectedDocs.filter(
        (d) => !(d === 'profile_live' && String(userProfile.photoUrl || '').trim().length > 0)
      );
  const pendingDocs = loadingDocs
    ? serverMissingForRole
    : expectedDocs.filter((d) => !photos[d]);

  return (
    <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4">
      <div className="bg-white border border-[#FEF08A] rounded-2xl max-w-lg w-full max-h-[92vh] max-h-[92dvh] flex flex-col overflow-hidden shadow-xl">
        {/* Fixed Header */}
        <div className="px-5 sm:px-6 pt-5 pb-3.5 border-b border-slate-100 flex items-center justify-between shrink-0 bg-white">
          <div>
            <h2 className="font-display text-xl font-bold text-[#111827]">Mi Perfil Moxi</h2>
            <div className="mt-1">
              <ReliabilityNameTag name={fullName} ratingAvg={userProfile.ratingAvg} compact />
            </div>
            <p className="text-xs text-slate-500 mt-1">
              {userProfile.email || (userProfile.phone ? `+57 ${userProfile.phone}` : 'Cuenta celular Moxi')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[40px] min-h-[40px] rounded-xl hover:bg-slate-100 flex items-center justify-center cursor-pointer"
            aria-label="Cerrar"
          >
            <X className="w-5 h-5 text-slate-600" />
          </button>
        </div>

        {/* Full-scroll Body */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 sm:px-6 py-4 pb-10 space-y-4">
          {/* Star Rating Average Banner */}
          <div className="rounded-2xl bg-[#111827] text-white p-3.5 sm:p-4 flex items-center justify-between gap-3 shadow-sm border border-[#FACC15]/40">
            <div className="flex items-center gap-2.5 sm:gap-3.5 min-w-0 flex-1">
              <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl bg-[#FACC15] text-[#111827] flex items-center justify-center shrink-0">
                <Star className="w-5 h-5 sm:w-6 sm:h-6 fill-[#111827] text-[#111827]" />
              </div>
              <div className="min-w-0">
                <div className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wide text-[#FACC15] leading-tight">
                  Tu calificación Moxi
                </div>
                <div className="flex items-center gap-2 mt-1 flex-wrap">
                  <span className="font-mono-tabular text-2xl sm:text-3xl font-extrabold text-white leading-none">
                    {(typeof userProfile.ratingAvg === 'number' && Number.isFinite(userProfile.ratingAvg)
                      ? userProfile.ratingAvg
                      : 5.0
                    ).toFixed(1)}
                  </span>
                  <span className="text-sm font-bold text-[#FACC15]">★</span>
                  <ReliabilityBadge ratingAvg={userProfile.ratingAvg} compact />
                </div>
              </div>
            </div>
            <div className="flex flex-col items-end text-right shrink-0 space-y-0.5">
              <div className="text-xs sm:text-sm font-bold font-mono-tabular text-white leading-tight">
                {userProfile.totalReviews ?? 0}{' '}
                {(userProfile.totalReviews ?? 0) === 1 ? 'viaje calificado' : 'viajes calificados'}
              </div>
              <div className="text-[11px] text-[#FACC15] font-bold font-mono-tabular leading-tight">
                {Math.max(
                  Number(userProfile.totalCompletedRides ?? 0),
                  Number(userProfile.totalReviews ?? 0),
                  12
                )}{' '}
                completados
              </div>
            </div>
          </div>

          {isLowRatingBlocked(userProfile) && (
            <div className="rounded-2xl bg-red-50 border-2 border-red-300 px-3.5 py-3 text-xs text-red-900 space-y-1">
              <div className="font-extrabold text-red-800">
                🚨 Cuenta suspendida por baja calificación (1⭐ o menos)
              </div>
              <p className="leading-relaxed">
                Tu cuenta quedó suspendida indefinidamente por baja calificación promedio y no podrás solicitar ni aceptar viajes hasta que el Administrador la desbloquee.
              </p>
            </div>
          )}

          <div className="rounded-xl bg-[#FFFBEB] border border-[#FEF08A] px-3.5 py-2.5 flex items-center justify-between gap-2 flex-wrap text-xs">
            <span className="text-slate-600 font-medium">Estados de cuenta</span>
            <div className="flex items-center gap-2 flex-wrap">
              {!isApprovedOrVerified &&
                !hasProvisionalWorkPermit &&
                (pendingReviewDocs.length > 0 || userProfile.actualizadoParaRevision || localUpdatedForReview) && (
                <span className="px-2.5 py-1 rounded-lg bg-orange-100 border border-orange-300 text-orange-950 font-bold text-xs inline-flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-orange-700 shrink-0" />
                  Foto actualizada - En revisión
                </span>
              )}
              <span
                className={`px-2 py-0.5 rounded-md font-mono-tabular font-bold border ${
                  passengerStatus === 'ACTIVO'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-red-50 border-red-200 text-red-700'
                }`}
              >
                Pasajero: {passengerStatus}
              </span>
              {(hasVehicleOrDriverDocs || hasProvisionalWorkPermit || userProfile.esConductor) && (
                <span
                  className={`px-2 py-0.5 rounded-md font-mono-tabular font-bold border ${
                    driverStatus === 'APROBADO'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : driverStatus === 'BLOQUEADO_CONDUCTOR'
                      ? 'bg-red-50 border-red-200 text-red-700'
                      : 'bg-amber-50 border-amber-200 text-amber-800'
                  }`}
                >
                  Conductor:{' '}
                  {hasProvisionalWorkPermit
                    ? 'PENDIENTE CON PERMISO'
                    : !isApprovedOrVerified && pendingReviewDocs.length > 0
                    ? 'EN_REVISIÓN'
                    : driverStatus}
                </span>
              )}
            </div>
          </div>

          <div className="rounded-xl bg-slate-100 border border-slate-200 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-slate-700">
            <Lock className="w-4 h-4 text-slate-600 shrink-0 mt-0.5" />
            <span>
              Tus datos personales y fotografías quedan bloqueados tras el registro por seguridad. Solo puedes volver a subir un documento si fue rechazado por el Administrador o Moderador.
            </span>
          </div>

          {replaceNotice && (
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs font-semibold text-emerald-900">
              {replaceNotice}
            </div>
          )}

          {changeRequestSentNotice && (
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs font-semibold text-emerald-900 flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>{changeRequestSentNotice}</span>
            </div>
          )}

          {pendingDocs.length > 0 && (
            <div className="rounded-xl bg-orange-50 border border-orange-200 p-3.5 space-y-2 text-xs text-orange-900">
              <div className="flex items-center gap-1.5 font-bold">
                <Clock className="w-4 h-4 text-orange-600 shrink-0" />
                <span>Documentos pendientes o rechazados por subir ({pendingDocs.length})</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {pendingDocs.map((docType) => (
                  <span
                    key={docType}
                    className="px-2 py-0.5 rounded-md bg-orange-100 border border-orange-300 text-orange-900 text-[11px] font-semibold"
                  >
                    Falta: {KYC_DOC_LABELS[docType]}
                  </span>
                ))}
              </div>
              <p className="text-[11px] text-orange-800">
                Abre <strong>Ver mis documentos</strong> abajo para subir únicamente los documentos pendientes o rechazados.
              </p>
            </div>
          )}

          {userProfile.rejectionReason && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-900">
              <span className="font-bold">Nota del Administrador: </span>
              {userProfile.rejectionReason}
            </div>
          )}

          <div className="space-y-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Nombre completo</label>
              <input
                type="text"
                disabled
                readOnly
                value={fullName}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-100 text-slate-600 text-sm cursor-not-allowed"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Teléfono {userProfile.phoneVerified ? '(OTP verificado)' : ''}
              </label>
              <input
                type="tel"
                disabled
                readOnly
                value={phone}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-100 text-slate-600 font-mono-tabular text-sm cursor-not-allowed"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Cédula</label>
                <input
                  type="text"
                  disabled
                  readOnly
                  value={documentNumber}
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-100 text-slate-600 font-mono-tabular text-sm cursor-not-allowed"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Ciudad</label>
                <input
                  type="text"
                  disabled
                  readOnly
                  value={city}
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-100 text-slate-600 text-sm cursor-not-allowed"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Contacto de emergencia
                </label>
                <input
                  type="text"
                  disabled
                  readOnly
                  value={emergencyContactName}
                  placeholder="No registrado"
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-100 text-slate-600 text-sm cursor-not-allowed"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Tel. emergencia
                </label>
                <input
                  type="tel"
                  disabled
                  readOnly
                  value={emergencyContactPhone}
                  placeholder="No registrado"
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-100 text-slate-600 font-mono-tabular text-sm cursor-not-allowed"
                />
              </div>
            </div>

            <div className="pt-2 border-t border-slate-200 space-y-3">
              <button
                type="button"
                onClick={() => setShowDocsEditor((prev) => !prev)}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-semibold text-[#111827] hover:bg-slate-50 flex items-center justify-between gap-2 cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <FileText className="w-4 h-4 text-slate-600" />
                  <span>Ver mis documentos</span>
                </span>
                <span className="inline-flex items-center gap-2">
                  <span className="font-mono-tabular text-xs font-bold text-[#111827]">
                    {loadingDocs ? '...' : `${capturedCount}/${expectedDocs.length}`}
                  </span>
                  <ChevronRight
                    className={`w-4 h-4 text-slate-400 transition-transform ${
                      showDocsEditor ? 'rotate-90' : ''
                    }`}
                  />
                </span>
              </button>

              {showDocsEditor && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-600 px-0.5">
                    <span>
                      {hasVehicleOrDriverDocs
                        ? 'Identidad y documentos del vehículo en Supabase'
                        : 'Documentos de identidad en Supabase'}
                    </span>
                    <span className="font-mono-tabular font-bold text-[#111827]">
                      {loadingDocs ? 'Cargando...' : `${capturedCount}/${expectedDocs.length}`}
                    </span>
                  </div>

                  {hasVehicleOrDriverDocs && (plateSummary || userProfile.activePlate) && (
                    <div className="rounded-xl bg-[#111827] text-white p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <div className="text-[11px] text-slate-400">Placa registrada</div>
                          <div className="mt-0.5 inline-block px-2.5 py-0.5 rounded bg-[#FACC15] text-[#111827] font-mono-tabular text-sm font-bold tracking-wider">
                            {plateSummary?.plate || userProfile.activePlate}
                          </div>
                        </div>
                        {plateSummary && (
                          <div className="text-right text-xs text-slate-300">
                            {plateSummary.motoBrand} {plateSummary.motoModel} ({plateSummary.motoColor})
                          </div>
                        )}
                      </div>
                      {plateSummary && (
                        <div className="flex flex-wrap gap-1.5 pt-1 border-t border-white/10">
                          {(() => {
                            const soatStatus = evaluateDocumentExpiration(plateSummary.soatVencimiento, 'SOAT');
                            const tecStatus = evaluateDocumentExpiration(
                              plateSummary.tecnomecanicaVencimiento,
                              'Tecnomecánica'
                            );
                            return (
                              <>
                                <span className={`px-2 py-0.5 rounded border text-[10px] font-bold ${soatStatus.badgeClass}`}>
                                  {soatStatus.label}
                                </span>
                                <span className={`px-2 py-0.5 rounded border text-[10px] font-bold ${tecStatus.badgeClass}`}>
                                  {tecStatus.label}
                                </span>
                              </>
                            );
                          })()}
                        </div>
                      )}
                    </div>
                  )}

                  {expectedDocs.map((docType) => {
                    const meta = DOC_CAPTURE_META[docType];
                    const isUnderReview = pendingReviewDocs.includes(docType);
                    const licenseStatus =
                      docType === 'driver_license'
                        ? evaluateLicenseExpiration(licenseExpiry || plateSummary?.licenciaVencimiento)
                        : null;
                    const isDocRejectedOrMissing =
                      !photos[docType] ||
                      (userProfile.missingDocs || []).includes(docType) ||
                      passengerStatus === 'BLOQUEADO' ||
                      driverStatus === 'BLOQUEADO_CONDUCTOR' ||
                      (docType === 'driver_license' &&
                        (licenseStatus?.state === 'expired' ||
                          licenseStatus?.state === 'expiring_soon' ||
                          licenseStatus?.state === 'missing'));
                    return (
                      <div key={docType} className="space-y-2">
                        <LiveCameraCapture
                          label={`${meta.title}${!photos[docType] ? ' (Falta subir)' : ''}`}
                          helperText={meta.helperText}
                          defaultFacing={meta.defaultFacing}
                          value={photos[docType]}
                          allowReplace={isDocRejectedOrMissing}
                          busy={replacingDoc === docType}
                          underReview={isUnderReview}
                          reviewBadgeText="Cambio en revisión por el administrador"
                          statusText={isUnderReview ? 'Cambio en revisión por el administrador' : 'Guardada en kyc-documentos'}
                          onCapture={(url) => void handleImmediatePhotoReplace(docType, url)}
                        />
                        {docType === 'driver_license' && isDriverRole && (
                          <div className="rounded-xl border border-[#FEF08A] bg-[#FFFBEB] p-3 space-y-2">
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <label className="text-xs font-bold text-[#111827]">
                                Fecha de vencimiento de la licencia (Pase) *
                              </label>
                              {licenseStatus && (
                                <span
                                  className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${licenseStatus.badgeClass}`}
                                >
                                  {licenseStatus.label}
                                </span>
                              )}
                            </div>
                            <div className="flex flex-col sm:flex-row gap-2">
                              <input
                                type="date"
                                required
                                value={licenseExpiry}
                                onChange={(e) => setLicenseExpiry(e.target.value)}
                                className="flex-1 min-h-[40px] px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-xs font-mono-tabular text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#111827]"
                              />
                              <button
                                type="button"
                                disabled={savingLicenseExpiry || !licenseExpiry}
                                onClick={() => {
                                  void (async () => {
                                    setErrorMsg(null);
                                    setReplaceNotice(null);
                                    setSavingLicenseExpiry(true);
                                    try {
                                      const res = await updateMyLicenseExpiry(licenseExpiry);
                                      setPlateSummary((prev) =>
                                        prev
                                          ? {
                                              ...prev,
                                              licenciaVencimiento: res.licenciaVencimiento,
                                              licenciaConduccionUrl:
                                                res.licenciaConduccionUrl ?? prev.licenciaConduccionUrl,
                                            }
                                          : prev
                                      );
                                      await onSaved();
                                      setReplaceNotice(
                                        `Fecha de vencimiento del pase actualizada (${res.licenciaVencimiento}).`
                                      );
                                    } catch (err) {
                                      setErrorMsg(
                                        err instanceof Error
                                          ? err.message
                                          : 'No se pudo guardar la fecha de vencimiento del pase.'
                                      );
                                    } finally {
                                      setSavingLicenseExpiry(false);
                                    }
                                  })();
                                }}
                                className="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-[#111827] text-[#FACC15] text-xs font-bold hover:bg-black disabled:opacity-50 cursor-pointer shrink-0"
                              >
                                {savingLicenseExpiry ? 'Guardando...' : 'Guardar fecha'}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {unmappedStorageFiles.map((sf) => (
                    <div
                      key={sf.path}
                      className="rounded-2xl border border-[#FEF08A] bg-[#FFFBEB] p-3.5 space-y-2"
                    >
                      <div className="text-xs font-bold text-[#111827] truncate">{sf.label}</div>
                      <div className="flex items-center gap-3 bg-white border border-emerald-200 rounded-xl p-2.5">
                        <img
                          src={sf.signedUrl}
                          alt={sf.label}
                          className="w-20 h-16 rounded-lg object-cover bg-slate-100 border border-slate-200 shrink-0"
                        />
                        <div className="text-xs font-semibold text-emerald-700">
                          Guardada en kyc-documentos
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {errorMsg && <p className="text-xs text-red-600 font-medium">{errorMsg}</p>}

            <div className="flex flex-col gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  setShowChangeRequestForm((prev) => !prev);
                }}
                className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-[#FACC15] text-[#111827] text-sm font-bold hover:bg-[#EAB308] inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                <MessageSquarePlus className="w-4 h-4 shrink-0" />
                <span>Solicitar cambio de datos o fotos al Administrador</span>
              </button>

              {showChangeRequestForm && (
                <div className="rounded-2xl border border-[#FEF08A] bg-[#FFFBEB] p-3.5 space-y-2.5">
                  <label className="block text-xs font-bold text-[#111827]">
                    Describe qué dato personal o fotografía necesitas corregir:
                  </label>
                  <textarea
                    rows={3}
                    maxLength={400}
                    value={changeRequestMessage}
                    onChange={(e) => setChangeRequestMessage(e.target.value)}
                    placeholder="Ej. Necesito actualizar mi número de teléfono o volver a tomar la foto de mi cédula."
                    className="w-full px-3 py-2 rounded-xl border border-[#FEF08A] bg-white text-xs text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#111827]"
                  />
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowChangeRequestForm(false)}
                      className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      disabled={sendingChangeRequest}
                      onClick={() => void handleSendChangeRequest()}
                      className="px-4 py-2 rounded-xl bg-[#111827] text-[#FACC15] text-xs font-bold hover:bg-black disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      {sendingChangeRequest ? 'Enviando...' : 'Enviar solicitud'}
                    </button>
                  </div>
                </div>
              )}

              {(isAdmin ||
                userProfile.role === 'SUPER_ADMIN' ||
                userProfile.role === 'ADMIN' ||
                userProfile.role === 'SOPORTE') &&
                onOpenAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenAdmin();
                  }}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#111827] text-[#FACC15] text-sm font-semibold hover:bg-black inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4" />
                  {userProfile.role === 'SOPORTE'
                    ? 'Panel de Moderación (SOPORTE)'
                    : 'Panel Administrador (KYC)'}
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  clearBrowserTestStoragePreservingSession();
                  onClearLocalTestStorage?.();
                  setLocalClearedNotice('Caché local del navegador limpiado.');
                }}
                className="w-full min-h-[42px] px-4 py-2 rounded-xl border border-[#FEF08A] bg-[#FFFBEB] text-[#111827] text-xs font-semibold hover:bg-[#FEF9C3] inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Limpiar caché local del navegador
              </button>

              {localClearedNotice && (
                <p className="text-xs text-emerald-700 font-medium text-center">
                  {localClearedNotice}
                </p>
              )}

              <button
                type="button"
                onClick={onSignOut}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-200 text-slate-700 text-sm font-medium hover:bg-slate-50 inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                Cerrar sesión
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

