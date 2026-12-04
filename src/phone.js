export function normalizePhone(value) {
  const phone = String(value || '').trim().replace(/[\s.-]/g, '');
  if (/^\+237\d{9}$/.test(phone)) return phone.slice(4);
  if (/^00237\d{9}$/.test(phone)) return phone.slice(5);
  if (/^237\d{9}$/.test(phone)) return phone.slice(3);
  if (/^\d{9}$/.test(phone)) return phone;
  if (/^\+\d+$/.test(phone)) return phone;
  if (/^00\d+$/.test(phone)) return '+' + phone.slice(2);
  return '';
}
