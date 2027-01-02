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
