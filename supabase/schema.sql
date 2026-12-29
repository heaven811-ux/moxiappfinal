-- ============================================================================
-- Moxi — Esquema completo para Supabase (PostgreSQL + Storage Privado)
-- Pega y ejecuta este script completo en el SQL Editor de tu proyecto Supabase.
-- ============================================================================

-- 1. Función helper para actualizar automáticamente updated_at / fecha_actualizacion
CREATE OR REPLACE FUNCTION public.motoya_set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.motoya_set_pagos_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.fecha_actualizacion = NOW();
  RETURN NEW;
END;
$$;

-- ============================================================================
-- 2. Tabla: usuarios
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.usuarios (
  uid TEXT PRIMARY KEY,
  email TEXT NOT NULL DEFAULT '',
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  phone_verified BOOLEAN NOT NULL DEFAULT FALSE,
  document_number TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT 'Bogotá',
  role TEXT NOT NULL DEFAULT 'passenger' CHECK (role IN ('passenger', 'driver', 'both', 'SUPER_ADMIN', 'ADMIN', 'SOPORTE', 'MODERADOR', 'COORDINADOR')),
  active_plate TEXT NOT NULL DEFAULT '',
  placa TEXT NOT NULL DEFAULT '',
  marca TEXT NOT NULL DEFAULT '',
  modelo TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '',
  soat_vencimiento DATE,
  tecno_vencimiento DATE,
  licencia_vencimiento DATE,
  photo_url TEXT NOT NULL DEFAULT '',
  foto_perfil_path TEXT NOT NULL DEFAULT '',
  cedula_frente_path TEXT NOT NULL DEFAULT '',
  selfie_con_cedula_path TEXT NOT NULL DEFAULT '',
  plate_photo_path TEXT NOT NULL DEFAULT '',
  emergency_contact_name TEXT NOT NULL DEFAULT '',
  emergency_contact_phone TEXT NOT NULL DEFAULT '',
  account_status TEXT NOT NULL DEFAULT 'PENDIENTE_VERIFICACION'
    CHECK (account_status IN ('PENDIENTE_VERIFICACION', 'PENDIENTE_CON_PERMISO', 'PENDIENTE_SIN_PERMISO', 'APROBADO', 'RECHAZADO')),
  estado_verificacion TEXT NOT NULL DEFAULT 'PENDIENTE_VERIFICACION',
  es_conductor BOOLEAN NOT NULL DEFAULT FALSE,
  permiso_provisional_hasta TIMESTAMPTZ,
  actualizado_para_revision BOOLEAN NOT NULL DEFAULT FALSE,
  rejection_reason TEXT NOT NULL DEFAULT '',
  reviewed_by TEXT NOT NULL DEFAULT '',
  reviewed_at TIMESTAMPTZ,
  documentos_subidos TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  documentos_pendientes TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  rating_avg NUMERIC(3,2) NOT NULL DEFAULT 5.00,
  calificacion_promedio NUMERIC(3,2) NOT NULL DEFAULT 5.00,
  total_calificaciones INTEGER NOT NULL DEFAULT 0,
  total_viajes_completados INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.usuarios
  ADD COLUMN IF NOT EXISTS placa TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS marca TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS modelo TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS color TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS soat_vencimiento DATE,
  ADD COLUMN IF NOT EXISTS tecno_vencimiento DATE,
  ADD COLUMN IF NOT EXISTS licencia_vencimiento DATE,
  ADD COLUMN IF NOT EXISTS estado_verificacion TEXT NOT NULL DEFAULT 'PENDIENTE_VERIFICACION',
  ADD COLUMN IF NOT EXISTS es_conductor BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS calificacion_promedio NUMERIC(3,2) NOT NULL DEFAULT 5.00,
  ADD COLUMN IF NOT EXISTS total_calificaciones INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_viajes_completados INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS permiso_provisional_hasta TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cedula_frente_path TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS selfie_con_cedula_path TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS plate_photo_path TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS actualizado_para_revision BOOLEAN NOT NULL DEFAULT FALSE;

DO $$
BEGIN
  ALTER TABLE public.usuarios DROP CONSTRAINT IF EXISTS usuarios_role_check;
  ALTER TABLE public.usuarios
    ADD CONSTRAINT usuarios_role_check
    CHECK (role IN ('passenger', 'driver', 'both', 'SUPER_ADMIN', 'ADMIN', 'SOPORTE', 'MODERADOR', 'COORDINADOR'));
EXCEPTION
  WHEN others THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE public.usuarios DROP CONSTRAINT IF EXISTS usuarios_account_status_check;
  ALTER TABLE public.usuarios
    ADD CONSTRAINT usuarios_account_status_check
    CHECK (account_status IN ('PENDIENTE_VERIFICACION', 'PENDIENTE_CON_PERMISO', 'PENDIENTE_SIN_PERMISO', 'APROBADO', 'RECHAZADO'));
EXCEPTION
  WHEN others THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS idx_usuarios_document_number ON public.usuarios (document_number);
CREATE INDEX IF NOT EXISTS idx_usuarios_active_plate ON public.usuarios (active_plate);
CREATE INDEX IF NOT EXISTS idx_usuarios_account_status ON public.usuarios (account_status);
CREATE INDEX IF NOT EXISTS idx_usuarios_updated_at ON public.usuarios (updated_at DESC);

DROP TRIGGER IF EXISTS trg_usuarios_updated_at ON public.usuarios;
CREATE TRIGGER trg_usuarios_updated_at
  BEFORE UPDATE ON public.usuarios
  FOR EACH ROW
  EXECUTE FUNCTION public.motoya_set_updated_at();

-- ============================================================================
-- 3. Tabla: vehiculos_documentos
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.vehiculos_documentos (
  plate TEXT PRIMARY KEY,
  placa TEXT NOT NULL DEFAULT '',
  driver_uid TEXT NOT NULL REFERENCES public.usuarios(uid) ON DELETE CASCADE,
  usuario_id TEXT REFERENCES public.usuarios(uid) ON DELETE CASCADE,
  driver_name TEXT NOT NULL DEFAULT '',
  driver_photo TEXT NOT NULL DEFAULT '',
  driver_badge_code TEXT NOT NULL DEFAULT '',
  vehicle_type TEXT NOT NULL DEFAULT 'moto',
  tipo_vehiculo TEXT NOT NULL DEFAULT 'moto',
  moto_brand TEXT NOT NULL DEFAULT '',
  marca TEXT NOT NULL DEFAULT '',
  moto_model TEXT NOT NULL DEFAULT 'Moto',
  modelo TEXT NOT NULL DEFAULT '',
  moto_color TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT 'Bogotá',
  base_fare INTEGER NOT NULL DEFAULT 2000 CHECK (base_fare >= 500 AND base_fare <= 50000),
  rate_per_minute INTEGER NOT NULL DEFAULT 450 CHECK (rate_per_minute >= 100 AND rate_per_minute <= 10000),
  is_available BOOLEAN NOT NULL DEFAULT FALSE,
  rating_avg NUMERIC(3,2) NOT NULL DEFAULT 5.00,
  total_rides INTEGER NOT NULL DEFAULT 0,
  unsettled_gross INTEGER NOT NULL DEFAULT 0,
  unsettled_commission INTEGER NOT NULL DEFAULT 0,
  total_paid_commission INTEGER NOT NULL DEFAULT 0,
  prepaid_credit INTEGER NOT NULL DEFAULT 0,
  is_blocked BOOLEAN NOT NULL DEFAULT FALSE,
  verification_status TEXT NOT NULL DEFAULT 'PENDIENTE_VERIFICACION'
    CHECK (verification_status IN ('PENDIENTE_VERIFICACION', 'APROBADO', 'RECHAZADO')),
  permiso_provisional_hasta TIMESTAMPTZ,
  last_ride_id TEXT NOT NULL DEFAULT '',
  last_payment_id TEXT NOT NULL DEFAULT '',
  cedula_frente_path TEXT NOT NULL DEFAULT '',
  cedula_reverso_path TEXT NOT NULL DEFAULT '',
  licencia_path TEXT NOT NULL DEFAULT '',
  licencia_conduccion_url TEXT NOT NULL DEFAULT '',
  licencia_vencimiento DATE,
  soat_path TEXT NOT NULL DEFAULT '',
  soat_vencimiento DATE,
  tecnomecanica_vencimiento DATE,
  tecno_vencimiento DATE,
  tarjeta_propiedad_path TEXT NOT NULL DEFAULT '',
  selfie_con_cedula_path TEXT NOT NULL DEFAULT '',
  plate_photo_path TEXT NOT NULL DEFAULT '',
  foto_vehiculo_path TEXT NOT NULL DEFAULT '',
  documentos_subidos TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  documentos_pendientes TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.vehiculos_documentos
  ADD COLUMN IF NOT EXISTS placa TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS usuario_id TEXT,
  ADD COLUMN IF NOT EXISTS vehicle_type TEXT NOT NULL DEFAULT 'moto',
  ADD COLUMN IF NOT EXISTS tipo_vehiculo TEXT NOT NULL DEFAULT 'moto',
  ADD COLUMN IF NOT EXISTS marca TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS modelo TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS color TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS permiso_provisional_hasta TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS plate_photo_path TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS foto_vehiculo_path TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS soat_vencimiento DATE,
  ADD COLUMN IF NOT EXISTS tecnomecanica_vencimiento DATE,
  ADD COLUMN IF NOT EXISTS tecno_vencimiento DATE,
  ADD COLUMN IF NOT EXISTS licencia_conduccion_url TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS licencia_vencimiento DATE;

CREATE INDEX IF NOT EXISTS idx_vehiculos_driver_uid ON public.vehiculos_documentos (driver_uid);
CREATE INDEX IF NOT EXISTS idx_vehiculos_placa ON public.vehiculos_documentos (placa);
CREATE INDEX IF NOT EXISTS idx_vehiculos_usuario_tipo ON public.vehiculos_documentos (usuario_id, tipo_vehiculo);
CREATE INDEX IF NOT EXISTS idx_vehiculos_disponibilidad
  ON public.vehiculos_documentos (is_available, verification_status, is_blocked);

DROP TRIGGER IF EXISTS trg_vehiculos_updated_at ON public.vehiculos_documentos;
CREATE TRIGGER trg_vehiculos_updated_at
  BEFORE UPDATE ON public.vehiculos_documentos
  FOR EACH ROW
  EXECUTE FUNCTION public.motoya_set_updated_at();

-- ============================================================================
-- 4. Tabla: viajes
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.viajes (
  ride_id TEXT PRIMARY KEY,
  plate TEXT NOT NULL REFERENCES public.vehiculos_documentos(plate) ON UPDATE CASCADE,
  passenger_uid TEXT NOT NULL REFERENCES public.usuarios(uid) ON DELETE CASCADE,
  driver_uid TEXT NOT NULL REFERENCES public.usuarios(uid) ON DELETE CASCADE,
  passenger_name TEXT NOT NULL DEFAULT '',
  passenger_phone TEXT NOT NULL DEFAULT '',
  passenger_photo TEXT NOT NULL DEFAULT '',
  passenger_city TEXT NOT NULL DEFAULT '',
  pickup_note TEXT NOT NULL DEFAULT '',
  driver_name TEXT NOT NULL DEFAULT '',
  driver_photo TEXT NOT NULL DEFAULT '',
  driver_badge_code TEXT NOT NULL DEFAULT '',
  moto_brand TEXT NOT NULL DEFAULT '',
  moto_model TEXT NOT NULL DEFAULT '',
  moto_color TEXT NOT NULL DEFAULT '',
  base_fare INTEGER NOT NULL DEFAULT 2000,
  rate_per_minute INTEGER NOT NULL DEFAULT 450,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'cancelled')),
  driver_acknowledged BOOLEAN NOT NULL DEFAULT FALSE,
  pickup_pin TEXT NOT NULL DEFAULT '',
  signal_color TEXT NOT NULL DEFAULT '#00D084',
  driver_note TEXT NOT NULL DEFAULT '',
  duration_seconds INTEGER NOT NULL DEFAULT 0,
  total_fare INTEGER NOT NULL DEFAULT 0,
  platform_commission INTEGER NOT NULL DEFAULT 0,
  ended_by TEXT NOT NULL DEFAULT 'none' CHECK (ended_by IN ('none', 'passenger', 'driver')),
  rating INTEGER CHECK (rating IS NULL OR (rating >= 1 AND rating <= 5)),
  review_comment TEXT NOT NULL DEFAULT '',
  reviewed_at TIMESTAMPTZ,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  calificado_por_pasajero BOOLEAN NOT NULL DEFAULT FALSE,
  calificado_por_conductor BOOLEAN NOT NULL DEFAULT FALSE,
  gps_inicio_lat DOUBLE PRECISION,
  gps_inicio_lng DOUBLE PRECISION,
  hora_inicio TIMESTAMPTZ,
  gps_fin_lat DOUBLE PRECISION,
  gps_fin_lng DOUBLE PRECISION,
  hora_fin TIMESTAMPTZ
);

