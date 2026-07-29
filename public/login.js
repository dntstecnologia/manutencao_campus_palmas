const msg=document.querySelector('#message');
const register=document.querySelector('#register');
document.querySelector('#show-register').onclick=()=>{register.hidden=!register.hidden;};
async function submit(url,form){const body=Object.fromEntries(new FormData(form));const response=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});const json=await response.json();if(!response.ok)throw new Error(json.message||'Não foi possível concluir a solicitação.');return json;}
document.querySelector('#login').onsubmit=async(event)=>{event.preventDefault();try{await submit('/api/auth/login',event.currentTarget);location.assign('/app');}catch(error){msg.className='message error';msg.textContent=error.message;}};
register.onsubmit=async(event)=>{event.preventDefault();try{await submit('/api/auth/register',event.currentTarget);msg.className='message success';msg.textContent='Solicitação enviada. Aguarde a aprovação de um administrador.';event.currentTarget.reset();}catch(error){msg.className='message error';msg.textContent=error.message;}};
