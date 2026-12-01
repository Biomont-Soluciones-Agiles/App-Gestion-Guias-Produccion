const { test } = require('node:test');
const assert = require('node:assert/strict');
const { existsSync, readFileSync } = require('node:fs');
const { unzipSync, strFromU8, strToU8 } = require('fflate');
const { DOMParser, XMLSerializer } = require('@xmldom/xmldom');
const { shiftRowAttachments } = require('../lib/workbook-row-objects');

const reference = 'C:/Users/molin/Downloads/GUIA DE REFERENCIA.xlsx';
const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const drawing = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing';
const part = 'xl/worksheets/sheet1.xml';
const drawingPart = 'xl/drawings/drawing1.xml';
const elements = (doc, name) => Array.from(doc.getElementsByTagNameNS('*', name));

function modify(files, worksheetPath, row, action, rowHeightPoints) {
  const read = name => new DOMParser().parseFromString(strFromU8(files[name]), 'application/xml');
  const write = (name, doc) => { files[name] = strToU8(new XMLSerializer().serializeToString(doc)); };
  shiftRowAttachments({ files, read, write, worksheetPath, worksheet: read(worksheetPath), row, action, rowHeightPoints });
  return read;
}

function fixture() {
  const xml = {
    [part]: `<worksheet xmlns="${main}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><drawing r:id="rId1"/></worksheet>`,
    'xl/worksheets/_rels/sheet1.xml.rels': '<Relationships><Relationship Id="rId1" Target="../drawings/drawing1.xml"/></Relationships>',
    [drawingPart]: `<xdr:wsDr xmlns:xdr="${drawing}" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><xdr:twoCellAnchor><xdr:from><xdr:row>10</xdr:row></xdr:from><xdr:to><xdr:row>12</xdr:row><xdr:rowOff>300</xdr:rowOff></xdr:to><xdr:pic><xdr:spPr><a:xfrm><a:off y="1905000"/></a:xfrm></xdr:spPr></xdr:pic></xdr:twoCellAnchor></xdr:wsDr>`
  };
  return Object.fromEntries(Object.entries(xml).map(([name, content]) => [name, strToU8(content)]));
}

test('mueve los dos puntos del dibujo al insertar y restaura sus coordenadas al borrar', () => {
  const files = fixture();
  const read = modify(files, part, 10, 'insert', 20);
  const rows = () => elements(read(drawingPart), 'row').map(node => Number(node.textContent));
  const y = () => Number(elements(read(drawingPart), 'off')[0].getAttribute('y'));
  assert.deepEqual(rows(), [11, 13]);
  assert.equal(y(), 2159000);
  modify(files, part, 10, 'delete', 20);
  assert.deepEqual(rows(), [10, 12]);
  assert.equal(y(), 1905000);
});

test('rechaza borrar una fila dentro del dibujo sin reescribir su archivo', () => {
  const files = fixture();
  const original = files[drawingPart];
  assert.throws(() => modify(files, part, 12, 'delete', 15), /forma parte de un dibujo/);
  assert.equal(files[drawingPart], original);
});

test('la guía de referencia conserva sus imágenes y objetos incrustados anteriores a la fila', { skip: !existsSync(reference) }, () => {
  const files = unzipSync(readFileSync(reference));
  const logo = files['xl/embeddings/oleObject1.bin'];
  const legacy = files['xl/drawings/vmlDrawing1.vml'];
  const signs = files[drawingPart];
  modify(files, part, 14, 'insert', 15);
  assert.equal(files['xl/embeddings/oleObject1.bin'], logo);
  assert.equal(files['xl/drawings/vmlDrawing1.vml'], legacy);
  assert.equal(files[drawingPart], signs);

  const read = modify(files, 'xl/worksheets/sheet4.xml', 14, 'insert', 15);
  const movedDrawing = elements(read('xl/drawings/drawing4.xml'), 'twoCellAnchor');
  const readRows = anchor => elements(anchor, 'row').map(node => Number(node.textContent) + 1);
  assert.deepEqual(movedDrawing.map(readRows), [[1, 2], [42, 43], [8, 9]]);
});
