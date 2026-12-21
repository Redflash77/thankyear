// Logo upload checks. Only PNG, JPEG and WebP are accepted (no SVG: SVG files can
// carry scripts). The file's first bytes are checked too, not just its name.

export const MAX_LOGO_BYTES = 1024 * 1024; // 1 MB
export const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

/** Detect the image type from its first bytes. Returns a MIME type or null. */
export function sniffImageType(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  return null;
}

/**
 * Check a File before reading it. Returns an error message, or '' when acceptable.
 * @param {{type:string,size:number,name?:string}} file
 */
export function checkLogoFile(file) {
  if (!file) return 'No file chosen.';
  if (/\.svgz?$/i.test(file.name || '') || file.type === 'image/svg+xml') return 'SVG logos are not supported. Please use a PNG, JPEG or WebP image.';
  if (!LOGO_TYPES.includes(file.type)) return 'Please choose a PNG, JPEG or WebP image.';
  if (file.size > MAX_LOGO_BYTES) return 'That image is larger than 1 MB. Please choose a smaller file.';
  return '';
}

/** Read a File into a data URL after checking its bytes. Resolves to {dataUrl} or {error}. */
export async function readLogoFile(file) {
  const problem = checkLogoFile(file);
  if (problem) return { error: problem };
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const sniffed = sniffImageType(head);
  if (!sniffed || !LOGO_TYPES.includes(sniffed)) return { error: 'That file does not look like a PNG, JPEG or WebP image.' };
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  // Normalize the MIME type in the data URL to the sniffed one.
  return { dataUrl: dataUrl.replace(/^data:[^;,]*/, 'data:' + sniffed) };
}
