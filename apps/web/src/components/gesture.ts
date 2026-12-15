/** Ignore idle time before a movement sample so a held touch cannot turn a new flick into a slow drag. */
export function dragVelocity(previous:number,delta:number,elapsed:number){
 if(elapsed<=0)return previous;
 if(elapsed>90)return 0;
 return previous*.25+(delta/elapsed)*.75;
}

// Distances are CSS pixels. A paused drag uses distance; only a recent, deliberate flick uses velocity.
export function pageTarget(index:number, displacement:number, width:number, velocity:number, count:number){
 const distance=Math.abs(displacement), direction=displacement<0?1:-1;
 const reversed=velocity*displacement<0&&Math.abs(velocity)>.35;
 const passed=distance>=width*.5;
 const flick=distance>=18&&Math.abs(velocity)>=.35&&!reversed;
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

/**
 * Decides whether the bottom bar is collapsed while a page scrolls.
 * Scroll positions are clamped to the real scroll range, so the iOS rubber-band bounce at the very top or bottom
 * (positions beyond the range, then settling back) never counts as a deliberate scroll up.
 * Expanding needs a real upward scroll of `upDistance` px from the lowest point reached; collapsing needs a downward move over `jitter` px.
 */
export function dockCompactState(compact:boolean,rawY:number,previous:number,anchor:number,max:number,upDistance=40,jitter=5){
 const y=Math.max(0,Math.min(rawY,Math.max(0,max)));
 if(y<24)return {compact:false,y,anchor:y};
 if(y>previous)return {compact:y-previous>jitter?true:compact,y,anchor:y};
 if(y<previous&&anchor-y>=upDistance)return {compact:false,y,anchor};
 return {compact,y,anchor};
}

/** Short remaining distances should not consume a full tab animation. */
export function settleDuration(distance:number,width:number){
 return Math.round(90+100*Math.min(1,Math.abs(distance)/Math.max(1,width)));
}

/** Critically damped page motion, in CSS pixels and milliseconds.
 * Keep the release velocity, but prevent overshooting the selected page. */
export function pageSpring(start:number,target:number,velocity:number,elapsed:number){
 const omega=.03,offset=start-target;
 const limit=omega*Math.abs(offset);
 const initial=Math.max(-limit,Math.min(limit,velocity));
 const b=initial+omega*offset,t=Math.max(0,elapsed),decay=Math.exp(-omega*t);
 return {position:target+(offset+b*t)*decay,velocity:(b-omega*(offset+b*t))*decay};
}
