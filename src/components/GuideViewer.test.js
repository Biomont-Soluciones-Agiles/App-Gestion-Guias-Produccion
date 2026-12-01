import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {Simulate} from 'react-dom/test-utils';
import GuideViewer from './GuideViewer';

test('muestra la carga del visor de responsable mientras llega la guía', async()=>{
  global.IS_REACT_ACT_ENVIRONMENT=true;
  const host=document.createElement('div');
  document.body.appendChild(host);
  const root=createRoot(host), previousFetch=global.fetch;
  global.fetch=jest.fn(()=>new Promise(()=>{}));
  try {
    await act(async()=>root.render(<GuideViewer maskHeader editable data={{dbId:'123',guide:'Guía.xlsx'}}/>));
    expect(host.textContent).toContain('Abriendo la guía');
  } finally {
    await act(async()=>root.unmount());
    host.remove();
    global.fetch=previousFetch;
  }
});

test('escribe directamente en una celda y envía a revisión el archivo guardado',async()=>{
  global.IS_REACT_ACT_ENVIRONMENT=true;
  global.ResizeObserver=class {observe(){} disconnect(){}};
  const host=document.createElement('div');
  document.body.appendChild(host);
  Object.defineProperty(HTMLElement.prototype,'clientWidth',{configurable:true,get:()=>800});
  Object.defineProperty(HTMLElement.prototype,'clientHeight',{configurable:true,get:()=>500});
  const root=createRoot(host);
  const sheet={name:'Envasado',styles:[],defaultWidth:70,defaultHeight:20,rows:[],columns:[],images:[],merges:[],formulaRanges:[],
    cells:[{address:'B2',row:2,col:2,value:'Inicial',display:'Inicial',textual:true}]};
  const onSubmit=jest.fn(),onSaved=jest.fn();
  const previousFetch=global.fetch;
  global.fetch=jest.fn(async(url,opts)=>({ok:true,json:async()=>opts.method==='POST'?{itemId:'nueva'}:{revision:'r1',itemId:'original',sheet,sheets:[sheet.name]}}));
  try {
    await act(async()=>root.render(<GuideViewer data={{dbId:'123',guide:'Guía.xlsx'}} editable onSaved={onSaved} onSubmit={onSubmit}/>));
    await act(async()=>host.querySelector('[aria-label="B2"]').click());
    const input=host.querySelector('textarea');
    expect(input.value).toBe('Inicial');
    await act(async()=>{input.value='Modificada';Simulate.change(input);});
    await act(async()=>Array.from(host.querySelectorAll('button')).find(b=>b.textContent==='Enviar a Jefatura').click());
    const post=global.fetch.mock.calls.find(([,opts])=>opts.method==='POST');
    expect(JSON.parse(post[1].body).changes).toEqual([{address:'B2',sheet:'Envasado',value:'Modificada',type:'text'}]);
    expect(onSubmit).toHaveBeenCalledWith('nueva');
    expect(onSaved).toHaveBeenCalledWith('nueva');
  } finally {
    await act(async()=>root.unmount());
    host.remove();
    global.fetch=previousFetch;
  }
});

test('guarda una guía del combo sin enviar las demás a Jefatura',async()=>{
  global.IS_REACT_ACT_ENVIRONMENT=true;
  global.ResizeObserver=class {observe(){} disconnect(){}};
  const host=document.createElement('div');document.body.appendChild(host);
  Object.defineProperty(HTMLElement.prototype,'clientWidth',{configurable:true,get:()=>800});
  Object.defineProperty(HTMLElement.prototype,'clientHeight',{configurable:true,get:()=>500});
  const root=createRoot(host),sheet={name:'Hoja',styles:[],defaultWidth:70,defaultHeight:20,rows:[],columns:[],images:[],merges:[],formulaRanges:[],cells:[]};
  const previousFetch=global.fetch,onSaved=jest.fn();
  global.fetch=jest.fn(async(url,opts)=>({ok:true,json:async()=>opts.method==='POST'?{itemId:'archivo'}:{revision:'r1',itemId:'archivo',sheet,sheets:['Hoja']}}));
  try {
    await act(async()=>root.render(<GuideViewer data={{dbId:'solicitud',guideId:'guia-1',guide:'Guía.xlsx'}} editable onSaved={onSaved}/>));
    expect(global.fetch.mock.calls[0][0]).toContain('guideId=guia-1');
    expect(Array.from(host.querySelectorAll('button')).some(button=>button.textContent==='Enviar a Jefatura')).toBe(false);
    await act(async()=>Array.from(host.querySelectorAll('button')).find(button=>button.textContent==='Guardar cambios').click());
    const post=global.fetch.mock.calls.find(([,options])=>options.method==='POST');
    expect(post[0]).toContain('guideId=guia-1');
    expect(JSON.parse(post[1].body).changes).toEqual([]);
    expect(onSaved).toHaveBeenCalledWith('archivo');
  } finally {await act(async()=>root.unmount());host.remove();global.fetch=previousFetch;}
});

