const test=require('node:test');
const assert=require('node:assert/strict');
const XLSX=require('xlsx');
const {stampSignature}=require('../lib/signature-stamp');
const {openWorkbook}=require('../lib/workbook');
const {decorateRouteWorkbook}=require('../lib/route-workbook');

test('coloca firmas en la guía y conserva todas las personas sin duplicar la imagen',async()=>{
  const book=XLSX.utils.book_new();
  const rows=Array.from({length:9},()=>Array(11).fill(''));
  rows[5][1]='Elaborado por:';rows[5][5]='Revisado por:';rows[5][7]='Aprobado por:';
  rows[6][1]='Anterior';rows[6][5]='Anterior';rows[6][7]='Anterior';
  const sheet=XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(book,sheet,'Guía');
  const source=XLSX.write(book,{type:'buffer',bookType:'xlsx'});
  const signers=[{display_name:'Ana Prueba',signed_at:'2026-11-25T18:00:00Z'},{display_name:'José Prueba',signed_at:'2026-11-25T19:00:00Z'}];
  const first=await stampSignature(source,'Revision',[signers[0]]);
  const second=await stampSignature(first,'Revision',signers);
  const view=openWorkbook(second).inspect('Guía');
  assert.equal(view.cells.find(c=>c.address==='F7').value,'Ana Prueba / José Prueba');
  assert.equal(view.images.filter(image=>image.name==='BiomontFirma_Revision').length,1);
});
test('muestra los participantes seleccionados y conserva las firmas ya realizadas',async()=>{
  const book=XLSX.utils.book_new(),rows=Array.from({length:9},()=>Array(11).fill(''));
  rows[5][1]='Elaborado por:';rows[5][5]='Revisado por:';rows[5][7]='Aprobado por:';
  rows[6][1]='Antiguo';rows[6][5]='Antiguo';rows[6][7]='Antiguo';
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(rows),'Guía');
  const members=[{step:'Elaborador',display_name:'Manuel Olin',signed_at:'2026-11-25T18:00:00Z'},{step:'Revision',display_name:'José Núñez',signed_at:null},{step:'Aprobacion',display_name:'María Pérez',signed_at:null}];
  const result=await decorateRouteWorkbook(XLSX.write(book,{type:'buffer',bookType:'xlsx'}),members);
  const view=openWorkbook(result).inspect('Guía');
  for(const [address,name] of [['B7','Manuel Olin'],['F7','José Núñez'],['H7','María Pérez']]) assert.equal(view.cells.find(cell=>cell.address===address).value,name);
  assert.equal(view.images.filter(image=>image.name==='BiomontFirma_Elaborador').length,1);
});
test('rechaza una guía sin los recuadros esperados',async()=>{
  const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['Guía']]),'Hoja');
  await assert.rejects(stampSignature(XLSX.write(book,{type:'buffer',bookType:'xlsx'}),'Elaborador',[{display_name:'Ana',signed_at:'2026-11-25T18:00:00Z'}]),/áreas de firma/);
});
test('la última firma fija la fecha de autorización en hora peruana y actualiza las demás hojas',async t=>{
  const fs=require('node:fs');
  const filename='C:/Users/molin/Downloads/GUIA DE REFERENCIA.xlsx';
  if(!fs.existsSync(filename)) return t.skip('Guía de referencia no disponible');
  const members=[
    {step:'Elaborador',display_name:'Ana',signed_at:'2026-12-01T20:00:00Z'},
    {step:'Revision',display_name:'Luis',signed_at:'2026-12-01T21:00:00Z'},
    {step:'Aprobacion',display_name:'María',signed_at:'2026-12-02T03:30:00Z'}
  ];
  const original=fs.readFileSync(filename);
  const intermediate=await decorateRouteWorkbook(original,members.map((m,i)=>i===2?{...m,signed_at:null}:m));
  assert.equal(openWorkbook(intermediate).inspect('1').cells.find(c=>c.address==='I5').value,'XX/XX/XXXX');
  const completed=await decorateRouteWorkbook(original,members);
  const book=openWorkbook(completed);
  assert.equal(book.inspect('1').cells.find(c=>c.address==='I5').value,'01/12/2026');
  assert.equal(book.inspect('2').cells.find(c=>c.address==='H5').value,'01/12/2026');
  assert.deepEqual(fs.readFileSync(filename),original);
});
