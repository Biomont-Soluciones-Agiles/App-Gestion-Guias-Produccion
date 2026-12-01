// The production-guide header occupies columns A:K and rows 1:8.
function hasGuideHeader(sheet) {
  return sheet.cells.some(cell => cell.row <= 8 && /(?:gu[ií]a de (?:fabricaci[oó]n|envasado|acondicionado)|elaborado por|revisado por|aprobado por)/i.test(cell.value || ''));
}
function batchField(sheet) {
  const label=sheet.cells.find(cell=>cell.address==='E4')?.value || '';
  const normalized=label.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  if (!normalized.includes('tamano') || !normalized.includes('lote')) return null;
  const value=sheet.cells.find(cell=>cell.address==='G4');
  if (sheet.protected || value?.locked) return null;
  return {sheet:sheet.name,value:value?.value || ''};
}
function maskGuideHeader(sheet) {
  if (!hasGuideHeader(sheet)) return sheet;
  return {...sheet, headerMasked:true,
    cells:sheet.cells.filter(cell=>!(cell.row<=8 && cell.col<=11)),
    images:sheet.images.filter(image=>!(image.from.row<=8 && image.from.col<=11 && (!image.to || (image.to.row>=1 && image.to.col>=1))))};
}
module.exports={hasGuideHeader,maskGuideHeader,batchField};
