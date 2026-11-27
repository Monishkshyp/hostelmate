// Distances are CSS pixels. A paused drag uses distance; only a recent, deliberate flick uses velocity.
export function pageTarget(index:number, displacement:number, width:number, velocity:number, count:number){
 const distance=Math.abs(displacement), direction=displacement<0?1:-1;
 const reversed=velocity*displacement<0&&Math.abs(velocity)>.35;
 const passed=distance>=width*.28;
 const flick=distance>=18&&Math.abs(velocity)>=.45&&!reversed;
 return Math.max(0,Math.min(count-1,index+((passed&&!reversed)||flick?direction:0)));
}
export function dockTarget(start:number, fraction:number, count:number){
 const delta=fraction-start;
 return Math.max(0,Math.min(count-1,start+(Math.abs(delta)>.35?Math.sign(delta)*Math.max(1,Math.round(Math.abs(delta))):0)));
}
export function boundedPosition(x:number,width:number,count:number){
 const minimum=-(count-1)*width;
 if(x>0)return x*.22/(1+x/width);
 if(x<minimum)return minimum+(x-minimum)*.22/(1+(minimum-x)/width);
 return x;
}

/** Touch starts implicitly captured by the touched child. Transferring it to the swipe owner
 * emits a bubbling lostpointercapture from that child; that is not a cancelled swipe. */
export function captureLossCancels(target:unknown,owner:unknown,pointerId:number,activePointerId:number|undefined,ownerStillCaptures:boolean){
 return activePointerId!==undefined&&pointerId===activePointerId&&target===owner&&!ownerStillCaptures;
}
