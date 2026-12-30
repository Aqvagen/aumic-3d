// R-7 physical lettering: a small vector stencil alphabet. No atlas assets,
// bitmap/pixel font or platform-font dependency for supported Latin/Cyrillic.
const latin={
 A:'0,8 3,0 6,8|1.5,5 2.6,5|3.7,5 4.5,5',
 B:'0,8 0,0 4,0 6,1.2 6,3 4,4 0,4|4,4 6,5.2 6,6.8 4,8 1,8',
 C:'6,1 4.7,0 1.3,0 0,1.3 0,6.7 1.3,8 4.7,8 6,7',
 D:'0,8 0,0 3.7,0 6,2 6,6 3.7,8 1,8',
 E:'6,0 0,0 0,8 6,8|1,4 5,4',
 F:'0,8 0,0 6,0|1,4 5,4',
 G:'6,1.2 4.7,0 1.3,0 0,1.3 0,6.7 1.3,8 5,8 6,7 6,4.6 3.6,4.6',
 H:'0,0 0,8|6,0 6,8|0,4 2.5,4|3.5,4 6,4',
 I:'1,0 3,0|2,0 2,8|1,8 3,8',
 J:'6,0 6,6.6 4.6,8 1.5,8 0,6.6 0,5',
 K:'0,0 0,8|6,0 1,4 6,8',
 L:'0,0 0,8 6,8',
 M:'0,8 0,0 3,4.4 6,0 6,8',
 N:'0,8 0,0 6,8 6,0',
 O:'1.2,0 4.8,0 6,1.2 6,3.5|6,4.5 6,6.8 4.8,8 1.2,8 0,6.8 0,1.2 1.2,0',
 P:'0,8 0,0 4.5,0 6,1.3 6,3.1 4.5,4.4 1,4.4',
 Q:'1.2,0 4.8,0 6,1.2 6,6.8 4.8,8 1.2,8 0,6.8 0,1.2 1.2,0|3.9,5.9 6.5,8.5',
 R:'0,8 0,0 4.5,0 6,1.3 6,3.1 4.5,4.4 1,4.4|3.7,5 6,8',
 S:'6,1 4.7,0 1.3,0 0,1.3 0,2.8 1.2,4 4.8,4 6,5.2 6,6.7 4.7,8 1.3,8 0,7',
 T:'0,0 6,0|3,0 3,8',
 U:'0,0 0,6.5 1.5,8 4.5,8 6,6.5 6,0',
 V:'0,0 3,8 6,0',
 W:'0,0 1,8 3,4 5,8 6,0',
 X:'0,0 6,8|6,0 0,8',
 Y:'0,0 3,4 6,0|3,4 3,8',
 Z:'0,0 6,0 0,8 6,8',
 '0':'1.3,0 4.7,0 6,1.3 6,6.7 4.7,8 1.3,8 0,6.7 0,1.3 1.3,0|1.7,6.3 4.3,1.7',
 '1':'0,2 2.5,0 2.5,8|0.2,8 4.8,8',
 '2':'0,1.2 1.3,0 4.7,0 6,1.3 6,3 0,8 6,8',
 '3':'0,0 4.7,0 6,1.3 6,3 4.7,4 2.5,4|4.7,4 6,5.2 6,6.7 4.7,8 0,8',
 '4':'4.5,8 4.5,0 0,5.1 6,5.1',
 '5':'6,0 0,0 0,3.8 4.7,3.8 6,5 6,6.7 4.7,8 0,8',
 '6':'5.6,0 1.4,0 0,1.4 0,6.7 1.3,8 4.7,8 6,6.7 6,5.1 4.7,3.8 1,3.8',
 '7':'0,0 6,0 2,8',
 '8':'1.4,0 4.6,0 6,1.3 6,2.8 4.7,4 1.3,4 0,2.8 0,1.3 1.4,0|1.3,4 0,5.2 0,6.7 1.3,8 4.7,8 6,6.7 6,5.2 4.7,4',
 '9':'6,4.2 1.3,4.2 0,2.9 0,1.3 1.3,0 4.7,0 6,1.3 6,6.7 4.7,8 0.4,8',
 '-':'0,4 3.5,4','/':'0,8 4.5,0',':':'1,2 1.3,2|1,6 1.3,6',
 '.':'0.8,7.8 1.2,7.8','·':'0.8,4 1.2,4','?':'0,1 1.2,0 4.4,0 5.6,1.2 5.6,2.6 3,4.6 3,5.4|3,7.7 3.2,7.7',
 '&':'5.8,7.8 1,2.5 1,1.1 2.2,0 4,0 5,1.2 5,2.3 0,5.3 0,6.8 1.3,8 3.8,8 6,5.7',
 '—':'0,4 5.8,4','№':'0,8 0,0 4.5,8 4.5,0|6,1 7.5,1 8.1,1.8 8.1,3.3 7.5,4 6,4 5.5,3.3 5.5,1.8 6,1|5.5,6 8.1,6',
};
const cyr={
 \u0410:latin.A,\u0411:'0,8 0,0 5.8,0|1,3.6 4.6,3.6 6,4.9 6,6.7 4.6,8 1,8',
 \u0412:latin.B,\u0413:'0,8 0,0 6,0',
 \u0414:'0,8 0,6.8 1,6.8 2,0 5.3,0 5.3,6.8 6.5,6.8 6.5,8|1,6.8 5.3,6.8',
 \u0415:latin.E,\u0401:latin.E+'|1.5,-1.5 1.8,-1.5|4.5,-1.5 4.8,-1.5',
 \u0416:'3.5,0 3.5,8|0,0 2.9,4 0,8|7,0 4.1,4 7,8',
 \u0417:latin['3'],\u0418:'0,0 0,8 6,0 6,8',
 \u0419:'0,0 0,8 6,0 6,8|1.7,-1.5 2.4,-.8 3.6,-.8 4.3,-1.5',
 \u041a:latin.K,\u041b:'0,8 2.2,0 6,0 6,8',
 \u041c:latin.M,\u041d:latin.H,\u041e:latin.O,\u041f:'0,8 0,0 6,0 6,8',
 \u0420:latin.P,\u0421:latin.C,\u0422:latin.T,\u0423:'0,0 3.6,4.5|6,0 2.8,7.2 1.7,8 0,8',
 \u0424:'3.5,0 3.5,8|2.8,1.3 1.2,1.3 0,2.5 0,5.5 1.2,6.7 2.8,6.7|4.2,1.3 5.8,1.3 7,2.5 7,5.5 5.8,6.7 4.2,6.7',
 \u0425:latin.X,\u0426:'0,0 0,7 5.5,7 5.5,0|5.5,7 6.6,7 6.6,8.5',
 \u0427:'0,0 0,3.3 1.2,4.5 6,4.5|6,0 6,8',
 \u0428:'0,0 0,8 7,8 7,0|3.5,0 3.5,7',
 \u0429:'0,0 0,7 7,7 7,0|3.5,0 3.5,7|7,7 8,7 8,8.5',
 \u042a:'0,0 2,0 2,8 5.3,8 6.6,6.7 6.6,5 5.3,3.7 3,3.7',
 \u042b:'0,0 0,8 3.3,8 4.6,6.7 4.6,5 3.3,3.7 1,3.7|6.5,0 6.5,8',
 \u042c:'0,0 0,8 4.7,8 6,6.7 6,5 4.7,3.7 1,3.7',
 \u042d:'0,1 1.2,0 4.8,0 6,1.2 6,6.8 4.8,8 1.2,8 0,7|2.1,4 5,4',
 \u042e:'0,0 0,8|0,4 2,4|3,1.2 4.2,0 6.8,0 8,1.2 8,3.5|8,4.5 8,6.8 6.8,8 4.2,8 3,6.8 3,1.2',
 \u042f:'6,8 6,0 1.5,0 0,1.3 0,3.1 1.5,4.4 5,4.4|2.4,5 0,8'
};
const specs={...latin,...cyr};
const widths={I:4,'1':4.8,'-':3.5,'/':4.5,':':2,'.':2,'·':2,'№':8.1,\u0416:7,\u0424:7,\u0428:7,\u0429:8,\u042e:8,\u0414:6.5,\u0426:6.6,\u042a:6.6,\u042b:6.5};
const GLYPHS=Object.fromEntries(Object.entries(specs).map(([c,paths])=>[c,{
 width:widths[c]??6,
 paths:paths.split('|').map(p=>p.split(' ').map(pair=>pair.split(',').map(Number)))
}]));
const TRACK=1.25, SPACE=3.5;
const glyphWidth=c=>c===' '?SPACE:(GLYPHS[c]?.width??6);
const canonical=text=>String(text??'').toUpperCase().replace(/\s+/g,' ').trim();