ALTER TABLE public.viajes
  ADD COLUMN IF NOT EXISTS calificado_por_pasajero BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS calificado_por_conductor BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS gps_inicio_lat DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS gps_inicio_lng DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS hora_inicio TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS gps_fin_lat DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS gps_fin_lng DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS hora_fin TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_viajes_passenger_status ON public.viajes (passenger_uid, status, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_viajes_driver_status ON public.viajes (driver_uid, status, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_viajes_plate ON public.viajes (plate);

DROP TRIGGER IF EXISTS trg_viajes_updated_at ON public.viajes;
CREATE TRIGGER trg_viajes_updated_at
  BEFORE UPDATE ON public.viajes
  FOR EACH ROW
  EXECUTE FUNCTION public.motoya_set_updated_at();

-- ============================================================================
-- 5. Tabla: pagos_wompi
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.pagos_wompi (
  id BIGSERIAL PRIMARY KEY,
  referencia_unica TEXT NOT NULL UNIQUE,
  wompi_transaction_id TEXT NOT NULL DEFAULT '',
  usuario_id TEXT NOT NULL REFERENCES public.usuarios(uid) ON DELETE CASCADE,
  placa TEXT NOT NULL DEFAULT '',
  tipo_pago TEXT NOT NULL CHECK (tipo_pago IN ('prepayment', 'settlement')),
  monto_en_centavos INTEGER NOT NULL,
  gross_settled INTEGER NOT NULL DEFAULT 0,
  commission_paid INTEGER NOT NULL DEFAULT 0,
  credit_applied INTEGER NOT NULL DEFAULT 0,
  celular_nequi TEXT NOT NULL DEFAULT '',
  estado TEXT NOT NULL CHECK (estado IN ('PENDING', 'APPROVED', 'DECLINED', 'ERROR')),
  webhook_verificado BOOLEAN NOT NULL DEFAULT FALSE,
  aplicado_en_plataforma BOOLEAN NOT NULL DEFAULT FALSE,
  fecha_creacion TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  fecha_actualizacion TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  fecha_aprobacion TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_pagos_wompi_usuario ON public.pagos_wompi (usuario_id, fecha_creacion DESC);
CREATE INDEX IF NOT EXISTS idx_pagos_wompi_tx_id ON public.pagos_wompi (wompi_transaction_id);

-- Evita reutilizar un mismo ID oficial de Wompi aprobado más de una vez
CREATE UNIQUE INDEX IF NOT EXISTS idx_pagos_wompi_unique_tx_id
  ON public.pagos_wompi (wompi_transaction_id)
  WHERE wompi_transaction_id <> ''
    AND wompi_transaction_id <> 'SALDO-INICIAL'
    AND (estado = 'APPROVED' OR aplicado_en_plataforma = TRUE);

DROP TRIGGER IF EXISTS trg_pagos_wompi_updated_at ON public.pagos_wompi;
CREATE TRIGGER trg_pagos_wompi_updated_at
  BEFORE UPDATE ON public.pagos_wompi
  FOR EACH ROW
  EXECUTE FUNCTION public.motoya_set_pagos_updated_at();

-- ============================================================================
-- 6. Tabla auxiliar: otp_verificaciones (código SMS de 6 dígitos en registro)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.otp_verificaciones (
  id BIGSERIAL PRIMARY KEY,
  uid TEXT NOT NULL,
  phone TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  verified_at TIMESTAMPTZ,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (uid, phone)
);

-- ============================================================================
-- 7. Tabla: calificaciones (Calificación mutua entre pasajeros y conductores)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.calificaciones (
  id BIGSERIAL PRIMARY KEY,
  viaje_id TEXT NOT NULL REFERENCES public.viajes(ride_id) ON DELETE CASCADE,
  evaluador_uid TEXT NOT NULL REFERENCES public.usuarios(uid) ON DELETE CASCADE,
  evaluado_uid TEXT NOT NULL REFERENCES public.usuarios(uid) ON DELETE CASCADE,
  evaluador_nombre TEXT NOT NULL DEFAULT '',
  evaluador_rol TEXT NOT NULL DEFAULT 'passenger' CHECK (evaluador_rol IN ('passenger', 'driver', 'PASAJERO', 'CONDUCTOR')),
  estrellas INTEGER NOT NULL CHECK (estrellas >= 1 AND estrellas <= 5),
  etiquetas TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  comentario TEXT NOT NULL DEFAULT '',
  fecha TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (viaje_id, evaluador_uid, evaluador_rol)
);

-- Migración segura en caso de existir una versión previa con evaluador_id / evaluado_id o UNIQUE sin evaluador_rol
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'calificaciones' AND column_name = 'evaluador_id'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'calificaciones' AND column_name = 'evaluador_uid'
  ) THEN
    ALTER TABLE public.calificaciones RENAME COLUMN evaluador_id TO evaluador_uid;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'calificaciones' AND column_name = 'evaluado_id'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'calificaciones' AND column_name = 'evaluado_uid'
  ) THEN
    ALTER TABLE public.calificaciones RENAME COLUMN evaluado_id TO evaluado_uid;
  END IF;

  ALTER TABLE public.calificaciones DROP CONSTRAINT IF EXISTS calificaciones_viaje_id_evaluador_uid_key;
  ALTER TABLE public.calificaciones DROP CONSTRAINT IF EXISTS calificaciones_viaje_id_evaluador_id_key;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'calificaciones_viaje_id_evaluador_uid_rol_key'
  ) THEN
    BEGIN
      ALTER TABLE public.calificaciones
        ADD CONSTRAINT calificaciones_viaje_id_evaluador_uid_rol_key
        UNIQUE (viaje_id, evaluador_uid, evaluador_rol);
    EXCEPTION WHEN duplicate_table OR duplicate_object THEN NULL;
    END;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_calificaciones_evaluado_fecha
  ON public.calificaciones (evaluado_uid, fecha DESC);
