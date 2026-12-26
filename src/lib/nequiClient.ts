import { getActiveAuthHeaders } from './authSession';

export type WompiTransactionStatus = 'PENDING' | 'APPROVED' | 'DECLINED' | 'ERROR';

export interface WompiConfigResponse {
  configured: boolean;
  env: 'sandbox' | 'production';
  paymentLinkUrl?: string;
}

export interface WompiTransactionRecord {
  id: number;
  referencia_unica: string;
  usuario_id: string;
  placa: string;
  tipo_pago: 'prepayment' | 'settlement';
  monto_en_centavos: number;
  celular_nequi: string;
  estado: WompiTransactionStatus;
  wompi_transaction_id: string;
  webhook_verificado: boolean | number;
  aplicado_en_plataforma: boolean | number;
  fecha_creacion: string;
  fecha_actualizacion: string;
  fecha_aprobacion: string | null;
}

const INVALID_FORMAT_MSG =
  'El formato del comprobante de Wompi no es válido. Verifica el código e inténtalo de nuevo.';

function normalizeClientError(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  if (
    /expected pattern|did not match|unexpected token|json/i.test(raw)
  ) {
    return INVALID_FORMAT_MSG;
  }
  return raw.trim() || fallback;
}

async function parseJsonSafely<T>(res: Response): Promise<T | null> {
  const rawText = await res.text();
  if (!rawText) return null;
  try {
    return JSON.parse(rawText) as T;
  } catch {
    return null;
  }
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  return getActiveAuthHeaders('Debes iniciar sesión para realizar pagos con Nequi.');
}

export async function fetchWompiNequiConfig(): Promise<WompiConfigResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/pagos/nequi/config', { headers });
  const data = await parseJsonSafely<WompiConfigResponse & { error?: string }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || 'No se pudo consultar la configuración de pagos.');
  }
  return data;
}

export async function createWompiNequiPayment(params: {
  celularNequi: string;
  montoCop: number;
  placa: string;
  tipoPago: 'prepayment' | 'settlement';
}): Promise<WompiTransactionRecord> {
  try {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/pagos/nequi', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    const data = await parseJsonSafely<WompiTransactionRecord & { error?: string }>(res);
    if (!res.ok || !data) {
      throw new Error(data?.error || 'No se pudo iniciar el cobro push con Nequi.');
    }
    return data;
  } catch (err) {
    throw new Error(normalizeClientError(err, 'No se pudo iniciar el cobro push con Nequi.'));
  }
}

export async function getWompiNequiTransaction(referencia: string): Promise<WompiTransactionRecord> {
  try {
    const headers = await getAuthHeaders();
    const res = await fetch(`/api/pagos/nequi/${encodeURIComponent(referencia)}`, { headers });
    const data = await parseJsonSafely<WompiTransactionRecord & { error?: string }>(res);
    if (!res.ok || !data) {
      throw new Error(data?.error || 'No se pudo consultar el estado de la transacción.');
    }
    return data;
  } catch (err) {
    throw new Error(normalizeClientError(err, 'No se pudo consultar el estado de la transacción.'));
  }
}

export async function confirmWompiTransactionApplied(
  referencia: string
): Promise<WompiTransactionRecord> {
  try {
    const headers = await getAuthHeaders();
    const res = await fetch(`/api/pagos/nequi/${encodeURIComponent(referencia)}/confirm-applied`, {
      method: 'POST',
      headers,
    });
    const data = await parseJsonSafely<WompiTransactionRecord & { error?: string }>(res);
    if (!res.ok || !data) {
      throw new Error(data?.error || 'No se pudo confirmar la aplicación del pago.');
    }
    return data;
  } catch (err) {
    throw new Error(normalizeClientError(err, 'No se pudo confirmar la aplicación del pago.'));
  }
}

export async function verifyWompiTransaction(params: {
  wompiTransactionId: string;
  montoCop: number;
  placa: string;
  tipoPago: 'prepayment' | 'settlement';
}): Promise<WompiTransactionRecord> {
  try {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/pagos/wompi/verificar', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    const data = await parseJsonSafely<WompiTransactionRecord & { error?: string }>(res);
    if (!res.ok || !data) {
      throw new Error(
        data?.error || (res.status === 404 ? INVALID_FORMAT_MSG : 'Comprobante inválido o no aprobado por Wompi')
      );
    }
    return data;
  } catch (err) {
    throw new Error(normalizeClientError(err, INVALID_FORMAT_MSG));
  }
}
