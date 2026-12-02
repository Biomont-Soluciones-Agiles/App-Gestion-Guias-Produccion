const {openWorkbook}=require('./workbook');
const {stampSignature}=require('./signature-stamp');
const {fail}=require('./request-state');
const {recalculate}=require('./recalculate');

async function decorateRouteWorkbook(bytes,members) {
  if(!Array.isArray(members) || !members.length) return bytes;
  const book=openWorkbook(bytes),sheet=book.sheets[0],info=book.inspect(sheet);
  const value=address=>String(info.cells.find(cell=>cell.address===address)?.value || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  if(!value('B6').includes('elaborado') || !value('F6').includes('revisado') || !value('H6').includes('aprobado')) throw fail(422,'La guía no tiene las áreas de firma esperadas en la primera hoja.');
  let result=bytes;
  for(const step of ['Elaborador','Revision','Aprobacion']) {
    const signed=members.filter(member=>member.step===step && member.signed_at);
    if(signed.length) result=await stampSignature(result,step,signed);
  }
  const names=['Elaborador','Revision','Aprobacion'].map(step=>members.filter(member=>member.step===step).map(member=>member.display_name).join(' / '));
  const changes=['B7','F7','H7'].map((address,index)=>({sheet,address,value:names[index],type:'text'}));
  if (members.every(member=>member.signed_at) && members.some(member=>member.step==='Aprobacion')) {
    if (!value('I4').includes('fecha de autorizacion')) throw fail(422,'La guía no tiene la fecha de autorización en la posición esperada.');
    const last=Math.max(...members.map(member=>Date.parse(member.signed_at)));
    if (!Number.isFinite(last)) throw fail(422,'No se pudo determinar la fecha de la última firma.');
    const parts=new Intl.DateTimeFormat('es-PE',{timeZone:'America/Lima',day:'2-digit',month:'2-digit',year:'numeric'}).format(new Date(last));
    changes.push({sheet,address:'I5',value:parts,type:'text'});
  }
  result=openWorkbook(result).apply(changes);
  return changes.length>3 ? recalculate(result) : result;
}
module.exports={decorateRouteWorkbook};
