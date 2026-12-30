// The visual/controller instance is room-local; the campaign owns plain JSON.
export function createNpcRoomMemory({read,write,enabled=()=>true,canCapture=()=>true}={}){
 let current=null;
 return {
  bind(roomId,routines,validatePose){
   current={roomId,routines};
   if(!enabled()||!roomId||!routines)return 0;
   return routines.restore(read?.(roomId),validatePose);
  },
  capture(){
   if(!current?.roomId||!current.routines||!enabled()||!canCapture())return false;
   write?.(current.roomId,current.routines.snapshot());return true;
  },
  detach(){const result=this.capture();current=null;return result;}
 };
}
