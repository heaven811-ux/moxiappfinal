import React, { useEffect, useState } from 'react';
import {
  Bike,
  Camera,
  Car,
  CheckCircle2,
  Clock,
  Eye,
  Save,
  Upload,
  XCircle,
} from 'lucide-react';
import {
  evaluateDocumentExpiration,
  evaluateLicenseExpiration,
  isDriverRoleOrProfile,
  KYC_DOC_LABELS,
  type KycDocType,
  type KycStorageFileEntry,
  type VehicleDossierRecord,
  type VehicleType,
} from '../types/motoya';
import type { KycApplicationRecord } from '../lib/kycClient';

const VEHICLE_DOSSIER_DOC_ORDER: readonly (keyof VehicleDossierRecord['docs'])[] = [
  'vehicle_photo',
  'plate_photo',
  'property_card',
  'soat',
  'driver_license',
];

const IDENTITY_DOC_ORDER: readonly KycDocType[] = [
  'profile_live',
  'cedula_front',
  'cedula_back',
  'selfie_with_id',
];

const VEHICLE_TYPE_LABELS: Record<VehicleType, string> = {
  moto: 'Moto',
  carro: 'Carro',
  taxi: 'Taxi',
};

interface VehicleDraftState {
  plate: string;
  motoBrand: string;
  motoModel: string;
  motoColor: string;
  soatVencimiento: string;
  tecnomecanicaVencimiento: string;
  licenciaVencimiento: string;
}

interface AdminVehicleDossiersSectionProps {
  app: KycApplicationRecord;
  vehicles: VehicleDossierRecord[];
  photosMap: Partial<Record<KycDocType, string>>;
  extraStorageFiles: KycStorageFileEntry[];
  loadingPhotos: boolean;
  canManage: boolean;
  reasonSource: 'kyc' | 'users';
  approvingPhotoKey: string | null;
  deletingPhotoKey: string | null;
  confirmDeletePhotoKey: string | null;
  compressImageFile: (file: File) => Promise<string>;
  onSaveVehicleDossier: (
    uid: string,
    originalPlate: string,
    payload: {
      plate: string;
      vehicleType: VehicleType;
      motoBrand: string;
      motoModel: string;
      motoColor: string;
      soatVencimiento: string | null;
      tecnomecanicaVencimiento: string | null;
      licenciaVencimiento: string | null;
    }
  ) => Promise<void>;
  onUploadVehicleDocPhoto: (
    uid: string,
    vehicle: VehicleDossierRecord,
    docType: KycDocType,
    dataUrl: string
  ) => Promise<void>;
  onApprovePhoto: (target: {
    key: string;
    uid: string;
    docType?: KycDocType | null;
    storagePath?: string | null;
    vehicleType?: VehicleType | null;
    plate?: string | null;
    label: string;
    userName: string;
  }) => Promise<void>;
  onRequestDeletePhoto: (target: {
    key: string;
    uid: string;
    docType?: KycDocType | null;
    storagePath?: string | null;
    vehicleType?: VehicleType | null;
    plate?: string | null;
    label: string;
    reasonSource: 'kyc' | 'users';
    userName: string;
  }) => void;
  onCancelDeletePhoto: () => void;
  onConfirmDeletePhoto: (target: {
    key: string;
    uid: string;
    docType?: KycDocType | null;
    storagePath?: string | null;
    vehicleType?: VehicleType | null;
    plate?: string | null;
    label: string;
    reasonSource: 'kyc' | 'users';
    userName: string;
  }) => Promise<void>;
  onOpenLightbox: (target: {
    uid: string;
    docType?: KycDocType | null;
    storagePath?: string | null;
    vehicleType?: VehicleType | null;
    plate?: string | null;
    label: string;
    src: string;
    reasonSource: 'kyc' | 'users';
    userName: string;
    canManage: boolean;
  }) => void;
}

