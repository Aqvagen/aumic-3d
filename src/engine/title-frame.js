// The opaque title has its own DOM/canvas visual. Stop the hidden game frame;
// in-game overlays are deliberately not considered here. Developer grab can
// explicitly require hidden scene rendering.
export function createTitleFrameGate(){
  let suspended=false;
  return (titleOpen,forceRender=false)=>{
    if(titleOpen&&!forceRender){
      if(!suspended){suspended=true;return 'suspend';}
      return 'skip';
    }
    if(suspended){suspended=false;return 'resume';}
    return 'draw';
  };
}
