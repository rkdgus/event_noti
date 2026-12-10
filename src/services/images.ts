export class ImageError extends Error {}

const TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const IMG_KEY_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function saveImage(kv: KVNamespace, file: File): Promise<string> {
  if (!TYPES.includes(file.type)) throw new ImageError('JPG, PNG, WebP 사진만 올릴 수 있어요.');
  if (file.size > MAX_IMAGE_BYTES) throw new ImageError('사진은 5MB 이하만 올릴 수 있어요.');
  const id = crypto.randomUUID();
  await kv.put(`img/${id}`, await file.arrayBuffer(), { metadata: { type: file.type } });
  return `/img/${id}`;
}

export async function loadImage(kv: KVNamespace, key: string) {
  if (!IMG_KEY_RE.test(key)) return null;
  const r = await kv.getWithMetadata<{ type?: string }>(`img/${key}`, 'arrayBuffer');
  if (!r.value) return null;
  const type = r.metadata?.type;
  return { body: r.value, type: type && TYPES.includes(type) ? type : 'application/octet-stream' };
}
