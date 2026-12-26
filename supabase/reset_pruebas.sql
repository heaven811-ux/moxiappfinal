-- ============================================================================
-- Moxi — Limpieza de pruebas (Reiniciar viajes, saldos a $0 y contadores a 0)
-- Conserva cuentas registradas (usuarios), motos (vehiculos_documentos) y KYC.
-- ============================================================================

-- 1. Borrar calificaciones de prueba
DELETE FROM public.calificaciones;

-- 2. Borrar historial de viajes
DELETE FROM public.viajes;

-- 3. Borrar pagos/recibos Wompi de prueba
DELETE FROM public.pagos_wompi;

-- 4. Reiniciar saldos, comisiones, bloqueos y contadores de todos los conductores
UPDATE public.vehiculos_documentos
SET
  unsettled_gross = 0,
  unsettled_commission = 0,
  total_paid_commission = 0,
  prepaid_credit = 0,
  is_blocked = FALSE,
  is_available = FALSE,
  total_rides = 0,
  rating_avg = 5.00,
  last_ride_id = '',
  last_payment_id = '',
  updated_at = NOW();

-- 5. Reiniciar contadores de viajes y calificaciones en usuarios
UPDATE public.usuarios
SET
  total_viajes_completados = 0,
  total_calificaciones = 0,
  calificacion_promedio = 5.00,
  rating_avg = 5.00,
  updated_at = NOW();
