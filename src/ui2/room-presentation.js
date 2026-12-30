// Presentation only: canonical state/quests/map visits are untouched. A destination
// is published after two successful matching frame submissions, giving the first
// frame a browser paint opportunity. No timer or extra simulation step is added.
export function createRoomPresentation(){
  let presented=null,submitted=null,pending=null;
  return {
    get current(){return presented;},
    request(id,first=false){
      if(typeof id!=='string'||!id)return false;
      if(pending?.id===id)pending.first ||= first===true;
      else pending={id,first:first===true};
      if(submitted!==id)submitted=null;
      return presented!==id;
    },
    reset(){pending=null;submitted=null;},
    afterRenderedFrame(roomId,logicalRoomId,ready){
      // A newer logical destination or canceled transition invalidates an older banner.
      if(pending&&pending.id!==logicalRoomId)pending=null;
      if(!ready||!roomId||roomId!==logicalRoomId){submitted=null;return null;}
      if(presented===roomId&&!pending){submitted=roomId;return null;}
      if(submitted!==roomId){submitted=roomId;return null;}
      const first=pending?.id===roomId&&pending.first===true;
      presented=roomId;pending=null;
      return {id:roomId,first};
    }
  };
}