test('selecciona una fila del cuerpo, cancela el borrado y guarda la inserción en el borrador',async()=>{
  global.IS_REACT_ACT_ENVIRONMENT=true;
  global.ResizeObserver=class {observe(){} disconnect(){}};
  const host=document.createElement('div');
  document.body.appendChild(host);
  const root=createRoot(host);
  Object.defineProperty(HTMLElement.prototype,'clientWidth',{configurable:true,get:()=>800});
  Object.defineProperty(HTMLElement.prototype,'clientHeight',{configurable:true,get:()=>500});
  const makeSheet=(row,address)=>({
    name:'Envasado',styles:[],defaultWidth:70,defaultHeight:20,rows:[],columns:[],images:[],merges:[],formulaRanges:[],
    cells:[{address,row,col:2,value:'Detalle',display:'Detalle',textual:true}]
  });
  const previousFetch=global.fetch,onSaved=jest.fn();
  let inserted=false;
  global.fetch=jest.fn(async(url,opts)=>({
    ok:true,
    json:async()=>{
      if (opts.method==='POST') {
        inserted=true;
        return {itemId:'borrador'};
      }
      return {revision:inserted?'r2':'r1',itemId:'borrador',rowEditing:true,
        sheet:inserted?makeSheet(11,'B11'):makeSheet(10,'B10'),sheets:['Envasado']};
    }
  }));
  const confirm=jest.spyOn(window,'confirm').mockReturnValue(false);
  const button=label=>Array.from(host.querySelectorAll('button')).find(b=>b.textContent===label);
  try {
    await act(async()=>root.render(<GuideViewer data={{dbId:'solicitud',guide:'Guía.xlsx'}} editable onSaved={onSaved}/>));
    expect(host.querySelector('[aria-label="Seleccionar fila 9"]')).toBeNull();
    expect(button('Insertar filas arriba').disabled).toBe(true);
    await act(async()=>host.querySelector('[aria-label="B10"]').click());
    const input=host.querySelector('textarea');
    await act(async()=>{input.value='Pendiente';Simulate.change(input);});
    await act(async()=>host.querySelector('[aria-label="Seleccionar fila 10"]').click());
    expect(button('Insertar filas arriba').disabled).toBe(true);
    await act(async()=>host.querySelector('[aria-label="B10"]').click());
    const pending=host.querySelector('textarea');
    await act(async()=>{pending.value='Detalle';Simulate.change(pending);});
    expect(host.querySelector('[aria-label="Seleccionar fila 10"]').getAttribute('aria-pressed')).toBe('true');
    await act(async()=>host.querySelector('[aria-label="Seleccionar fila 11"]').click());
    await act(async()=>button('Eliminar filas').click());
    expect(confirm).toHaveBeenCalledWith('¿Eliminar las 2 filas seleccionadas y su contenido del borrador?');
    expect(global.fetch.mock.calls.some(([,opts])=>opts.method==='POST')).toBe(false);
    await act(async()=>button('Insertar filas arriba').click());
    const [,post]=global.fetch.mock.calls.find(([,opts])=>opts.method==='POST');
    expect(JSON.parse(post.body)).toEqual({revision:'r1',changes:[],rowOperation:{sheet:'Envasado',action:'insert',rows:[10,11]}});
    expect(global.fetch.mock.calls.at(-1)[0]).toContain('sheet=Envasado');
    expect(host.querySelector('[aria-label="B11"]').textContent).toBe('Detalle');
    expect(onSaved).toHaveBeenCalledWith('borrador');
  } finally {
    await act(async()=>root.unmount());
    host.remove();
    global.fetch=previousFetch;
    confirm.mockRestore();
  }
});
