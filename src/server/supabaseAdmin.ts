import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export const KYC_BUCKET_NAME = 'kyc-documentos';

let adminClient: SupabaseClient | null = null;
let cachedKeySignature = '';

export function isSupabaseConfigured(): boolean {
  return Boolean(
    (process.env.SUPABASE_URL || '').trim() &&
      (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim()
  );
}

const SUPABASE_FETCH_TIMEOUT_MS = 15_000;

function fetchWithServerTimeout(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error('Tiempo de espera agotado al conectar con Supabase.'));
  }, SUPABASE_FETCH_TIMEOUT_MS);

  const callerSignal = init?.signal;
  const onCallerAbort = () => controller.abort(callerSignal?.reason);
  if (callerSignal) {
    if (callerSignal.aborted) {
      controller.abort(callerSignal.reason);
    } else {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  return fetch(input, { ...init, signal: controller.signal }).finally(() => {
    clearTimeout(timer);
    if (callerSignal) {
      callerSignal.removeEventListener('abort', onCallerAbort);
    }
  });
}

export function getSupabaseAdmin(): SupabaseClient {
  const url = (process.env.SUPABASE_URL || '').trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

  if (!url || !serviceRoleKey) {
    throw new Error(
      'Faltan credenciales de Supabase (SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY) en los Secretos del proyecto.'
    );
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    throw new Error('La variable SUPABASE_URL no tiene un formato de URL válido.');
  }

  if (parsedUrl.protocol !== 'https:') {
    throw new Error('SUPABASE_URL debe usar HTTPS.');
  }

  const sig = `${url}::${serviceRoleKey.slice(-8)}`;
  if (!adminClient || cachedKeySignature !== sig) {
    adminClient = createClient(url, serviceRoleKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
      global: {
        fetch: fetchWithServerTimeout,
      },
    });
    cachedKeySignature = sig;
  }

  return adminClient;
}