CREATE INDEX IF NOT EXISTS idx_calificaciones_viaje
  ON public.calificaciones (viaje_id);

CREATE OR REPLACE FUNCTION public.moxi_sync_usuario_rating()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  target_uid TEXT;
  next_avg NUMERIC(3,2);
  next_count INTEGER;
BEGIN
  target_uid := COALESCE(NEW.evaluado_uid, OLD.evaluado_uid);

  SELECT COALESCE(ROUND(AVG(estrellas)::numeric, 2), 5.00),
         COUNT(*)::INTEGER
    INTO next_avg, next_count
    FROM public.calificaciones
   WHERE evaluado_uid = target_uid;

  UPDATE public.usuarios
     SET calificacion_promedio = next_avg,
         total_calificaciones = next_count,
         rating_avg = next_avg,
         updated_at = NOW()
   WHERE uid = target_uid;

  UPDATE public.vehiculos_documentos
     SET rating_avg = next_avg,
         updated_at = NOW()
   WHERE driver_uid = target_uid;

  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_calificaciones_sync_rating ON public.calificaciones;
CREATE TRIGGER trg_calificaciones_sync_rating
  AFTER INSERT OR UPDATE OR DELETE ON public.calificaciones
  FOR EACH ROW
  EXECUTE FUNCTION public.moxi_sync_usuario_rating();