export function unsupportedStencilCharacters(label){
 return [...new Set([...canonical(label)].filter(c=>c!==' '&&!GLYPHS[c]))];
}
export function stencilUnits(label){
 const chars=[...canonical(label)];
 return chars.reduce((total,c)=>total+glyphWidth(c)+TRACK,0)-(chars.length?TRACK:0);
}
function layouts(label,max,maxHeight,ideal,maxLines){
 const text=canonical(label);if(!text)return {text,lines:[],height:0,width:0};
 function candidate(lines){
   const widest=Math.max(...lines.map(stencilUnits));
   // Height includes ~1.5 top/bottom margin for accents/tails.
   const scale=Math.min(ideal/8,max/(widest+1),maxHeight/(10*lines.length+Math.max(0,lines.length-1)));
   return {text,lines,height:scale*8,width:(widest+1)*scale,scale};
 }
 let best=candidate([text]);
 const words=text.split(' ');
 if(maxLines>1)for(let i=1;i<words.length;i++){
   const p=candidate([words.slice(0,i).join(' '),words.slice(i).join(' ')]);
   if(p.height>best.height*1.04)best=p;
 }
 return best;
}
function drawLine(ctx,label,x,y,scale,align,color,die=null){
 const units=stencilUnits(label);
 let px=align==='center'?x-units*scale/2:x+scale*.5;
 const top=y-scale*4;
 ctx.strokeStyle=color;ctx.lineWidth=scale*(die?.stroke??1.05);ctx.lineCap='square';ctx.lineJoin='miter';
 for(const c of label){
   const glyph=GLYPHS[c];
   if(glyph){
     ctx.beginPath();
     for(const path of glyph.paths){
       path.forEach(([gx,gy],i)=>{
         // Keep the advance, but pull both edges of the punch inwards.
         // A thicker line alone fuses adjacent stems on the oblique plate.
         const u=die?glyph.width/2+(gx-glyph.width/2)*die.width:gx;
         const v=die?4+(gy-4)*die.height:gy;
         if(i===0)ctx.moveTo(px+u*scale,top+v*scale);
         else ctx.lineTo(px+u*scale,top+v*scale);
       });
     }
     ctx.stroke();
   }else if(c!==' '){
     // Preserve unknown letters rather than silently substituting another name.
     ctx.font='600 '+Math.floor(scale*8)+'px sans-serif';ctx.fillStyle=color;ctx.textBaseline='middle';ctx.textAlign='left';
     ctx.fillText(c,px,y);
   }
   px+=(glyphWidth(c)+TRACK)*scale;
 }
}

