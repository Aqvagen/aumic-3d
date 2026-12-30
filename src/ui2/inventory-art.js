// Inventory-only progressive PNG rendering. Existing item art is canonical.
// A visible cell always has a glyph; the identical PNG replaces it only after
// the actual image to be inserted has decoded. Never enqueue offscreen cells.
export function createInventoryArtLoader({
 createImage=()=>document.createElement('img'),
 createObserver=(cb)=>typeof IntersectionObserver==='function'?new IntersectionObserver(cb,{threshold:0}):null,
 concurrency=4,
}={}){
 let generation=0,observer=null,queue=[],active=0;
 const stop=()=>{generation++;observer?.disconnect();observer=null;queue=[];};
 const pump=()=>{
   while(active<concurrency&&queue.length){
     const {node,root,token}=queue.shift();
     if(token!==generation||!root.contains(node))continue;
     const src=node.dataset.invArt;
     if(!src||node.dataset.invArtState==='ready')continue;
     active++;
     node.dataset.invArtState='loading';
     const img=createImage();
     img.className='inv-art__image';img.alt='';img.draggable=false;
     let done=false,decoding=false;
     const finish=(ok)=>{
       if(done)return;done=true;active--;
       if(token===generation&&root.contains(node)){
         if(ok&&img.naturalWidth>0&&img.naturalHeight>0){
           node.replaceChildren(img);
           node.dataset.invArtState='ready';
         }else node.dataset.invArtState='error';
       }
       pump();
     };
     const loaded=()=>{
       if(done||decoding)return;decoding=true;
       if(!img.naturalWidth||!img.naturalHeight){finish(false);return;}
       if(typeof img.decode==='function'){
         Promise.resolve().then(()=>img.decode()).then(()=>finish(true),()=>finish(false));
       }else finish(true);
     };
     img.addEventListener('load',loaded,{once:true});
     img.addEventListener('error',()=>finish(false),{once:true});
     img.src=src;
     if(img.complete&&img.naturalWidth)loaded();
   }
 };
 const observe=root=>{
   stop();const token=generation,seen=new WeakSet();
   const add=node=>{
     if(token!==generation||seen.has(node)||!root.contains(node))return;
     seen.add(node);observer?.unobserve(node);
     queue.push({node,root,token});
   };
   observer=createObserver(entries=>{
     if(token!==generation)return;
     for(const e of entries)if(e.isIntersecting&&e.intersectionRect?.width>0&&e.intersectionRect?.height>0)add(e.target);
     pump();
   });
   const nodes=root.querySelectorAll('[data-inv-art]');
   if(observer){for(const n of nodes)observer.observe(n);}
   else{
     // Unsupported observers must not produce invisible or eager off-screen art.
     // Only cells whose centre is actually hit-testable start a load here.
     for(const n of nodes){
       const r=n.getBoundingClientRect(),hit=n.ownerDocument.elementFromPoint((r.left+r.right)/2,(r.top+r.bottom)/2);
       if(r.width>0&&r.height>0&&hit&&n.contains(hit))add(n);
     }
     pump();
   }
 };
 return {observe,stop};
}