function buildDraftFromVehicle(veh: VehicleDossierRecord): VehicleDraftState {
  return {
    plate: veh.plate || '',
    motoBrand: veh.motoBrand || '',
    motoModel: veh.motoModel || '',
    motoColor: veh.motoColor || '',
    soatVencimiento: veh.soatVencimiento ? veh.soatVencimiento.slice(0, 10) : '',
    tecnomecanicaVencimiento: veh.tecnomecanicaVencimiento
      ? veh.tecnomecanicaVencimiento.slice(0, 10)
      : '',
    licenciaVencimiento: veh.licenciaVencimiento ? veh.licenciaVencimiento.slice(0, 10) : '',
  };
}

export function AdminVehicleDossiersSection({
  app,
  vehicles,
  photosMap,
  extraStorageFiles,
  loadingPhotos,
  canManage,
  reasonSource,
  approvingPhotoKey,
  deletingPhotoKey,
  confirmDeletePhotoKey,
  compressImageFile,
  onSaveVehicleDossier,
  onUploadVehicleDocPhoto,
  onApprovePhoto,
  onRequestDeletePhoto,
  onCancelDeletePhoto,
  onConfirmDeletePhoto,
  onOpenLightbox,
}: AdminVehicleDossiersSectionProps) {
  const isDriver = isDriverRoleOrProfile({
    role: app.role,
    es_conductor: app.es_conductor,
    vehicles,
  });
  const [drafts, setDrafts] = useState<Record<string, VehicleDraftState>>({});
  const [savingPlateKey, setSavingPlateKey] = useState<string | null>(null);
  const [uploadingDocKey, setUploadingDocKey] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    const next: Record<string, VehicleDraftState> = {};
    for (const v of vehicles) {
      next[v.plate] = buildDraftFromVehicle(v);
    }
    setDrafts(next);
  }, [vehicles]);

  const identityLoaded = IDENTITY_DOC_ORDER.filter((docType) => Boolean(photosMap[docType]));
  const identityMissing = IDENTITY_DOC_ORDER.filter(
    (docType) =>
      !photosMap[docType] &&
      (docType === 'profile_live' || docType === 'cedula_front' || (isDriver && docType === 'selfie_with_id'))
  );

  // Any remaining storage files outside known vehicle folders/identity paths
  const knownVehiclePaths = new Set<string>();
  for (const v of vehicles) {
    if (v.docPaths) {
      for (const p of Object.values(v.docPaths)) {
        if (p) knownVehiclePaths.add(p);
      }
    }
  }
  const unmappedStorageFiles = extraStorageFiles.filter((sf) => {
    if (knownVehiclePaths.has(sf.path)) return false;
    if (sf.docType && IDENTITY_DOC_ORDER.includes(sf.docType) && photosMap[sf.docType]) {
      return false;
    }
    if (isDriver && sf.docType && VEHICLE_DOSSIER_DOC_ORDER.includes(sf.docType as keyof VehicleDossierRecord['docs'])) {
      // Skip legacy root vehicle files if already covered by vehicle dossiers
      if (vehicles.some((v) => v.docs[sf.docType as keyof VehicleDossierRecord['docs']])) {
        return false;
      }
    }
    return true;
  });

  if (loadingPhotos) {
    return (
      <div className="py-6 text-center text-xs text-slate-500">
        Cargando expedientes y fotografías privadas desde kyc-documentos...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {localError && (
        <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs font-semibold text-red-800">
          {localError}
        </div>
      )}

      {/* Identity Documents Section (Strictly user-scoped) */}
      <div className="space-y-2.5">
        <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600">
          Documentos de identidad ({identityLoaded.length})
        </h4>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {identityLoaded.map((docType) => {
            const src = photosMap[docType]!;
            const label = KYC_DOC_LABELS[docType] || docType;
            const matchedStoragePath =
              extraStorageFiles.find((sf) => sf.docType === docType)?.path || null;
            const cardKey = `${reasonSource}:${app.uid}:id:${docType}`;
            const isConfirming = confirmDeletePhotoKey === cardKey;
            const isDeleting = deletingPhotoKey === cardKey;
            const isApproving = approvingPhotoKey === cardKey;
            const isUnderReview = Boolean(app.pending_review_docs?.includes(docType));
            return (
              <div
                key={docType}
                className={`rounded-xl border overflow-hidden flex flex-col ${
                  isUnderReview
                    ? 'border-orange-300 bg-orange-50/40 shadow-sm ring-1 ring-orange-200'
                    : 'border-emerald-200 bg-[#F8F9FB]'
                }`}
              >
                <div
                  className={`px-3 py-2 border-b text-[11px] font-semibold truncate flex items-center justify-between gap-1.5 ${
                    isUnderReview
                      ? 'border-orange-300 bg-orange-100 text-orange-950'
                      : 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                  }`}
                >
                  <div className="flex items-center gap-1.5 truncate">
                    {isUnderReview ? (
                      <Clock className="w-3.5 h-3.5 text-orange-700 shrink-0" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    )}
                    <span className="truncate">{label}</span>
                  </div>
                  {isUnderReview && (
                    <span className="text-[10px] uppercase font-bold text-orange-900 bg-orange-200/80 px-1.5 py-0.5 rounded border border-orange-300 shrink-0">
                      Revisar
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onOpenLightbox({
                      uid: app.uid,
                      docType,
                      storagePath: matchedStoragePath,
                      label,
                      src,
                      reasonSource,
                      userName: app.full_name,
                      canManage,
                    })
                  }
                  className="relative group h-40 bg-black cursor-pointer overflow-hidden"
                >
                  <img
                    src={src}
                    alt={label}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                  />
                  <span className="absolute bottom-2 right-2 px-2 py-1 rounded-lg bg-black/70 text-white text-[11px] font-medium inline-flex items-center gap-1">
                    <Eye className="w-3 h-3" />
                    Ampliar
                  </span>
                </button>
                <div className="p-2 border-t border-slate-200 bg-white">
                  {!canManage ? (
                    <div className="py-1.5 text-center text-[11px] font-semibold text-slate-500">
                      Solo lectura (cuenta protegida)
                    </div>
                  ) : isConfirming ? (
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-semibold text-red-800 leading-tight">
                        ¿Negar y eliminar foto para re-subida en vivo?
                      </p>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={onCancelDeletePhoto}
                          className="flex-1 min-h-[32px] px-2 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() =>
                            void onConfirmDeletePhoto({
                              key: cardKey,
                              uid: app.uid,
                              docType,
                              storagePath: matchedStoragePath,
                              label,
                              reasonSource,
                              userName: app.full_name,
                            })
                          }
                          className="flex-1 min-h-[32px] px-2 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                        >
                          {isDeleting ? 'Borrando...' : 'Sí, negar foto'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <button
                        type="button"
                        disabled={isApproving || isDeleting || deletingPhotoKey !== null}
                        onClick={() =>
                          void onApprovePhoto({
                            key: cardKey,
                            uid: app.uid,
                            docType,
                            storagePath: matchedStoragePath,
                            label,
                            userName: app.full_name,
                          })
                        }
                        className="w-full min-h-[32px] px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        {isApproving ? 'Aprobando...' : 'Aprobar foto'}
                      </button>
                      <button
                        type="button"
                        disabled={isApproving || isDeleting || deletingPhotoKey !== null}
                        onClick={() =>
                          onRequestDeletePhoto({
                            key: cardKey,
                            uid: app.uid,
                            docType,
                            storagePath: matchedStoragePath,
                            label,
                            reasonSource,
                            userName: app.full_name,
                          })
                        }
                        className="w-full min-h-[30px] px-2 py-1 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-[11px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <XCircle className="w-3.5 h-3.5 shrink-0" />
                        Negar / Rechazar
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {identityMissing.map((docType) => (
            <div
              key={docType}
              className="rounded-xl border border-dashed border-orange-300 bg-orange-50/70 flex flex-col justify-center items-center text-center p-4 min-h-[190px] space-y-2"
            >
              <Clock className="w-6 h-6 text-orange-600" />
              <div className="text-xs font-bold text-orange-900">
                Falta: {KYC_DOC_LABELS[docType]}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Per-Vehicle Dossiers (Drivers & Both ONLY - never rendered for passengers) */}
      {isDriver && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h4 className="text-xs font-bold uppercase tracking-wider text-[#111827]">
              Expedientes de vehículos ({vehicles.length})
            </h4>
            <span className="text-[11px] text-slate-500">
              Cada vehículo mantiene su carpeta propia en Storage y su fila independiente
            </span>
          </div>

          {vehicles.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-5 text-center text-xs text-slate-600">
              Este conductor aún no tiene vehículos registrados en su expediente.
            </div>
          ) : (
            vehicles.map((veh) => {
              const draft = drafts[veh.plate] || buildDraftFromVehicle(veh);
              const soatEval = evaluateDocumentExpiration(draft.soatVencimiento, 'SOAT');
              const tecEval = evaluateDocumentExpiration(
                draft.tecnomecanicaVencimiento,
                'Tecnomecánica'
              );
              const licEval = evaluateLicenseExpiration(draft.licenciaVencimiento);
              const typeLabel = VEHICLE_TYPE_LABELS[veh.vehicleType] || 'Vehículo';
              const isSavingVeh = savingPlateKey === veh.plate;

              return (
                <div
                  key={`${veh.vehicleType}-${veh.plate}`}
                  className="rounded-2xl border-2 border-[#FEF08A] bg-[#FFFBEB]/60 p-4 sm:p-5 space-y-4 shadow-sm"
                >
                  {/* Vehicle Header */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-amber-200/80">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="w-9 h-9 rounded-xl bg-[#111827] text-[#FACC15] flex items-center justify-center shrink-0">
                        {veh.vehicleType === 'moto' ? (
                          <Bike className="w-5 h-5" />
                        ) : (
                          <Car className="w-5 h-5" />
                        )}
                      </span>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-extrabold text-[#111827]">
                            {typeLabel}
                          </span>
                          <span className="font-mono-tabular font-bold text-xs px-2.5 py-0.5 rounded-md bg-[#FACC15] text-[#111827] border border-[#111827]">
                            {veh.plate}
                          </span>
                          {veh.isActivePlate && (
                            <span className="px-2 py-0.5 rounded-md bg-emerald-100 border border-emerald-300 text-emerald-900 text-[10px] font-bold">
                              Vehículo activo
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-600 mt-0.5 font-mono-tabular">
                          Carpeta Storage: {app.uid}/{veh.vehicleType}/
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold ${soatEval.badgeClass}`}
                      >
                        {soatEval.label}
                      </span>
                      <span
                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold ${tecEval.badgeClass}`}
                      >
                        {tecEval.label}
                      </span>
                      <span
                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold ${licEval.badgeClass}`}
                      >
                        Pase: {licEval.label}
                      </span>
                    </div>
                  </div>

                  {/* Editable Vehicle Fields */}
                  <div className="rounded-xl bg-white border border-slate-200 p-3.5 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Placa ({typeLabel})
                        </label>
                        <input
                          type="text"
                          disabled={!canManage}
                          maxLength={8}
                          value={draft.plate}
                          onChange={(e) =>
                            setDrafts((prev) => ({
                              ...prev,
                              [veh.plate]: {
                                ...draft,
                                plate: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''),
                              },
                            }))
                          }
                          className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 font-mono-tabular font-bold uppercase text-xs text-[#111827] disabled:bg-slate-100"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Color del vehículo
                        </label>
                        <input
                          type="text"
                          disabled={!canManage}
                          maxLength={40}
                          value={draft.motoColor}
                          onChange={(e) =>
                            setDrafts((prev) => ({
                              ...prev,
                              [veh.plate]: { ...draft, motoColor: e.target.value },
                            }))
                          }
                          className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 text-xs text-[#111827] disabled:bg-slate-100"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Marca y Modelo
                        </label>
                        <div className="flex gap-1.5">
                          <input
                            type="text"
                            disabled={!canManage}
                            maxLength={40}
                            placeholder="Marca"
                            value={draft.motoBrand}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [veh.plate]: { ...draft, motoBrand: e.target.value },
                              }))
                            }
                            className="w-1/2 min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs text-[#111827] disabled:bg-slate-100"
                          />
                          <input
                            type="text"
                            disabled={!canManage}
                            maxLength={40}
                            placeholder="Modelo"
                            value={draft.motoModel}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [veh.plate]: { ...draft, motoModel: e.target.value },
                              }))
                            }
                            className="w-1/2 min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs text-[#111827] disabled:bg-slate-100"
                          />
                        </div>
                      </div>

                      <div>
                        <div className="flex items-center justify-between gap-1 mb-1">
                          <label className="text-[11px] font-bold text-slate-700">
                            Vencimiento SOAT
                          </label>
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${soatEval.badgeClass}`}
                          >
                            {soatEval.state === 'expired'
                              ? 'VENCIDO'
                              : soatEval.state === 'active'
                              ? 'Vigente'
                              : 'Sin fecha'}
                          </span>
                        </div>
                        <input
                          type="date"
                          disabled={!canManage}
                          value={draft.soatVencimiento}
                          onChange={(e) =>
                            setDrafts((prev) => ({
                              ...prev,
                              [veh.plate]: { ...draft, soatVencimiento: e.target.value },
                            }))
                          }
                          className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 font-mono-tabular text-xs text-[#111827] disabled:bg-slate-100"
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between gap-1 mb-1">
                          <label className="text-[11px] font-bold text-slate-700">
                            Vencimiento Tecnomecánica
                          </label>
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${tecEval.badgeClass}`}
                          >
                            {tecEval.state === 'expired'
                              ? 'VENCIDO'
                              : tecEval.state === 'active'
                              ? 'Vigente'
                              : 'Sin fecha'}
                          </span>
                        </div>
                        <input
                          type="date"
                          disabled={!canManage}
                          value={draft.tecnomecanicaVencimiento}
                          onChange={(e) =>
                            setDrafts((prev) => ({
                              ...prev,
                              [veh.plate]: {
                                ...draft,
                                tecnomecanicaVencimiento: e.target.value,
                              },
                            }))
                          }
                          className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 font-mono-tabular text-xs text-[#111827] disabled:bg-slate-100"
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between gap-1 mb-1">
                          <label className="text-[11px] font-bold text-slate-700">
                            Vencimiento Licencia (Pase)
                          </label>
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${licEval.badgeClass}`}
                          >
                            {licEval.state === 'expired'
                              ? 'VENCIDA'
                              : licEval.state === 'expiring_soon'
                              ? 'Por vencer'
                              : licEval.state === 'active'
                              ? 'Vigente'
                              : 'Sin fecha'}
                          </span>
                        </div>
                        <input
                          type="date"
                          disabled={!canManage}
                          value={draft.licenciaVencimiento}
                          onChange={(e) =>
                            setDrafts((prev) => ({
                              ...prev,
                              [veh.plate]: {
                                ...draft,
                                licenciaVencimiento: e.target.value,
                              },
                            }))
                          }
                          className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 font-mono-tabular text-xs text-[#111827] disabled:bg-slate-100"
                        />
                      </div>
                    </div>

                    {canManage && (
                      <div className="flex justify-end pt-1">
                        <button
                          type="button"
                          disabled={isSavingVeh}
                          onClick={() => {
                            setLocalError(null);
                            setSavingPlateKey(veh.plate);
                            void onSaveVehicleDossier(app.uid, veh.plate, {
                              plate: draft.plate.trim().toUpperCase(),
                              vehicleType: veh.vehicleType,
                              motoBrand: draft.motoBrand.trim(),
                              motoModel: draft.motoModel.trim(),
                              motoColor: draft.motoColor.trim(),
                              soatVencimiento: draft.soatVencimiento || null,
                              tecnomecanicaVencimiento: draft.tecnomecanicaVencimiento || null,
                              licenciaVencimiento: draft.licenciaVencimiento || null,
                            })
                              .catch((err) => {
                                setLocalError(
                                  err instanceof Error
                                    ? err.message
                                    : 'No se pudo guardar el vehículo.'
                                );
                              })
                              .finally(() => setSavingPlateKey(null));
                          }}
                          className="min-h-[38px] px-4 py-2 rounded-xl bg-[#111827] hover:bg-black text-[#FACC15] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <Save className="w-3.5 h-3.5 shrink-0" />
                          {isSavingVeh
                            ? 'Guardando vehículo...'
                            : `Guardar ${typeLabel} (${veh.plate})`}
                        </button>
                      </div>
                    )}
                  </div>

                  {/* 5 Vehicle Document Cards */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                    {VEHICLE_DOSSIER_DOC_ORDER.map((docType) => {
                      const src = veh.docs[docType];
                      const matchedStoragePath = veh.docPaths?.[docType] || null;
                      const label =
                        docType === 'vehicle_photo'
                          ? `Foto del ${typeLabel.toLowerCase()}`
                          : KYC_DOC_LABELS[docType];
                      const cardKey = `${reasonSource}:${app.uid}:veh:${veh.vehicleType}:${veh.plate}:${docType}`;
                      const isConfirming = confirmDeletePhotoKey === cardKey;
                      const isDeleting = deletingPhotoKey === cardKey;
                      const isApproving = approvingPhotoKey === cardKey;
                      const isUploading = uploadingDocKey === cardKey;

                      return (
                        <div
                          key={docType}
                          className={`rounded-xl border overflow-hidden flex flex-col ${
                            src
                              ? 'border-emerald-200 bg-white'
                              : 'border-dashed border-amber-300 bg-amber-50/50'
                          }`}
                        >
                          <div
                            className={`px-2.5 py-2 border-b text-[11px] font-bold truncate flex items-center gap-1.5 ${
                              src
                                ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                                : 'border-amber-200 bg-amber-100/60 text-amber-900'
                            }`}
                          >
                            {src ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                            ) : (
                              <Clock className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                            )}
                            <span className="truncate">{label}</span>
                          </div>

                          {src ? (
                            <button
                              type="button"
                              onClick={() =>
                                onOpenLightbox({
                                  uid: app.uid,
                                  docType,
                                  storagePath: matchedStoragePath,
                                  vehicleType: veh.vehicleType,
                                  plate: veh.plate,
                                  label: `${label} · ${typeLabel} ${veh.plate}`,
                                  src,
                                  reasonSource,
                                  userName: app.full_name,
                                  canManage,
                                })
                              }
                              className="relative group h-36 bg-black cursor-pointer overflow-hidden"
                            >
                              <img
                                src={src}
                                alt={`${label} ${veh.plate}`}
                                className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                              />
                              <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded-md bg-black/75 text-white text-[10px] font-medium inline-flex items-center gap-1">
                                <Eye className="w-3 h-3" />
                                Ampliar
                              </span>
                            </button>
                          ) : (
                            <div className="h-36 flex flex-col items-center justify-center p-3 text-center gap-1.5">
                              <Camera className="w-6 h-6 text-amber-600" />
                              <span className="text-[11px] font-semibold text-amber-900">
                                Sin fotografía
                              </span>
                            </div>
                          )}

                          {docType === 'soat' && (
                            <div
                              className={`px-2 py-1 border-t text-[10px] font-bold leading-tight ${soatEval.badgeClass}`}
                            >
                              {soatEval.label}
                            </div>
                          )}
                          {docType === 'driver_license' && (
                            <div
                              className={`px-2 py-1 border-t text-[10px] font-bold leading-tight ${licEval.badgeClass}`}
                            >
                              Pase: {licEval.shortLabel}
                            </div>
                          )}

                          <div className="p-2 border-t border-slate-200 bg-white mt-auto space-y-1.5">
                            {!canManage ? (
                              <div className="py-1 text-center text-[10px] font-semibold text-slate-500">
                                Solo lectura
                              </div>
                            ) : isConfirming ? (
                              <div className="space-y-1.5">
                                <p className="text-[10px] font-semibold text-red-800 leading-tight">
                                  ¿Eliminar de {typeLabel} {veh.plate}?
                                </p>
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={isDeleting}
                                    onClick={onCancelDeletePhoto}
                                    className="flex-1 min-h-[28px] px-1.5 py-1 rounded-md border border-slate-200 bg-white text-[10px] font-semibold text-slate-700 cursor-pointer"
                                  >
                                    No
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isDeleting}
                                    onClick={() =>
                                      void onConfirmDeletePhoto({
                                        key: cardKey,
                                        uid: app.uid,
                                        docType,
                                        storagePath: matchedStoragePath,
                                        vehicleType: veh.vehicleType,
                                        plate: veh.plate,
                                        label: `${label} (${veh.plate})`,
                                        reasonSource,
                                        userName: app.full_name,
                                      })
                                    }
                                    className="flex-1 min-h-[28px] px-1.5 py-1 rounded-md bg-red-600 text-white text-[10px] font-bold cursor-pointer disabled:opacity-50"
                                  >
                                    {isDeleting ? '...' : 'Sí, negar'}
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <>
                                <label className="w-full min-h-[30px] px-2 py-1 rounded-lg bg-[#111827] hover:bg-black text-[#FACC15] text-[10px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer">
                                  <Upload className="w-3 h-3 shrink-0" />
                                  <span>
                                    {isUploading
                                      ? 'Subiendo...'
                                      : src
                                      ? 'Reemplazar'
                                      : 'Subir foto'}
                                  </span>
                                  <input
                                    type="file"
                                    accept="image/*"
                                    disabled={isUploading}
                                    className="hidden"
                                    onChange={(e) => {
                                      const file = e.target.files?.[0];
                                      e.currentTarget.value = '';
                                      if (!file) return;
                                      setLocalError(null);
                                      setUploadingDocKey(cardKey);
                                      void compressImageFile(file)
                                        .then((compressed) =>
                                          onUploadVehicleDocPhoto(app.uid, veh, docType, compressed)
                                        )
                                        .catch((err) => {
                                          setLocalError(
                                            err instanceof Error
                                              ? err.message
                                              : 'No se pudo subir la imagen.'
                                          );
                                        })
                                        .finally(() => setUploadingDocKey(null));
                                    }}
                                  />
                                </label>
                                {src && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={
                                        isApproving || isDeleting || deletingPhotoKey !== null
                                      }
                                      onClick={() =>
                                        void onApprovePhoto({
                                          key: cardKey,
                                          uid: app.uid,
                                          docType,
                                          storagePath: matchedStoragePath,
                                          vehicleType: veh.vehicleType,
                                          plate: veh.plate,
                                          label: `${label} (${veh.plate})`,
                                          userName: app.full_name,
                                        })
                                      }
                                      className="w-full min-h-[28px] px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                                    >
                                      <CheckCircle2 className="w-3 h-3 shrink-0" />
                                      {isApproving ? 'Aprobando...' : 'Aprobar'}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={
                                        isApproving || isDeleting || deletingPhotoKey !== null
                                      }
                                      onClick={() =>
                                        onRequestDeletePhoto({
                                          key: cardKey,
                                          uid: app.uid,
                                          docType,
                                          storagePath: matchedStoragePath,
                                          vehicleType: veh.vehicleType,
                                          plate: veh.plate,
                                          label: `${label} (${veh.plate})`,
                                          reasonSource,
                                          userName: app.full_name,
                                        })
                                      }
                                      className="w-full min-h-[28px] px-2 py-1 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-[10px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                                    >
                                      <XCircle className="w-3 h-3 shrink-0" />
                                      Negar
                                    </button>
                                  </>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Unmapped Storage files strictly inside this user's UID folder */}
      {unmappedStorageFiles.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600">
            Otros archivos en carpeta ({unmappedStorageFiles.length})
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {unmappedStorageFiles.map((sf) => {
              const cardKey = `${reasonSource}:${app.uid}:extra:${sf.path}`;
              const isConfirming = confirmDeletePhotoKey === cardKey;
              const isDeleting = deletingPhotoKey === cardKey;
              const isApproving = approvingPhotoKey === cardKey;
              return (
                <div
                  key={sf.path}
                  className="rounded-xl border border-emerald-200 bg-[#F8F9FB] overflow-hidden flex flex-col"
                >
                  <div className="px-3 py-2 border-b border-emerald-200 bg-emerald-50/70 text-[11px] font-semibold text-emerald-900 truncate flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span className="truncate">{sf.label}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onOpenLightbox({
                        uid: app.uid,
                        docType: sf.docType,
                        storagePath: sf.path,
                        label: sf.label,
                        src: sf.signedUrl,
                        reasonSource,
                        userName: app.full_name,
                        canManage,
                      })
                    }
                    className="relative group h-36 bg-black cursor-pointer overflow-hidden"
                  >
                    <img
                      src={sf.signedUrl}
                      alt={sf.label}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                    />
                    <span className="absolute bottom-2 right-2 px-2 py-1 rounded-lg bg-black/70 text-white text-[11px] font-medium inline-flex items-center gap-1">
                      <Eye className="w-3 h-3" />
                      Ampliar
                    </span>
                  </button>
                  <div className="p-2 border-t border-slate-200 bg-white">
                    {!canManage ? (
                      <div className="py-1 text-center text-[11px] font-semibold text-slate-500">
                        Solo lectura
                      </div>
                    ) : isConfirming ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={onCancelDeletePhoto}
                          className="flex-1 min-h-[30px] px-2 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-semibold text-slate-700 cursor-pointer"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() =>
                            void onConfirmDeletePhoto({
                              key: cardKey,
                              uid: app.uid,
                              docType: sf.docType,
                              storagePath: sf.path,
                              label: sf.label,
                              reasonSource,
                              userName: app.full_name,
                            })
                          }
                          className="flex-1 min-h-[30px] px-2 py-1 rounded-lg bg-red-600 text-white text-[11px] font-bold cursor-pointer"
                        >
                          {isDeleting ? '...' : 'Sí, negar'}
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {sf.docType && (
                          <button
                            type="button"
                            disabled={isApproving || isDeleting || deletingPhotoKey !== null}
                            onClick={() =>
                              void onApprovePhoto({
                                key: cardKey,
                                uid: app.uid,
                                docType: sf.docType,
                                storagePath: sf.path,
                                label: sf.label,
                                userName: app.full_name,
                              })
                            }
                            className="w-full min-h-[30px] px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            {isApproving ? 'Aprobando...' : 'Aprobar'}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isApproving || isDeleting || deletingPhotoKey !== null}
                          onClick={() =>
                            onRequestDeletePhoto({
                              key: cardKey,
                              uid: app.uid,
                              docType: sf.docType,
                              storagePath: sf.path,
                              label: sf.label,
                              reasonSource,
                              userName: app.full_name,
                            })
                          }
                          className="w-full min-h-[30px] px-2 py-1 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5 shrink-0" />
                          Negar
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
