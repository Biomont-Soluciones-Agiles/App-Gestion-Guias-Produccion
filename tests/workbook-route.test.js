const {test}=require('node:test');
const assert=require('node:assert/strict');
const XLSX=require('xlsx');
const {encode}=require('../api/_auth');
const sharepoint=require('../lib/sharepoint');

test('la edición de filas por un Responsable se guarda únicamente como borrador',async t=>{
  process.env.AUTH_SESSION_SECRET='workbook-test';
  process.env.SUPABASE_URL='https://db.invalid';
  process.env.SUPABASE_SECRET_KEY='test';

  const template=XLSX.utils.aoa_to_sheet([]);
  XLSX.utils.sheet_add_aoa(template,[['GUÍA DE ENVASADO']],{origin:'E1'});
  XLSX.utils.sheet_add_aoa(template,[['Tamaño de lote',null,'xx']],{origin:'E4'});
  XLSX.utils.sheet_add_aoa(template,[[0.005,null,'Primera'],[0.025,null,'Segunda']],{origin:'B14'});
  XLSX.utils.sheet_add_aoa(template,[[{t:'e',v:15,f:'B14*$G$4'}],[{t:'e',v:15,f:'B15*$G$4'}]],{origin:'E14'});
  const source=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(source,template,'Envasado');
  const bytes=XLSX.write(source,{type:'buffer',bookType:'xlsx'});

  const versions=new Map([['draft',bytes]]);
  let saves=0;
  let request={id:'req',workflow_stage:'EN_EDICION',sharepoint_item_id:'original',baseline_object_path:'base',draft_object_path:'draft',workflow_events:[{event_type:'Solicitud creada',note:'persona@biomont.com.pe'}]};
  t.mock.method(sharepoint,'connectLibrary',async()=>({item:async()=>({id:'original',file:{},name:'Guía.xlsx',size:bytes.length})}));
  t.mock.method(global,'fetch',async(url,options)=>{
    const path=new URL(url).pathname;
    if (path.endsWith('/production_request_guides')) return Response.json([]);
    if (path.endsWith('/production_requests')) {
      if (options.method==='PATCH') request={...request,...JSON.parse(options.body)};
      return Response.json([request]);
    }
    if (path.includes('/authenticated/guias-borradores/')) return new Response(versions.get(path.split('/guias-borradores/')[1]));
    if (path.includes('/guias-borradores/') && options.method==='POST') {
      saves++;
      versions.set(path.split('/guias-borradores/')[1],options.body);
      return Response.json({});
    }
    assert.fail('Destino inesperado: '+path);
  });
  const handler=require('../api/workbook');
  async function call(method,body,role='Responsable') {
    const res={statusCode:200,setHeader(){},status(code){this.statusCode=code;return this;},json(payload){this.body=payload;return this;}};
    const session=encode({role,email:'persona@biomont.com.pe',exp:Date.now()+60000});
    await handler({method,body,query:{id:'req',...(method==='GET' && role==='Responsable'?{edit:'1'}:{})},headers:{cookie:'gp_session='+session}},res);
    return res;
  }

  const opened=await call('GET');
  assert.equal(opened.statusCode,200);
  assert.equal(opened.body.rowEditing,true);
  assert.equal(opened.body.sheet.headerMasked,true);
  assert.ok(opened.body.sheet.cells.every(cell=>cell.address!=='E1' && cell.address!=='G4'));
  assert.equal((await call('GET',null,'ASC')).body.sheet.cells.find(cell=>cell.address==='E1').value,'GUÍA DE ENVASADO');

  const operation={sheet:'Envasado',action:'insert',row:14};
  const body={revision:opened.body.revision,rowOperation:operation,changes:[{sheet:'Envasado',address:'G4',value:'500',type:'batch'}]};
  assert.equal((await call('POST',{...body,rowOperation:{...operation,row:8}})).statusCode,400);
  assert.equal((await call('POST',body,'ASC')).statusCode,403);
  assert.equal(saves,0);

  const saved=await call('POST',body);
  assert.equal(saved.statusCode,200,JSON.stringify(saved.body));
  assert.equal(saves,1);
  const updated=XLSX.read(versions.get(request.draft_object_path),{type:'buffer'}).Sheets.Envasado;
  assert.equal(updated.E15.f,'B15*$G$4');
  assert.equal(updated.E15.v,2.5);
  assert.equal(updated.E16.v,12.5);
  assert.equal((await call('POST',body)).statusCode,409);

  const removed=await call('POST',{revision:saved.body.revision,rowOperation:{...operation,action:'delete'}});
  assert.equal(removed.statusCode,200,JSON.stringify(removed.body));
  assert.equal(XLSX.read(versions.get(request.draft_object_path),{type:'buffer'}).Sheets.Envasado.E14.v,2.5);
  assert.equal(saves,2);
  const inserted=await call('POST',{revision:removed.body.revision,rowOperation:{sheet:'Envasado',action:'insert',rows:[14,15]}});
  assert.equal(inserted.statusCode,200,JSON.stringify(inserted.body));
  const combined=XLSX.read(versions.get(request.draft_object_path),{type:'buffer'}).Sheets.Envasado;
  assert.equal(combined.E15.v,2.5);
  assert.equal(combined.E17.v,12.5);
  const rejected=await call('POST',{revision:inserted.body.revision,rowOperation:{sheet:'Envasado',action:'delete',rows:[14,14]}});
  assert.equal(rejected.statusCode,400);
  assert.equal(saves,3);
  const cleared=await call('POST',{revision:inserted.body.revision,rowOperation:{sheet:'Envasado',action:'delete',rows:[14,16]}});
  assert.equal(cleared.statusCode,200,JSON.stringify(cleared.body));
  assert.equal(XLSX.read(versions.get(request.draft_object_path),{type:'buffer'}).Sheets.Envasado.E14.v,2.5);
  assert.equal(saves,4);
  request={...request,workflow_stage:'PENDIENTE_JEFATURA'};
  assert.equal((await call('POST',{...body,revision:removed.body.revision})).statusCode,403);
});
