const {unzipSync, zipSync, strFromU8, strToU8} = require('fflate');
const {DOMParser, XMLSerializer} = require('@xmldom/xmldom');
const XLSX = require('xlsx');
const path = require('node:path').posix;
const {fail} = require('./request-state');
const {shiftRowAttachments} = require('./workbook-row-objects');

const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const maxRow = 1048576;
const all = (parent, name) => Array.from(parent.getElementsByTagNameNS(ns, name));
const remove = node => node.parentNode.removeChild(node);

const nameToken = String.raw`(?:'(?:[^']|'')+'|[\p{L}\p{N}_.]+)`;
const cellToken = String.raw`\$?[a-z]{1,3}\$?[1-9]\d{0,6}`;
const rowToken = String.raw`\$?[1-9]\d{0,6}`;
const columnToken = String.raw`\$?[a-z]{1,3}`;
const delimiter = String.raw`\s*:\s*`;
const prefix = `(?:${nameToken}!)?`;
const threeDimensional = `(?<![\\p{L}\\p{N}_.\\\\!])${nameToken}${delimiter}${nameToken}!`;
// Consume strings first, then references. Function names and longer identifiers are never cell references.
const tokens = new RegExp([
  String.raw`"(?:[^"]|"")*"`,
  String.raw`#REF!`,
  threeDimensional,
  `(?<![\\p{L}\\p{N}_.\\\\!])${prefix}(?:${cellToken}(?:${delimiter}${prefix}${cellToken})?|${rowToken}${delimiter}${prefix}${rowToken}|${columnToken}${delimiter}${prefix}${columnToken})(?![\\p{L}\\p{N}_.\\\\]|\\s*\\()`,
  `${nameToken}![\\p{L}_.\\\\][\\p{L}\\p{N}_.\\\\]*`,
  String.raw`[!'\[\]]`,
].join('|'), 'giu');
const pointPattern = new RegExp(`^(?:(${nameToken})!)?(\\$?[a-z]{1,3})?(\\$?[1-9]\\d{0,6})?$`, 'iu');

function point(address) {
  const match = pointPattern.exec(address);
  if (!match || (!match[2] && !match[3])) return null;
  const [, qualifier, column = '', row = ''] = match;
  const number = row ? Number(row.replace('$', '')) : null;
  const columnNumber = [...column.replace('$', '').toUpperCase()].reduce((value, letter) => value * 26 + letter.charCodeAt(0) - 64, 0);
  if (number > maxRow || columnNumber > 16384) return null;
  const sheet = qualifier?.startsWith("'") ? qualifier.slice(1, -1).replace(/''/g, "'") : qualifier;
  return {qualifier, column, number, absolute: row.startsWith('$'), sheet};
}

function withRow(address, row) {
  if (!address) throw unsupported();
  if (row > maxRow) throw fail(422, 'El cambio supera el límite de filas de Excel.');
  return `${address.qualifier ? address.qualifier + '!' : ''}${address.column}${address.absolute ? '$' : ''}${row}`;
}

