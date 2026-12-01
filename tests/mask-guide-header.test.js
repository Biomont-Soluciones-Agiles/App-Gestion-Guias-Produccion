const {test}=require('node:test');
const assert=require('node:assert/strict');
const {maskGuideHeader,batchField}=require('../lib/mask-guide-header');

test('oculta contenido e imágenes del encabezado sin afectar el cuerpo',()=>{
  const sheet={cells:[{row:1,col:5,value:'GUÍA DE ENVASADO'},{row:8,col:3,value:'Firma'},{row:14,col:3,value:'Producto'}],images:[{id:'header',from:{row:8,col:2}},{id:'body',from:{row:14,col:2}}]};
  const result=maskGuideHeader(sheet);
  assert.equal(result.headerMasked,true);
  assert.deepEqual(result.cells.map(c=>c.value),['Producto']);
  assert.deepEqual(result.images.map(i=>i.id),['body']);
  assert.equal(sheet.cells.length,3);
});

test('conserva hojas que no tienen encabezado de guía',()=>{
  const sheet={cells:[{row:1,col:1,value:'Historial de cambio'}],images:[]};
  assert.equal(maskGuideHeader(sheet),sheet);
});

test('oculta el encabezado en las hojas de la guía de referencia sin modificar el archivo', t=>{
  const fs=require('node:fs');
  const filename='C:/Users/molin/Downloads/GUIA DE REFERENCIA.xlsx';
  if(!fs.existsSync(filename)) return t.skip('Guía de referencia no disponible');
  const {openWorkbook}=require('../lib/workbook');
  const book=openWorkbook(fs.readFileSync(filename));
  assert.deepEqual(batchField(book.inspect(book.sheets[0])),{sheet:book.sheets[0],value:'xx'});
  for(const name of book.sheets) {
    const sheet=book.inspect(name),masked=maskGuideHeader(sheet);
    assert.equal(masked.headerMasked,true,`Falta el encabezado en ${name}`);
    assert.ok(masked.cells.every(c=>c.row>8 || c.col>11));
    assert.ok(masked.images.every(i=>i.from.row>8 || i.from.col>11));
    assert.deepEqual(masked.cells.filter(c=>c.row>8),sheet.cells.filter(c=>c.row>8));
  }
});
