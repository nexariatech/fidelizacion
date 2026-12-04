import "server-only";
import { createClient } from "@supabase/supabase-js";

// Archivos de visitas en Supabase Storage, bucket privado. Sube y firma URLs
// el servidor con la clave secreta (SUPABASE_SECRET_KEY), después de chequear
// permisos en nuestro código; el navegador nunca recibe la clave.
const BUCKET = "visitas";

function client() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export function isStorageEnabled() {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && (process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY));
}

let bucketReady = false;

async function ensureBucket(supabase: NonNullable<ReturnType<typeof client>>) {
  if (bucketReady) return;
  const { data } = await supabase.storage.getBucket(BUCKET);
  if (!data) {
    const { error } = await supabase.storage.createBucket(BUCKET, { public: false, fileSizeLimit: 4 * 1024 * 1024 });
    if (error && !/already exists/i.test(error.message)) throw error;
  }
  bucketReady = true;
}

export async function uploadVisitFile(path: string, file: File) {
  const supabase = client();
  if (!supabase) throw new Error("Storage no configurado");
  await ensureBucket(supabase);
  const { error } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type, upsert: false });
  if (error) throw error;
}

export async function signedVisitFileUrl(path: string, seconds = 120) {
  const supabase = client();
  if (!supabase) return null;
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, seconds);
  if (error) throw error;
  return data.signedUrl;
}
