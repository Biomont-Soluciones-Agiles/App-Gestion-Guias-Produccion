import React, {useEffect, useState} from 'react';
import WorksheetGrid from './WorksheetGrid';

const firstEditableRow = 10;

async function workbookRequest(id, params, options) {
  const query = new URLSearchParams({id, ...params});
  const response = await fetch('/api/workbook?' + query, {cache:'no-store', ...options});
  const result = await response.json();
  if (!response.ok) throw Error(result.error || 'No se pudo abrir el libro.');
  return result;
}
function previewUrl(url, sheet, address) {
  const link = new URL(url);
  link.searchParams.set('action','embedview');
  link.searchParams.set('wdDownloadButton','False');
  if (sheet) link.searchParams.set('wdActiveCell',"'" + sheet.replace(/'/g,"''") + "'!" + (address || 'A1'));
  return link.toString();
}

export default function GuideViewer({data, onClose, editable=false, onSaved, onSubmit, maskHeader=false}) {
  const [book,setBook] = useState(null);
  const [sheet,setSheet] = useState('');
  const [reload,setReload] = useState(0);
  const [selectedRows,setSelectedRows] = useState([]);

  const [changes,setChanges] = useState({});
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setBook(null);
    setSelectedRows([]);
    setError('');
    workbookRequest(data.dbId, {...(editable ? {edit:'1',sheet} : {sheet}),...(data.guideId ? {guideId:data.guideId} : {})}, {signal:controller.signal})
      .then(result => {if (!controller.signal.aborted) setBook(result);})
      .catch(e => {if (!controller.signal.aborted) setError(e.message);});
    return () => controller.abort();
  },[data.dbId,data.guideId,editable,sheet,reload]);
  const pending = Object.values(changes);
  const displayedSheet = book?.sheet && maskHeader ? {...book.sheet,headerMasked:true} : book?.sheet;
  const batch = book?.batch || (maskHeader && book?.sheet && book.sheet.name===book.sheets?.[0] && book.sheet.cells.find(cell=>cell.address==='G4') ? {sheet:book.sheet.name,value:book.sheet.cells.find(cell=>cell.address==='G4').value,preview:true} : null);
  const rowEditing = editable && book?.rowEditing && !book.sheet.protected;
  function change(address,cell,value) {
    setNotice('');
    setChanges(current => {
      const next={...current};
      if (value === (cell?.value ?? '')) delete next[address];
      else {
        const numeric=/^[+-]?(?:0|[1-9]\d*)(?:[.,]\d+)?(?:e[+-]?\d+)?$/i.test(value);
        next[address]={address,sheet:book.sheet.name,value,type:numeric?'number':'text'};
      }
      return next;
    });
  }
  function changeImage(id, patch) {
    setNotice('');
    setChanges(current=>({...current,['image:'+id]:{sheet:book.sheet.name,type:'image',id,...patch}}));
  }
  function changeBatch(value) {
    setNotice('');
    setChanges(current=>{
      const next={...current};
      if(value===batch.value) delete next['batch:G4'];
      else next['batch:G4']={sheet:batch.sheet,address:'G4',value,type:batch.preview?'number':'batch'};
      return next;
    });
  }
  async function save(submit, rowOperation) {
    if (busy || !book) return;
    setBusy(true); setError(''); setNotice('');
    try {
      let itemId=book.itemId;
      const guideParams=data.guideId ? {guideId:data.guideId} : {};
      if (pending.length || data.guideId || rowOperation) {
        const result=await workbookRequest(data.dbId,guideParams, {
          method:'POST',
          headers:{'Content-Type':'application/json'},
          body:JSON.stringify({
            revision:book.revision,
            changes:pending.map(c=>['number','batch'].includes(c.type)?{...c,value:c.value.replace(',','.')}:c),
            ...(rowOperation ? {rowOperation} : {})
          })
        });
        itemId=result.itemId;
        setChanges({});
        onSaved?.(itemId);
        if (rowOperation) {
          setSelectedRows([]);
          setNotice(rowOperation.action==='insert' ? 'Filas insertadas en el borrador.' : 'Filas eliminadas del borrador.');
          try {
            setBook(await workbookRequest(data.dbId,{...guideParams,edit:'1',sheet:book.sheet.name}));
          } catch {
            setBook(null);
            setError('El cambio se guardó, pero no se pudo actualizar la vista de la hoja.');
          }
        } else {
          setNotice('Cambios guardados.');
          setReload(n=>n+1);
        }
      }
      if (submit) await onSubmit(itemId);
    } catch(e) {setError(e.message);}
    finally {setBusy(false);}
  }

  function editRow(action) {
    if (!rowEditing || busy || pending.length || !selectedRows.length) return;
    if (action==='delete' && !window.confirm(`¿Eliminar ${selectedRows.length===1?'la fila seleccionada':'las '+selectedRows.length+' filas seleccionadas'} y su contenido del borrador?`)) return;
    save(false,{sheet:book.sheet.name,action,rows:selectedRows});
  }

  function selectRow(row) {
    setSelectedRows(current=>current.includes(row) ? current.filter(value=>value!==row) : current.length<50 ? [...current,row] : current);
  }

  return <div role="dialog" aria-modal="true" aria-label={data.guide} className="fixed inset-0 z-[60] bg-slate-950/60 p-2 sm:p-4">
    <div className="mx-auto flex h-full max-w-screen-2xl flex-col overflow-hidden rounded-xl bg-white shadow-xl">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3">
        <div><p className="text-xs text-slate-500">{data.id} · {editable ? 'Edición' : 'Solo lectura'}</p><h3 className="font-bold">{data.guide}</h3></div>
        <div className="flex flex-wrap gap-2 text-sm">
          {editable && book && <><button disabled={busy || (!pending.length && !data.guideId)} onClick={()=>save(false)} className="rounded bg-blue-700 px-3 py-2 text-white disabled:opacity-50">Guardar cambios</button>
          {onSubmit && <button disabled={busy} onClick={()=>save(true)} className="rounded bg-emerald-700 px-3 py-2 text-white disabled:opacity-50">Enviar a Jefatura</button>}</>}
          <button disabled={busy} onClick={()=>{if (!pending.length || window.confirm('¿Cerrar y descartar los cambios pendientes?')) onClose();}} className="rounded border px-3 py-2">Cerrar</button>
        </div>
      </header>
      {error && <div role="alert" className="bg-red-50 p-3 text-sm text-red-800">{error} {!book && <button className="underline" onClick={()=>setReload(n=>n+1)}>Reintentar</button>}</div>}
      {notice && <p role="status" className="bg-emerald-50 px-5 py-2 text-sm text-emerald-800">{notice}</p>}
      {editable && batch && <label className="flex items-center gap-3 border-b bg-slate-50 px-5 py-2 text-sm font-medium text-slate-700">Tamaño de lote <input aria-label="Tamaño de lote" inputMode="decimal" disabled={busy} value={changes['batch:G4']?.value ?? batch.value} onChange={event=>changeBatch(event.target.value)} className="w-36 rounded border bg-white px-2 py-1" /><span className="text-xs font-normal text-slate-500">Se actualiza al guardar.</span></label>}
      {book ? editable ? <>
        {rowEditing && <div className="flex flex-wrap items-center gap-2 border-b bg-slate-50 px-5 py-2 text-sm" aria-label="Edición de filas">
          <button type="button" disabled={busy || !selectedRows.length || pending.length>0}
            onClick={()=>editRow('insert')} className="rounded border border-slate-300 bg-white px-3 py-1.5 text-slate-700 hover:bg-slate-100 disabled:opacity-50">Insertar filas arriba</button>
          <button type="button" disabled={busy || !selectedRows.length || pending.length>0}
            onClick={()=>editRow('delete')} className="rounded border border-red-200 bg-white px-3 py-1.5 text-red-700 hover:bg-red-50 disabled:opacity-50">Eliminar filas</button>
          <span aria-live="polite" className="text-xs text-slate-600">
            {pending.length ? 'Guarda los cambios pendientes antes de editar filas.' : !selectedRows.length ? 'Selecciona una o varias filas a partir de la 10.' : `${selectedRows.length} ${selectedRows.length===1?'fila seleccionada':'filas seleccionadas'} (máximo 50)`}
          </span>
        </div>}
        <WorksheetGrid key={book.sheet.name} sheet={displayedSheet} changes={changes} onChange={change} onImageChange={changeImage}
          busy={busy} selectedRows={selectedRows} onSelectRow={rowEditing ? selectRow : undefined} firstEditableRow={firstEditableRow}/>
        <div className="flex flex-wrap items-center gap-1 border-t bg-slate-50 px-3 py-1.5">
          {book.sheets.map(name=><button key={name} aria-pressed={name===book.sheet.name} disabled={busy || pending.length>0}
            onClick={()=>{setSheet(name);setNotice('');}} className={'rounded px-3 py-1 text-sm '+(name===book.sheet.name?'bg-white font-bold text-emerald-800 shadow':'text-slate-600')}>{name}</button>)}
          <span role="status" className="ml-auto text-xs text-slate-600">{book.sheet.protected?'Hoja protegida':pending.length?'Guarda para cambiar de hoja.':'Haz clic en una celda para editarla.'}</span>
        </div>
      </> : book.sheet ? <>
        <WorksheetGrid key={book.sheet.name} sheet={displayedSheet} readOnly changes={{}} />
        <nav className="flex gap-1 overflow-x-auto border-t bg-white px-3 py-2">{book.sheets.map(name=><button key={name} onClick={()=>setSheet(name)} className="rounded px-3 py-1 text-sm">{name}</button>)}</nav>
      </> : <div className="relative flex-1 overflow-hidden"><iframe title={'Excel · '+data.guide} src={previewUrl(book.webUrl)} className="absolute inset-x-0 top-0 w-full border-0" style={{height:'calc(100% + 32px)'}}/></div> : !error && <p className="p-5 text-sm">Abriendo la guía…</p>}
    </div>
  </div>;
}
