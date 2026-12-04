import qrcode from 'qrcode-generator';

export function trackingUrl(reference) {
  if (typeof reference !== 'string' || !reference.trim()) return null;
  const configuredUrl = import.meta.env.VITE_PUBLIC_APP_URL?.trim();
  const baseUrl = configuredUrl
    ? new URL(configuredUrl)
    : new URL(import.meta.env.BASE_URL, window.location.origin);
  if (!['http:', 'https:'].includes(baseUrl.protocol)) {
    throw new Error('L’URL publique de l’application doit utiliser HTTP ou HTTPS.');
  }
  baseUrl.search = '';
  baseUrl.hash = '/suivi/' + encodeURIComponent(reference.trim());
  return baseUrl.toString();
}

export function qrDataUrl(value) {
  const qr = qrcode(0, 'M');
  qr.addData(value);
  qr.make();
  return qr.createDataURL(3, 0);
}