-- ============================================================================
-- 8. Seguridad Row Level Security (RLS) en todas las tablas
-- El servidor backend usa SUPABASE_SERVICE_ROLE_KEY tras validar sesión y roles.
-- ============================================================================
ALTER TABLE public.usuarios ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehiculos_documentos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.viajes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pagos_wompi ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.otp_verificaciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calificaciones ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "service_role_full_usuarios" ON public.usuarios;
CREATE POLICY "service_role_full_usuarios" ON public.usuarios
  FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "service_role_full_vehiculos" ON public.vehiculos_documentos;
CREATE POLICY "service_role_full_vehiculos" ON public.vehiculos_documentos
  FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "service_role_full_viajes" ON public.viajes;
CREATE POLICY "service_role_full_viajes" ON public.viajes
  FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "service_role_full_pagos_wompi" ON public.pagos_wompi;
CREATE POLICY "service_role_full_pagos_wompi" ON public.pagos_wompi
  FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "service_role_full_otp" ON public.otp_verificaciones;
CREATE POLICY "service_role_full_otp" ON public.otp_verificaciones
  FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "service_role_full_calificaciones" ON public.calificaciones;
CREATE POLICY "service_role_full_calificaciones" ON public.calificaciones
  FOR ALL TO service_role USING (true) WITH CHECK (true);

