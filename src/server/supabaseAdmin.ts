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
    });
    cachedKeySignature = sig;
  }

  return adminClient;
}
