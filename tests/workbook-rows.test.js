const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const XLSX = require('xlsx');
const {unzipSync} = require('fflate');
const {openWorkbook} = require('../lib/workbook');
const {recalculate} = require('../lib/recalculate');
const {shiftWorkbookRows} = require('../lib/workbook-rows');

function workbook({dependent = 'SUM(\'Mi hoja\'!$A$12:$A$14)', verticalMerge = false} = {}) {
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([]);
  XLSX.utils.sheet_add_aoa(sheet, [[10, 'primera'], [20, 'segunda'], [30, 'tercera'], ['total']], {origin:'A12'});
  sheet.D15 = {t:'n', v:60, f:'SUM(A12:A14)'};
  sheet.D16 = {t:'s', v:'A13', f:'"A13"'};
  sheet['!ref'] = 'A1:D16';
  sheet['!merges'] = [XLSX.utils.decode_range(verticalMerge ? 'B13:B14' : 'B13:C13')];
  XLSX.utils.book_append_sheet(book, sheet, 'Mi hoja');
  const other = XLSX.utils.aoa_to_sheet([[60]]);
  other.A1.f = dependent;
  XLSX.utils.book_append_sheet(book, other, 'Revisión');
  book.Workbook = {Names:[{Name:'_xlnm.Print_Area', Sheet:0, Ref:"'Mi hoja'!$A$1:$D$16"}]};
  return XLSX.write(book, {type:'buffer', bookType:'xlsx'});
}

test('insertar una fila desplaza fórmulas y combinaciones, y actualiza el área de impresión', () => {
  const source = workbook();
  const inserted = shiftWorkbookRows(source, {sheet:'Mi hoja', row:13, action:'insert'});
  const result = XLSX.read(inserted, {type:'buffer'});
  const sheet = result.Sheets['Mi hoja'];
  assert.equal(sheet.A12.v, 10);
  assert.equal(sheet.A13, undefined);
  assert.equal(sheet.A14.v, 20);
  assert.equal(sheet.D16.f, 'SUM(A12:A15)');
  assert.equal(sheet.D17.f, '"A13"');
  assert.equal(result.Sheets.Revisión.A1.f, "SUM('Mi hoja'!$A$12:$A$15)");
  assert.deepEqual(sheet['!merges'].map(XLSX.utils.encode_range).sort(), ['B13:C13', 'B14:C14']);
  assert.equal(result.Workbook.Names[0].Ref, "'Mi hoja'!$A$1:$D$17");
});

test('eliminar una fila reduce rangos y conserva las otras filas', () => {
  const updated = shiftWorkbookRows(workbook(), {sheet:'Mi hoja', row:13, action:'delete'});
  const result = XLSX.read(updated, {type:'buffer'});
  const sheet = result.Sheets['Mi hoja'];
  assert.equal(sheet.A13.v, 30);
  assert.equal(sheet.D14.f, 'SUM(A12:A13)');
  assert.equal(result.Sheets.Revisión.A1.f, "SUM('Mi hoja'!$A$12:$A$13)");
});

test('impide borrar celdas referenciadas y el origen de combinaciones verticales', () => {
  assert.throws(() => shiftWorkbookRows(workbook({dependent:"'Mi hoja'!A13"}), {sheet:'Mi hoja', row:13, action:'delete'}), /referenciada/);
  assert.throws(() => shiftWorkbookRows(workbook({verticalMerge:true}), {sheet:'Mi hoja', row:13, action:'delete'}), /celda combinada/);
  assert.throws(() => shiftWorkbookRows(workbook(), {sheet:'Mi hoja', row:8, action:'insert'}), /a partir de la 10/);
});

test('inserta y elimina una fila en la guía de referencia y recalcula las celdas desplazadas', t => {
  const filename = 'C:/Users/molin/Downloads/GUIA DE REFERENCIA.xlsx';
  if (!fs.existsSync(filename)) return t.skip('Guía de referencia no disponible');
  const source = fs.readFileSync(filename);
  const withBatch = openWorkbook(source).apply([{sheet:'1', address:'G4', value:'500', type:'number'}]);
  const inserted = shiftWorkbookRows(withBatch, {sheet:'1', row:15, action:'insert'});
  const calculated = recalculate(inserted);
  const result = XLSX.read(calculated, {type:'buffer'});
  assert.equal(result.Sheets['1'].I14.v, 2.5);
  assert.equal(result.Sheets['1'].I16.v, 12.5);
  assert.equal(result.Sheets['1'].I16.f, 'L16*$G$4');
  const originalSheet = openWorkbook(source).inspect('1');
  const shiftedSheet = openWorkbook(calculated).inspect('1');
  assert.equal(shiftedSheet.cells.find(cell => cell.address === 'I15').style, originalSheet.cells.find(cell => cell.address === 'I15').style);
  assert.equal(shiftedSheet.rows.find(entry => entry.row === 15).height, originalSheet.rows.find(entry => entry.row === 15).height);
  assert.deepEqual(shiftedSheet.images, originalSheet.images);
  const restored = shiftWorkbookRows(calculated, {sheet:'1', row:15, action:'delete'});
  assert.equal(XLSX.read(recalculate(restored), {type:'buffer'}).Sheets['1'].I15.v, 12.5);
  assert.throws(() => shiftWorkbookRows(withBatch, {sheet:'1', row:15, action:'delete'}), /referenciada/);
  const deleted = shiftWorkbookRows(withBatch, {sheet:'1', row:25, action:'delete'});
  const remaining = openWorkbook(deleted).inspect('1');
  const note = originalSheet.cells.find(cell => cell.row === 26 && cell.value);
  assert.equal(remaining.cells.find(cell => cell.row === 25 && cell.col === note.col).value, note.value);
  const originalZip = unzipSync(source);
  const changedZip = unzipSync(restored);
  for (const key of Object.keys(originalZip).filter(key => /^(xl\/media\/|xl\/embeddings\/)/.test(key))) {
    assert.deepEqual(changedZip[key], originalZip[key], key);
  }
  assert.deepEqual(fs.readFileSync(filename), source);
});
