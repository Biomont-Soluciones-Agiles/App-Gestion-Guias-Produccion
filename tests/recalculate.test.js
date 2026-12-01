const test=require('node:test');
const assert=require('node:assert/strict');
const XLSX=require('xlsx');
const {openWorkbook}=require('../lib/workbook');
const {recalculate}=require('../lib/recalculate');

test('conserva errores de fórmula y calcula al corregir el valor de origen',()=>{
  const workbook=XLSX.utils.book_new();
  const sheet=XLSX.utils.aoa_to_sheet([['xx',0.005,null,'referencia']]);
  sheet.C1={t:'e',v:15,f:'A1*B1'};
  XLSX.utils.book_append_sheet(workbook,sheet,'Guía');
  const source=XLSX.write(workbook,{type:'buffer',bookType:'xlsx'});
  const book=openWorkbook(source);
  const text=recalculate(book.apply([{sheet:'Guía',address:'D1',value:'cambio',type:'text'}]));
  assert.equal(openWorkbook(text).inspect('Guía').cells.find(c=>c.address==='C1').value,'#VALUE!');
  const number=recalculate(book.apply([{sheet:'Guía',address:'A1',value:'100',type:'number'}]));
  assert.equal(Number(openWorkbook(number).inspect('Guía').cells.find(c=>c.address==='C1').value),0.5);
});

test('recalcula las cantidades de la guía de referencia sin alterar su archivo original', t=>{
  const fs=require('node:fs');
  const path='C:/Users/molin/Downloads/GUIA DE REFERENCIA.xlsx';
  if(!fs.existsSync(path)) return t.skip('Guía de referencia no disponible');
  const original=fs.readFileSync(path),book=openWorkbook(original);
  const updated=recalculate(book.apply([{sheet:'1',address:'G4',value:'500',type:'number'}]));
  const result=XLSX.read(updated,{type:'buffer',cellFormula:true}).Sheets['1'];
  assert.equal(result.I14.f,'L14*$G$4');
  assert.equal(result.I14.v,2.5);
  assert.equal(result.I15.v,12.5);
  assert.deepEqual(fs.readFileSync(path),original);
});
