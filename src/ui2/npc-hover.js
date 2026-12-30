// One screen-space element shared by mouse hover and a touch selection.
export function mountNpcHover(host){
  const root=document.createElement('div');root.className='npc-hover';root.hidden=true;root.setAttribute('role','tooltip');
  const name=document.createElement('strong'), action=document.createElement('span');
  root.appendChild(name);root.appendChild(action);host.appendChild(root);
  let prev='';
  function set(value){
    if(!value){root.hidden=true;prev='';return;}
    const key=[value.name,value.action,value.x,value.y].join('|');
    if(key===prev&&!root.hidden)return;prev=key;
    name.textContent=value.name;action.textContent=value.action||'';action.hidden=!value.action;
    root.style.left=Math.max(8,Math.min(value.x+14,globalThis.innerWidth-218))+'px';
    root.style.top=Math.max(8,Math.min(value.y+18,globalThis.innerHeight-60))+'px';
    root.hidden=false;
  }
  return {root,set};
}

