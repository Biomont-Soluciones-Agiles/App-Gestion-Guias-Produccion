import React, {useState} from 'react';
import {CheckCircle, Eye, XCircle, Files, CornerUpLeft} from 'lucide-react';
import StatusBadge, {SignatureStatus} from './StatusBadge';
import FilterBar, {useFilters} from './FilterBar';
import CompareGuide from './CompareGuide';

export default function JefaturaPanel({view,requests,updateRequest}) {
  const rows=requests.filter(request=>view==='history' ? request.history?.some(event=>(event.actor || event.actor_role)==='Jefatura') : request.stage==='PENDIENTE_JEFATURA');
  const {filters,setFilters,filtered}=useFilters(rows);
  const [item,setItem]=useState(null),[viewer,setViewer]=useState(null),[note,setNote]=useState('');
  async function decide(approve) {
    if (!approve && !note.trim()) return;
    const ok=await updateRequest(item.id,approve?'PENDIENTE_ASC_TECNICA':'OBSERVADA_JEFATURA','Jefatura',approve?'Guía aprobada para revisión técnica':'Guía observada',approve?'':note);
    if(ok){setItem(null);setNote('');}
  }
  return <div className="mx-auto max-w-6xl">
    <h2 className="text-2xl font-bold text-slate-800">{view==='history'?'Historial de revisiones':'Revisiones pendientes'}</h2>
    <p className="mt-1 text-sm text-slate-500">Revisa y gestiona las guías de producción que requieren tu aprobación.</p>
    <div className="review-layout">
      <div className="min-w-0"><FilterBar filters={filters} setFilters={setFilters} rows={rows}/>
        <div className="overflow-x-auto rounded-xl border bg-white"><table className="w-full text-left text-sm"><thead className="bg-slate-50"><tr><th className="p-4">Solicitud</th><th>Guía</th><th>Área</th><th>Fecha</th><th>Estado</th><th>Acción</th></tr></thead>
          <tbody>{filtered.length?filtered.map(request=><tr className={'border-t '+(item?.id===request.id?'review-selected':'')} key={request.id}><td className="p-4 font-semibold">{request.id}</td><td>{request.guide}</td><td>{request.area}</td><td>{request.date}</td><td><StatusBadge status={request.stage}/>{view==='history' && request.stage==='APROBADA_TECNICA' && <SignatureStatus step={request.signatureStep}/>}</td><td><button onClick={()=>{setItem(request);setNote('');}} className="dashboard-view"><Eye size={14}/>Ver</button></td></tr>):<tr><td colSpan="6" className="p-10 text-center text-slate-500">No hay revisiones para mostrar.</td></tr>}</tbody></table></div>
      </div>
      {item && <aside className="review-detail"><div className="flex items-start justify-between gap-2"><h3 className="text-lg font-bold">{item.id}</h3><button aria-label="Cerrar detalle" onClick={()=>setItem(null)}><XCircle size={20}/></button></div><div className="mt-3"><StatusBadge status={item.stage}/></div>
        <div className="review-detail-fields"><h4 className="font-bold">Detalle de la guía</h4><dl><div><dt>Guía de producción</dt><dd>{item.guide}</dd></div><div><dt>Área</dt><dd>{item.area}</dd></div><div><dt>Fecha de solicitud</dt><dd>{item.date}</dd></div><div><dt>Tipo</dt><dd>{item.type}</dd></div></dl></div>
        {item.guides?.length ? <div className="space-y-2">{item.guides.map(guide=><button key={guide.id} onClick={()=>setViewer({...item,guide:guide.guide_name,guideId:guide.id})} className="review-compare"><Files size={17}/>Comparar {guide.guide_name}</button>)}</div> : <button onClick={()=>setViewer(item)} className="review-compare"><Files size={17}/>Comparar versiones</button>}
        {view==='main' && <><textarea value={note} onChange={event=>setNote(event.target.value)} className="mt-4 w-full rounded-lg border p-3 text-sm" placeholder="Observaciones, si corresponde"/><button onClick={()=>decide(true)} className="dashboard-primary mt-3 w-full justify-center"><CheckCircle size={17}/>Aprobar</button><button onClick={()=>decide(false)} className="review-return mt-2"><CornerUpLeft size={17}/>Devolver con observaciones</button>{!note.trim() && <p className="mt-2 text-xs text-slate-500">Escribe una observación para devolver la guía.</p>}</>}
      </aside>}
    </div>
    {viewer && <CompareGuide data={viewer} onClose={()=>setViewer(null)}/>}
  </div>;
}
