import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {Simulate} from 'react-dom/test-utils';
import FunctionalSettings from './FunctionalSettings';

test('filtra licencias por nombre, correo y tipo sin modificar la asignación',async()=>{
  global.IS_REACT_ACT_ENVIRONMENT=true;
  const host=document.createElement('div');
  document.body.appendChild(host);
  const root=createRoot(host), previousFetch=global.fetch;
  global.fetch=jest.fn(async()=>({ok:true,json:async()=>[
    {email:'jose@biomont.com.pe',display_name:'José Pérez',license_type:'Emisor'},
    {email:'ana@biomont.com.pe',display_name:'Ana Díaz',license_type:'Participante'}
  ]}));
  try {
    await act(async()=>root.render(<FunctionalSettings/>));
    const search=host.querySelector('[aria-label="Buscar colaborador con licencia"]');
    const type=host.querySelector('[aria-label="Filtrar licencias asignadas"]');
    await act(async()=>{search.value='jose';Simulate.change(search);});
    expect(host.textContent).toContain('José Pérez');
    expect(host.textContent).not.toContain('Ana Díaz');
    await act(async()=>{type.value='Participante';Simulate.change(type);});
    expect(host.textContent).toContain('No hay licencias que coincidan');
    await act(async()=>Array.from(host.querySelectorAll('button')).find(button=>button.textContent==='Limpiar filtros').click());
    await act(async()=>{search.value='ana@';Simulate.change(search);});
    expect(host.textContent).toContain('Ana Díaz');
    expect(host.textContent).not.toContain('José Pérez');
    expect(global.fetch).toHaveBeenCalledTimes(1);
  } finally {
    await act(async()=>root.unmount());
    host.remove();global.fetch=previousFetch;
  }
});
