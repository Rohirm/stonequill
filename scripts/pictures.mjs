// Turning canvases into stored pictures.
const failed = () => game.i18n.localize('STONEQUILL.SaveFailed');

// toBlob copies the pixels before it returns, so the caller may reuse or empty the canvas while this is pending.
export const encode = (cv, quality) => new Promise((res, rej) => cv.toBlob(b => b ? res(b) : rej(new Error(failed())), 'image/webp', quality));

// A browser without WebP support produces PNG.
export async function upload(blob, dir, base) {
  const name = `${base}.${blob.type === 'image/webp' ? 'webp' : 'png'}`;
  const r = await foundry.applications.apps.FilePicker.implementation.upload('data', dir, new File([blob], name, { type: blob.type }), {}, { notify: false });
  // Foundry answers {} when the request itself fails (network error, proxy page), so only a path proves the file was stored.
  if (!r?.path) throw new Error(r?.message ?? failed());
  return r.path;
}

// Names a picture by its pixels, so an unchanged one is recognised before the slow encoding.
export function pixelMark({ width, height, data }) {
  const words = new Uint32Array(data.buffer, data.byteOffset, data.length / 4);
  let h = Math.imul(width, 0x01000193) ^ height, k = 0x9e3779b9;
  for (let i = 0; i < words.length; i++) { h = Math.imul(h ^ words[i] ^ (h >>> 15), 0x01000193); k = Math.imul(k ^ words[i], 0x85ebca6b) ^ (k >>> 15); }
  return ((h >>> 0).toString(36) + (k >>> 0).toString(36)).slice(0, 12);
}

// The pictures already in a folder: name without extension -> path.
export async function storedPictures(dir) {
  const { files } = await foundry.applications.apps.FilePicker.implementation.browse('data', dir);
  return new Map(files.map(path => [decodeURIComponent(path.split('/').pop()).replace(/\.(webp|png)$/, ''), path]));
}
