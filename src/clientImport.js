import { normalizePhone } from './phone.js';

function parseRecords(source, delimiter) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quoted) {
      if (character === '"' && source[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        field += character;
      }
    } else if (character === '"' && field.length === 0) {
      quoted = true;
    } else if (character === delimiter) {
      row.push(field);
      field = '';
    } else if (character === '\n' || character === '\r') {
      if (character === '\r' && source[index + 1] === '\n') index += 1;
      row.push(field);
      if (row.some(value => value.trim())) rows.push(row);
      row = [];
      field = '';
    } else {
      field += character;
    }
  }
  row.push(field);
  if (row.some(value => value.trim())) rows.push(row);
  return rows;
}

function chooseDelimiter(source) {
  const firstLine = source.split(/\r?\n/, 1)[0] || '';
  const counts = ['\t', ';', ','].map(delimiter => {
    let quoted = false;
    let count = 0;
    for (let index = 0; index < firstLine.length; index += 1) {
      if (firstLine[index] === '"' && firstLine[index + 1] === '"') index += 1;
      else if (firstLine[index] === '"') quoted = !quoted;
      else if (!quoted && firstLine[index] === delimiter) count += 1;
    }
    return { delimiter, count };
  });
  return counts.sort((left, right) => right.count - left.count)[0].delimiter;
}

export function parseClientImport(source) {
  const text = String(source || '').replace(/^\uFEFF/, '');
  if (!text.trim()) return [];
  const records = parseRecords(text, chooseDelimiter(text));
  if (!records.length) return [];
  const headers = records[0].map(value => value.trim().toLocaleLowerCase('fr-FR')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
  const nameIndex = headers.findIndex(value => value.includes('nom'));
  const phoneIndex = headers.findIndex(value => value.includes('tel'));
  const hasHeader = nameIndex >= 0 && phoneIndex >= 0;
  const indexes = hasHeader ? [nameIndex, phoneIndex] : [0, 1];
  const seen = new Set();
  return records.slice(hasHeader ? 1 : 0).map((record, index) => {
    const nom = String(record[indexes[0]] || '').trim();
    const tel = String(record[indexes[1]] || '').trim();
    const identifiant = normalizePhone(tel);
    const line = index + (hasHeader ? 2 : 1);
    if (!nom) return { line, nom, tel, identifiant, status: 'invalid', reason: 'Nom manquant.' };
    if (!identifiant) return { line, nom, tel, identifiant, status: 'invalid', reason: 'Téléphone invalide.' };
    if (seen.has(identifiant)) {
      return { line, nom, tel, identifiant, status: 'duplicate', reason: 'Téléphone déjà présent dans ce fichier.' };
    }
    seen.add(identifiant);
    return { line, nom, tel: identifiant, identifiant, status: 'valid', reason: '' };
  });
}