-- ============================================================================
-- 8b. Tabla: tarifas_oficiales (Tarifario oficial editable únicamente por ADMIN)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.tarifas_oficiales (
  id TEXT PRIMARY KEY DEFAULT 'official',
  base_fare INTEGER NOT NULL DEFAULT 2000 CHECK (base_fare >= 500 AND base_fare <= 50000),
  rate_per_minute INTEGER NOT NULL DEFAULT 450 CHECK (rate_per_minute >= 100 AND rate_per_minute <= 10000),
  rate_per_km INTEGER NOT NULL DEFAULT 800 CHECK (rate_per_km >= 100 AND rate_per_km <= 20000),
  wompi_cutoff_cop INTEGER NOT NULL DEFAULT 60000 CHECK (wompi_cutoff_cop >= 0),
  updated_by TEXT NOT NULL DEFAULT 'Moxi Oficial',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.tarifas_oficiales
  ADD COLUMN IF NOT EXISTS wompi_cutoff_cop INTEGER NOT NULL DEFAULT 60000;

INSERT INTO public.tarifas_oficiales (id, base_fare, rate_per_minute, rate_per_km, wompi_cutoff_cop, updated_by)
VALUES ('official', 2000, 450, 800, 60000, 'Moxi Oficial')
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.tarifas_oficiales ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "service_role_full_tarifas_oficiales" ON public.tarifas_oficiales;
CREATE POLICY "service_role_full_tarifas_oficiales" ON public.tarifas_oficiales
  FOR ALL TO service_role USING (true) WITH CHECK (true);

CREATE TABLE IF NOT EXISTS public.configuracion_tarifas (
  id TEXT PRIMARY KEY DEFAULT 'official',
  base_fare INTEGER NOT NULL DEFAULT 2000 CHECK (base_fare >= 500 AND base_fare <= 50000),
  rate_per_minute INTEGER NOT NULL DEFAULT 450 CHECK (rate_per_minute >= 100 AND rate_per_minute <= 10000),
  rate_per_km INTEGER NOT NULL DEFAULT 800 CHECK (rate_per_km >= 100 AND rate_per_km <= 20000),
  wompi_cutoff_cop INTEGER NOT NULL DEFAULT 60000 CHECK (wompi_cutoff_cop >= 0),
  updated_by TEXT NOT NULL DEFAULT 'Moxi Oficial',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.configuracion_tarifas
  ADD COLUMN IF NOT EXISTS wompi_cutoff_cop INTEGER NOT NULL DEFAULT 60000;

INSERT INTO public.configuracion_tarifas (id, base_fare, rate_per_minute, rate_per_km, wompi_cutoff_cop, updated_by)
VALUES ('official', 2000, 450, 800, 60000, 'Moxi Oficial')
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.configuracion_tarifas ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "service_role_full_configuracion_tarifas" ON public.configuracion_tarifas;
CREATE POLICY "service_role_full_configuracion_tarifas" ON public.configuracion_tarifas
  FOR ALL TO service_role USING (true) WITH CHECK (true);

-- ============================================================================
-- 8c. Tabla: soporte_tickets (Centro de Ayuda y Soporte conectado al Admin)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.soporte_tickets (
  id BIGSERIAL PRIMARY KEY,
  usuario_uid TEXT NOT NULL,
  nombre TEXT NOT NULL DEFAULT '',
  telefono TEXT NOT NULL DEFAULT '',
  rol TEXT NOT NULL DEFAULT 'Pasajero',
  motivo TEXT NOT NULL,
  mensaje TEXT NOT NULL,
  estado TEXT NOT NULL DEFAULT 'ABIERTO' CHECK (estado IN ('ABIERTO', 'RESUELTO')),
  respuesta TEXT NOT NULL DEFAULT '',
  respuesta_admin TEXT NOT NULL DEFAULT '',
  respondido_por TEXT NOT NULL DEFAULT '',
  respondido_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.soporte_tickets ADD COLUMN IF NOT EXISTS respuesta TEXT NOT NULL DEFAULT '';
ALTER TABLE public.soporte_tickets ADD COLUMN IF NOT EXISTS respuesta_admin TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_soporte_tickets_estado_fecha
  ON public.soporte_tickets (estado, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_soporte_tickets_usuario_fecha
  ON public.soporte_tickets (usuario_uid, created_at DESC);

DROP TRIGGER IF EXISTS trg_soporte_tickets_updated_at ON public.soporte_tickets;
CREATE TRIGGER trg_soporte_tickets_updated_at
  BEFORE UPDATE ON public.soporte_tickets
  FOR EACH ROW
  EXECUTE FUNCTION public.motoya_set_updated_at();

ALTER TABLE public.soporte_tickets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "service_role_full_soporte_tickets" ON public.soporte_tickets;
CREATE POLICY "service_role_full_soporte_tickets" ON public.soporte_tickets
  FOR ALL TO service_role USING (true) WITH CHECK (true);

-- ============================================================================
-- 9. Tabla: notificaciones
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.notificaciones (
  id BIGSERIAL PRIMARY KEY,
  destinatario_uid TEXT,
  remitente_uid TEXT NOT NULL,
  remitente_rol TEXT NOT NULL,
  titulo TEXT NOT NULL,
  mensaje TEXT NOT NULL,
  leida BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notificaciones_destinatario ON public.notificaciones (destinatario_uid);
CREATE INDEX IF NOT EXISTS idx_notificaciones_created_at ON public.notificaciones (created_at DESC);

DROP TRIGGER IF EXISTS trg_notificaciones_updated_at ON public.notificaciones;
CREATE TRIGGER trg_notificaciones_updated_at
  BEFORE UPDATE ON public.notificaciones
  FOR EACH ROW
  EXECUTE FUNCTION public.motoya_set_updated_at();

ALTER TABLE public.notificaciones ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "service_role_full_notificaciones" ON public.notificaciones;
CREATE POLICY "service_role_full_notificaciones" ON public.notificaciones
  FOR ALL TO service_role USING (true) WITH CHECK (true);

CREATE TABLE IF NOT EXISTS public.notificaciones_leidas (
  id BIGSERIAL PRIMARY KEY,
  notificacion_id BIGINT NOT NULL REFERENCES public.notificaciones(id) ON DELETE CASCADE,
  usuario_uid TEXT NOT NULL,
  leida_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (notificacion_id, usuario_uid)
);

CREATE INDEX IF NOT EXISTS idx_notificaciones_leidas_usuario
  ON public.notificaciones_leidas (usuario_uid, notificacion_id);

ALTER TABLE public.notificaciones_leidas ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "service_role_full_notificaciones_leidas" ON public.notificaciones_leidas;
CREATE POLICY "service_role_full_notificaciones_leidas" ON public.notificaciones_leidas
  FOR ALL TO service_role USING (true) WITH CHECK (true);

-- ============================================================================
-- 10. Tablas: metas_retos y conductor_retos_progreso
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.metas_retos (
  id BIGSERIAL PRIMARY KEY,
  tipo TEXT NOT NULL CHECK (tipo IN ('general', 'individual')),
  destinatario_uid TEXT,
  premio_tipo TEXT NOT NULL,
  premio_descripcion TEXT NOT NULL,
  meta_viajes INTEGER NOT NULL DEFAULT 100,
  plazo_dias INTEGER NOT NULL DEFAULT 7,
  estado TEXT NOT NULL DEFAULT 'ACTIVA' CHECK (estado IN ('ACTIVA', 'GANADA', 'EXPIRADA')),
  ganador_uid TEXT,
  ganador_nombre TEXT,
  ganador_at TIMESTAMPTZ,
  creado_por TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.conductor_retos_progreso (
  id BIGSERIAL PRIMARY KEY,
  reto_id BIGINT NOT NULL REFERENCES public.metas_retos(id) ON DELETE CASCADE,
  conductor_uid TEXT NOT NULL,
  viajes_completados INTEGER NOT NULL DEFAULT 0,
  completado BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (reto_id, conductor_uid)
);

CREATE INDEX IF NOT EXISTS idx_metas_retos_estado ON public.metas_retos (estado, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_conductor_retos_progreso_uid ON public.conductor_retos_progreso (conductor_uid, completado);

ALTER TABLE public.usuarios
  ADD COLUMN IF NOT EXISTS comision_especial_porcentaje NUMERIC(4,2),
  ADD COLUMN IF NOT EXISTS comision_especial_hasta TIMESTAMPTZ;

ALTER TABLE public.vehiculos_documentos
  ADD COLUMN IF NOT EXISTS comision_especial_porcentaje NUMERIC(4,2),
  ADD COLUMN IF NOT EXISTS comision_especial_hasta TIMESTAMPTZ;

ALTER TABLE public.metas_retos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conductor_retos_progreso ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "service_role_full_metas_retos" ON public.metas_retos;
CREATE POLICY "service_role_full_metas_retos" ON public.metas_retos
  FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "service_role_full_conductor_retos_progreso" ON public.conductor_retos_progreso;
CREATE POLICY "service_role_full_conductor_retos_progreso" ON public.conductor_retos_progreso
  FOR ALL TO service_role USING (true) WITH CHECK (true);

-- ============================================================================
-- 11. Bucket Privado de Storage: kyc-documentos (selfies, cédulas y documentos)
-- ============================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'kyc-documentos',
  'kyc-documentos',
  FALSE,
  5242880,
  ARRAY['image/jpeg', 'image/jpg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  public = FALSE,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "service_role_kyc_documentos_all" ON storage.objects;
CREATE POLICY "service_role_kyc_documentos_all" ON storage.objects
  FOR ALL TO service_role
  USING (bucket_id = 'kyc-documentos')
  WITH CHECK (bucket_id = 'kyc-documentos');

-- ============================================================================
-- 12. Tabla: viaje_chat (Chat en tiempo real entre pasajero y conductor)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.viaje_chat (
  id BIGSERIAL PRIMARY KEY,
  viaje_id TEXT NOT NULL REFERENCES public.viajes(ride_id) ON DELETE CASCADE,
  sender_uid TEXT NOT NULL REFERENCES public.usuarios(uid) ON DELETE CASCADE,
  sender_role TEXT NOT NULL CHECK (sender_role IN ('passenger', 'driver')),
  sender_name TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_viaje_chat_viaje_id ON public.viaje_chat (viaje_id, created_at ASC);

ALTER TABLE public.viaje_chat ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "service_role_full_viaje_chat" ON public.viaje_chat;
CREATE POLICY "service_role_full_viaje_chat" ON public.viaje_chat
  FOR ALL TO service_role USING (true) WITH CHECK (true);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.viaje_chat;
    EXCEPTION
      WHEN duplicate_object THEN NULL;
    END;
  END IF;
END $$;

