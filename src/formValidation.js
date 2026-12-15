export function validateRequiredText(value, label) {
  return String(value ?? '').trim() ? '' : `${label} est obligatoire.`;
}

export function validateChoice(value, choices, label) {
  return choices.includes(value) ? '' : `Choisissez ${label}.`;
}

export function validateNumber(value, label, { required = true, min = -Infinity, max = Infinity, integer = false, decimalPlaces } = {}) {
  const raw = String(value ?? '').trim();
  if (!raw) return required ? `${label} est obligatoire.` : '';
  const number = Number(raw);
  if (!Number.isFinite(number) || (integer && !Number.isSafeInteger(number)) || number < min || number > max) {
    const constraint = integer ? 'un nombre entier valide' : 'un nombre valide';
    return `${label} doit être ${constraint}${Number.isFinite(min) ? ` supérieur ou égal à ${min}` : ''}${Number.isFinite(max) ? ` et inférieur ou égal à ${max}` : ''}.`;
  }
  if (Number.isInteger(decimalPlaces) && decimalPlaces >= 0) {
    const [mantissa, exponentText = '0'] = raw.toLowerCase().split('e');
    const fractionalPart = mantissa.split('.')[1] || '';
    const exponent = Number(exponentText);
    if (fractionalPart.replace(/0+$/, '').length - exponent > decimalPlaces) {
      return `${label} ne peut pas comporter plus de ${decimalPlaces} décimales.`;
    }
  }
  return '';
}

export function validateDate(value, label, { required = true, maxDate } = {}) {
  const raw = String(value ?? '').trim();
  if (!raw) return required ? `${label} est obligatoire.` : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return `${label} n’est pas une date valide.`;
  const [year, month, day] = raw.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return `${label} n’est pas une date valide.`;
  }
  if (maxDate && raw > maxDate) return `${label} ne peut pas être dans le futur.`;
  return '';
}
