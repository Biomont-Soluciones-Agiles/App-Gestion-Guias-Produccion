const path = require('node:path').posix;
const { fail } = require('./request-state');

const maxRowIndex = 1048575;
const spreadsheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const officeRelationships = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

const children = node => Array.from(node.childNodes).filter(child => child.nodeType === 1);
const child = (node, name) => children(node).find(element => element.localName === name);
const all = (node, name) => Array.from(node.getElementsByTagNameNS('*', name));
const cannotMove = message => fail(422, message);

function readRow(marker) {
  const value = marker?.textContent.trim();
  if (!/^\d+$/.test(value || '') || Number(value) > maxRowIndex) {
    throw cannotMove('El Excel contiene un objeto con una posición de fila no compatible.');
  }
  return Number(value);
}

function relatedPart(worksheetPath, reference, files, read) {
  const dir = path.dirname(worksheetPath);
  const relPath = path.join(dir, '_rels', path.basename(worksheetPath) + '.rels');
  const id = reference.getAttributeNS(officeRelationships, 'id') || reference.getAttribute('r:id');
  const relation = files[relPath] && all(read(relPath), 'Relationship').find(link => link.getAttribute('Id') === id);
  const target = relation?.getAttribute('Target');
  if (!target || relation.getAttribute('TargetMode') === 'External') {
    throw cannotMove('El archivo tiene un dibujo o un objeto sin una ubicación interna válida.');
  }
  const result = target.startsWith('/') ? target.slice(1) : path.normalize(path.join(dir, target));
  if (!files[result]) throw cannotMove('No se encontró un dibujo de la hoja.');
  return result;
}

function rowHeightInPoints(worksheet, row) {
  const node = all(worksheet, 'row').find(entry => Number(entry.getAttribute('r')) === row);
  if (node && ['true', '1'].includes(node.getAttribute('hidden'))) return 0;
  return Number(node?.getAttribute('ht') || all(worksheet, 'sheetFormatPr')[0]?.getAttribute('defaultRowHeight') || 15);
}

function moveDrawing(drawing, index, action, rowHeightPoints) {
  let changed = false;
  const anchors = ['oneCellAnchor', 'twoCellAnchor'].flatMap(name => all(drawing, name));
  for (const anchor of anchors) {
    const from = child(anchor, 'from');
    const to = child(anchor, 'to');
    const start = readRow(from && child(from, 'row'));
    const end = to ? readRow(child(to, 'row')) : start;
    const endOffset = Number(to && child(to, 'rowOff')?.textContent);
    const lastOccupied = end > start && endOffset === 0 ? end - 1 : end;
    if (lastOccupied < index) continue;
    if (anchor.getAttribute('editAs') === 'absolute') {
      throw cannotMove('Esta fila desplazaría un objeto con posición fija. Selecciona otra fila.');
    }
    if (index > start || (action === 'delete' && index === start)) {
      throw cannotMove('La fila forma parte de un dibujo de la guía. Selecciona otra fila.');
    }
    const delta = action === 'insert' ? 1 : -1;
    if (end + delta > maxRowIndex) throw cannotMove('El dibujo se desplazaría fuera de la hoja.');
    child(from, 'row').textContent = String(start + delta);
    if (to) child(to, 'row').textContent = String(end + delta);

    // Top-level drawing transforms can contain cached absolute coordinates. Group members are relative.
    const object = children(anchor).find(node => ['pic', 'sp', 'graphicFrame', 'grpSp', 'cxnSp'].includes(node.localName));
    const properties = object && (child(object, 'spPr') || child(object, 'grpSpPr') || object);
    const transform = properties && child(properties, 'xfrm');
    const offset = transform && child(transform, 'off');
    const y = offset?.getAttribute('y');
    if (/^\d+$/.test(y || '') && Number(y) > 0) {
      if (!Number.isFinite(rowHeightPoints) || rowHeightPoints < 0) {
        throw cannotMove('No se pudo comprobar la altura de la fila para desplazar el dibujo.');
      }
      const next = Number(y) + delta * Math.round(rowHeightPoints * 12700);
      if (next < 0) throw cannotMove('No se pudo comprobar la posición del dibujo después del cambio de fila.');
      offset.setAttribute('y', String(next));
    }
    changed = true;
  }
  return changed;
}

function checkLegacyDrawing(drawing, index) {
  if (all(drawing, 'shape').some(shape => !child(shape, 'ClientData'))) {
    throw cannotMove('La hoja contiene un dibujo antiguo cuya posición no se puede comprobar.');
  }
  for (const data of all(drawing, 'ClientData')) {
    const values = child(data, 'Anchor')?.textContent.trim().split(',').map(value => value.trim());
    const noteRow = child(data, 'Row');
    if (values?.length !== 8 || values.some(value => !/^\d+$/.test(value)) || Number(values[6]) >= index ||
        (noteRow && readRow(noteRow) >= index)) {
      throw cannotMove('Esta fila desplazaría un objeto antiguo de Excel. Selecciona otra fila.');
    }
  }
}

function checkEmbeddedObjects(worksheet, index) {
  const inspected = new Set();
  const objects = all(worksheet, 'oleObject');
  for (const object of objects) {
    const anchor = all(object, 'anchor')[0];
    if (!anchor) continue;
    const to = child(anchor, 'to');
    if (!to || readRow(child(to, 'row')) >= index) {
      throw cannotMove('Esta fila desplazaría un objeto incrustado de Excel. Selecciona otra fila.');
    }
    inspected.add(object.getAttribute('shapeId'));
  }
  if (objects.some(object => !object.getAttribute('shapeId') || !inspected.has(object.getAttribute('shapeId'))) ||
      all(worksheet, 'controls').length) {
    throw cannotMove('La hoja contiene un objeto incrustado cuya ubicación no se puede comprobar.');
  }
}

function shiftRowAttachments({ files, read, write, worksheetPath, worksheet, row, action, rowHeightPoints }) {
  const index = row - 1;
  if (Object.keys(files).some(name => /^xl\/charts\//i.test(name))) {
    throw cannotMove('El Excel contiene gráficos cuyo origen puede cambiar al mover una fila.');
  }

  // Consolidation can link the edited sheet from a different sheet in the same workbook.
  for (const file of Object.keys(files).filter(name => /^xl\/worksheets\/[^/]+\.xml$/i.test(name))) {
    const sheet = file === worksheetPath ? worksheet : read(file);
    if (all(sheet, 'dataRef').length) throw cannotMove('El Excel usa una consolidación de datos que puede cambiar al mover una fila.');
  }

  checkEmbeddedObjects(worksheet, index);
  for (const reference of all(worksheet, 'legacyDrawing')) {
    checkLegacyDrawing(read(relatedPart(worksheetPath, reference, files, read)), index);
  }
  const height = rowHeightPoints ?? rowHeightInPoints(worksheet, row);
  for (const reference of Array.from(worksheet.getElementsByTagNameNS(spreadsheet, 'drawing'))) {
    const file = relatedPart(worksheetPath, reference, files, read);
    const drawing = read(file);
    if (moveDrawing(drawing, index, action, height)) write(file, drawing);
  }
}

module.exports = { shiftRowAttachments };