function splitReference(reference) {
  // Quoted sheet names may contain an escaped apostrophe, so avoid splitting inside the qualifier.
  const separator = reference.match(/:(?=(?:[^']|'(?:[^']|'')*')*$)/u);
  if (!separator) return [point(reference)];
  return [point(reference.slice(0, separator.index).trimEnd()), point(reference.slice(separator.index + 1).trimStart())];
}

function shiftedRange(start, end, row, action) {
  if (action === 'insert') return [start >= row ? start + 1 : start, end >= row ? end + 1 : end];
  if (start === row && end === row) return null;
  return [start > row ? start - 1 : start, end >= row ? end - 1 : end];
}

function unsupported() {
  return fail(422, 'Esta hoja contiene referencias u objetos que el editor aún no puede mover con seguridad.');
}

function translateFormula(formula, currentSheet, targetSheet, row, action) {
  return formula.replace(tokens, reference => {
    if (reference.startsWith('"') || /^#REF!$/i.test(reference)) return reference;
    if (reference.length === 1 && "!'[]".includes(reference)) throw unsupported();
    if (reference.endsWith('!')) throw unsupported();
    const points = splitReference(reference);
    const [start, end] = points;
    if (points.length === 2 && (!start || !end)) throw unsupported();
    if (!start) return reference; // Named range with an explicit sheet qualifier.
    if (start.sheet?.includes(':') || (end?.sheet && end.sheet.toLowerCase() !== start.sheet?.toLowerCase())) throw unsupported();
    if (start.number === null) return reference; // Entire columns do not move.
    if (!(start.sheet || currentSheet)) throw unsupported(); // Unqualified workbook-level name can be relative.
    if ((start.sheet || currentSheet).toLowerCase() !== targetSheet.toLowerCase()) return reference;
    const endRow = end?.number ?? start.number;
    const reversed = endRow < start.number;
    const range = shiftedRange(Math.min(start.number, endRow), Math.max(start.number, endRow), row, action);
    if (!range) throw fail(422, `La fila ${row} está referenciada por otra fórmula o rango. Quita esa dependencia antes de eliminarla.`);
    if (reversed) range.reverse();
    if (range[0] === start.number && range[1] === endRow) return reference;
    return withRow(start, range[0]) + (end ? ':' + withRow(end, range[1]) : '');
  });
}

function adjustMerges(doc, row, action, templateRow) {
  const merges = all(doc, 'mergeCell');
  const collection = all(doc, 'mergeCells')[0];
  if (!collection) return;
  const inherited = [];
  for (const merge of merges) {
    const [start, end] = splitReference(merge.getAttribute('ref'));
    if (!start || !end) throw unsupported();
    if (action === 'delete' && start.number === row && end.number > row) {
      throw fail(422, 'La fila contiene el inicio de una celda combinada de varias filas. Descombina esa celda antes de eliminarla.');
    }
    const range = shiftedRange(start.number, end.number, row, action);
    if (!range || (start.column === end.column && range[0] === range[1])) {
      remove(merge);
      continue;
    }
    if (action === 'insert' && start.number === templateRow && end.number === templateRow) {
      inherited.push(withRow(start, row) + ':' + withRow(end, row));
    }
    merge.setAttribute('ref', withRow(start, range[0]) + ':' + withRow(end, range[1]));
  }
  for (const reference of inherited) {
    const merge = doc.createElementNS(ns, 'mergeCell');
    merge.setAttribute('ref', reference);
    collection.appendChild(merge);
  }
  const count = all(collection, 'mergeCell').length;
  if (count) collection.setAttribute('count', String(count));
  else remove(collection);
}

function sheetRows(doc, row, action) {
  const data = all(doc, 'sheetData')[0];
  if (!data) throw unsupported();
  const rows = all(data, 'row');
  const firstAffected = rows.find(node => Number(node.getAttribute('r')) >= row);
  const lastRow = Number(rows.at(-1)?.getAttribute('r'));
  const selected = Number(firstAffected?.getAttribute('r')) === row ? firstAffected : null;
  const template = selected || rows.find(node => Number(node.getAttribute('r')) === row - 1);
  if (!Number.isInteger(lastRow) || (action === 'delete' ? row > lastRow : row > lastRow + 1)) throw fail(400, 'Selecciona una fila dentro del contenido de la hoja.');
  return {data, rows, firstAffected, selected, template};
}

function editSheetRows(doc, row, action, {data, rows, firstAffected, template}) {
  adjustMerges(doc, row, action, Number(template?.getAttribute('r')));
  if (action === 'insert') {
    const newRow = doc.createElementNS(ns, 'row');
    newRow.setAttribute('r', String(row));
    if (template) {
      for (const attribute of ['s', 'customFormat', 'ht', 'customHeight', 'thickTop', 'thickBot']) {
        if (template.hasAttribute(attribute)) newRow.setAttribute(attribute, template.getAttribute(attribute));
      }
      for (const cell of all(template, 'c')) {
        if (!cell.hasAttribute('s')) continue;
        const styled = doc.createElementNS(ns, 'c');
        styled.setAttribute('r', withRow(point(cell.getAttribute('r')), row));
        styled.setAttribute('s', cell.getAttribute('s'));
        newRow.appendChild(styled);
      }
    }
    data.insertBefore(newRow, firstAffected || null);
  }
  for (const node of rows) {
    const oldRow = Number(node.getAttribute('r'));
    if (oldRow < row) continue;
    if (action === 'delete' && oldRow === row) {
      remove(node);
      continue;
    }
    const next = oldRow + (action === 'insert' ? 1 : -1);
    if (next > maxRow) throw fail(422, 'El cambio supera el límite de filas de Excel.');
    node.setAttribute('r', String(next));
    for (const cell of all(node, 'c')) cell.setAttribute('r', withRow(point(cell.getAttribute('r')), next));
  }
  const dimension = all(doc, 'dimension')[0];
  if (dimension) remove(dimension);
}

function adjustSheetViews(doc, row, action) {
  for (const node of ['sheetView', 'pane', 'selection'].flatMap(tag => all(doc, tag))) {
    for (const attribute of ['activeCell', 'topLeftCell', 'sqref']) {
      if (!node.hasAttribute(attribute)) continue;
      const references = node.getAttribute(attribute).split(/\s+/).map(reference => {
        const [start, end] = splitReference(reference);
        if (!start) throw unsupported();
        const range = shiftedRange(start.number, end?.number ?? start.number, row, action);
        return withRow(start, range?.[0] ?? row) + (end && range ? ':' + withRow(end, range[1]) : '');
      });
      node.setAttribute(attribute, references.join(' '));
    }
    if (node.localName === 'pane' && ['frozen', 'frozenSplit'].includes(node.getAttribute('state'))) {
      const frozenRows = Number(node.getAttribute('ySplit'));
      if (frozenRows >= row) node.setAttribute('ySplit', String(frozenRows + (action === 'insert' ? 1 : -1)));
    }
  }
}

function removeCalculationChain(files, relationships, read, write) {
  const chain = Array.from(relationships.getElementsByTagName('Relationship')).find(rel => rel.getAttribute('Type').endsWith('/calcChain'));
  if (!chain) return;
  const target = resolvePath(chain.getAttribute('Target'));
  delete files[target];
  remove(chain);
  write('xl/_rels/workbook.xml.rels', relationships);
  const contentTypes = read('[Content_Types].xml');
  for (const override of Array.from(contentTypes.getElementsByTagName('Override'))) {
    if (override.getAttribute('PartName') === '/' + target) remove(override);
  }
  write('[Content_Types].xml', contentTypes);
}

function resolvePath(target) {
  return target.startsWith('/') ? target.slice(1) : path.join('xl', target);
}

function shiftWorkbookRows(bytes, {sheet, row, action}) {
  if (!['insert', 'delete'].includes(action) || !Number.isInteger(row) || row < 10 || row > maxRow) {
    throw fail(400, 'Selecciona una fila a partir de la 10.');
  }
  let total = 0;
  const files = unzipSync(bytes, {filter(entry) {
    total += entry.originalSize;
    if (total > 60 * 1024 * 1024) throw fail(413, 'El archivo excede el tamaño de edición admitido.');
    return true;
  }});
  if (Object.keys(files).some(name => /^_xmlsignatures\//i.test(name))) throw fail(422, 'El archivo tiene una firma digital que impide modificarlo.');
  if (Object.keys(files).some(name => /^xl\/(?:tables|pivotTables|externalLinks|charts|richData)\//i.test(name))) throw unsupported();
  const read = name => {
    if (!files[name]) throw unsupported();
    const xml = strFromU8(files[name]);
    if (/<!DOCTYPE/i.test(xml)) throw unsupported();
    return new DOMParser().parseFromString(xml, 'application/xml');
  };
  const write = (name, doc) => { files[name] = strToU8(new XMLSerializer().serializeToString(doc)); };
  const workbook = read('xl/workbook.xml');
  const relationships = read('xl/_rels/workbook.xml.rels');
  const links = Array.from(relationships.getElementsByTagName('Relationship'));
  const sheets = all(workbook, 'sheet').map(node => {
    const name = node.getAttribute('name');
    const rel = links.find(link => link.getAttribute('Id') === node.getAttribute('r:id') && link.getAttribute('Type').endsWith('/worksheet'));
    if (!rel || rel.getAttribute('TargetMode') === 'External') throw unsupported();
    const worksheetPath = resolvePath(rel.getAttribute('Target'));
    return {name, worksheetPath, worksheet: read(worksheetPath), hidden: ['hidden', 'veryHidden'].includes(node.getAttribute('state'))};
  });
  const target = sheets.find(entry => entry.name === sheet && !entry.hidden);
  if (!target) throw fail(400, 'Selecciona una hoja visible del archivo.');
  if (all(target.worksheet, 'sheetProtection').length) throw fail(403, 'La hoja está protegida.');
  if (sheets.some(({worksheet}) => ['autoFilter', 'dataValidation', 'conditionalFormatting', 'extLst', 'rowBreaks', 'protectedRange'].some(element => all(worksheet, element).length))) throw unsupported();

  let expanded;
  for (const {name, worksheet} of sheets) {
    for (const formula of all(worksheet, 'f')) {
      if (formula.getAttribute('t') !== 'shared') continue;
      expanded ||= XLSX.read(bytes, {type:'buffer', cellFormula:true, xlfn:true});
      const master = formula.textContent || expanded.Sheets[name]?.[formula.parentNode.getAttribute('r')]?.f;
      if (!master) throw unsupported();
      formula.textContent = master;
      for (const attr of ['t', 'si', 'ref']) formula.removeAttribute(attr);
    }
  }
  for (const formula of all(target.worksheet, 'f')) {
    if (!formula.hasAttribute('ref')) continue;
    const [start, end] = splitReference(formula.getAttribute('ref'));
    if (!start || (action === 'delete' && start.number <= row && (end?.number ?? start.number) >= row) ||
      (action === 'insert' && start.number < row && (end?.number ?? start.number) >= row)) {
      throw fail(422, 'La fila cruza un rango de fórmula matricial. Selecciona una fila fuera del rango.');
    }
    formula.setAttribute('ref', translateFormula(formula.getAttribute('ref'), sheet, sheet, row, action));
  }
  const targetRows = sheetRows(target.worksheet, row, action);
  const defaultHeight = all(target.worksheet, 'sheetFormatPr')[0]?.getAttribute('defaultRowHeight') || 15;
  const rowHeight = action === 'insert' ? targetRows.template : targetRows.selected;
  const rowHeightPoints = action === 'delete' && ['1', 'true'].includes(rowHeight?.getAttribute('hidden')) ? 0 : Number(rowHeight?.getAttribute('ht') || defaultHeight);
  shiftRowAttachments({...target, files, read, write, row, action, rowHeightPoints});
  editSheetRows(target.worksheet, row, action, targetRows);
  adjustSheetViews(target.worksheet, row, action);

  for (const {name, worksheet, worksheetPath} of sheets) {
    for (const formula of all(worksheet, 'f')) {
      if (/\bINDIRECT\s*\(/i.test(formula.textContent)) throw unsupported();
      formula.textContent = translateFormula(formula.textContent, name, sheet, row, action);
    }
    for (const hyperlink of all(worksheet, 'hyperlink')) {
      if (name === sheet) {
        const [start, end] = splitReference(hyperlink.getAttribute('ref'));
        if (!start) throw unsupported();
        const range = shiftedRange(start.number, end?.number ?? start.number, row, action);
        if (!range) {
          remove(hyperlink);
          continue;
        }
        hyperlink.setAttribute('ref', withRow(start, range[0]) + (end ? ':' + withRow(end, range[1]) : ''));
      }
      if (hyperlink.hasAttribute('location')) hyperlink.setAttribute('location', translateFormula(hyperlink.getAttribute('location'), name, sheet, row, action));
    }
    write(worksheetPath, worksheet);
  }
  for (const definedName of all(workbook, 'definedName')) {
    const scope = definedName.getAttribute('localSheetId');
    definedName.textContent = translateFormula(definedName.textContent, scope != null && scope !== '' ? sheets[Number(scope)]?.name : undefined, sheet, row, action);
  }
  const calc = all(workbook, 'calcPr')[0];
  if (calc) calc.setAttribute('fullCalcOnLoad', '1');
  write('xl/workbook.xml', workbook);
  removeCalculationChain(files, relationships, read, write);
  return Buffer.from(zipSync(files));
}

module.exports = {shiftWorkbookRows};