// Short legends on the three physical reception lintels. The taller punch
// compensates for vertical foreshortening without changing the atlas font.
export function stampOpening(ctx,label,x,y,max,available,color){
 const text=canonical(label);
 const die={width:.74,stroke:1.46,height:1.5};
 const scale=Math.min(max/(stencilUnits(text)+1),available/(die.height*9+die.stroke));
 const height=scale*8*die.height;
 if(height<available*.52 || unsupportedStencilCharacters(text).length)
   return fitArrivalTitle(ctx,text,x,y,max,{maxHeight:available,ideal:available*.8,color,align:'center'});
 ctx.save();
 ctx.miterLimit=2;
 drawLine(ctx,text,x,y,scale,'center',color,die);
 ctx.restore();
 return {text,lines:[text],width:(stencilUnits(text)+1)*scale,height,scale,color};
}

// Returns exact fitted text/layout for deterministic, renderer-independent QA.
// Glyphs are paths with typographic tracking, not per-pixel blocks, and never squeezed.
export function fitArrivalTitle(ctx,label,x,y,max,{maxHeight=80,ideal=48,maxLines=2,align='left',color=ctx.fillStyle}={}){
 const layout=layouts(label,max,maxHeight,ideal,maxLines);
 if(!layout.lines.length)return {...layout,x,y,align,color,unsupported:[]};
 ctx.save();
 const step=layout.scale*11;
 layout.lines.forEach((line,i)=>drawLine(ctx,line,x,y+(i-(layout.lines.length-1)/2)*step,layout.scale,align,color));
 ctx.restore();
 return {...layout,x,y,align,color,unsupported:unsupportedStencilCharacters(label)};
}

