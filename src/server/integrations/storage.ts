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

// Fotos de recompensas: mismo bucket privado, bajo el prefijo "recompensas/".
export const REWARD_IMAGE_PREFIX = "recompensas";

export async function uploadRewardImage(path: string, file: File) {
  return uploadVisitFile(path, file);
}

export async function removeStorageFile(path: string) {
  const supabase = client();
  if (!supabase) return;
  const { error } = await supabase.storage.from(BUCKET).remove([path]);
  if (error) throw error;
}

// URLs firmadas para mostrar las fotos al renderizar. Nunca rompe la página:
// sin storage o ante un error, simplemente no hay foto.
export async function signedFileUrls(paths: (string | null)[], seconds = 3600): Promise<Map<string, string>> {
  const urls = new Map<string, string>();
  const wanted = [...new Set(paths.filter((p): p is string => Boolean(p)))];
  const supabase = client();
  if (!supabase || wanted.length === 0) return urls;
  try {
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrls(wanted, seconds);
    if (error) throw error;
    for (const item of data) if (item.path && item.signedUrl) urls.set(item.path, item.signedUrl);
  } catch (error) {
    console.error("No se pudieron firmar las fotos de recompensas", error);
  }
  return urls;
}

export async function signedVisitFileUrl(path: string, seconds = 120) {
  const supabase = client();
  if (!supabase) return null;
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, seconds);
  if (error) throw error;
  return data.signedUrl;
}
