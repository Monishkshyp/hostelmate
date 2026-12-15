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
 return Math.round(70+80*Math.min(1,Math.abs(distance)/Math.max(1,width)));
}

/** Critically damped page motion, in CSS pixels and milliseconds.
 * Keep the release velocity, but prevent overshooting the selected page. Settles in about 160 ms for a full page. */
export function pageSpring(start:number,target:number,velocity:number,elapsed:number){
 const omega=.06,offset=start-target;
 const limit=omega*Math.abs(offset);
 const initial=Math.max(-limit,Math.min(limit,velocity));
 const b=initial+omega*offset,t=Math.max(0,elapsed),decay=Math.exp(-omega*t);
 return {position:target+(offset+b*t)*decay,velocity:(b-omega*(offset+b*t))*decay};
}

/**
 * Which page a released swipe lands on, from where the track actually is (works mid-animation too).
 * A deliberate flick goes to the next page boundary in the flick direction; otherwise the nearest page wins.
 * `position` is the track offset (0, -width, -2*width…); `moved` is how far the finger travelled this gesture.
 */
export function releaseTarget(position:number,width:number,velocity:number,moved:number,count:number){
 const f=-position/Math.max(1,width);
 const flick=Math.abs(moved)>=18&&Math.abs(velocity)>=.35&&Math.sign(velocity)===Math.sign(moved);
 const target=flick?(velocity<0?Math.ceil(f-1e-3):Math.floor(f+1e-3)):Math.round(f);
 return Math.max(0,Math.min(count-1,target));
}

/**
 * Motion from the released position to the chosen page, continuous with the finger:
 * - moving toward the page: a glide that starts at exactly the release speed and arrives at rest without overshoot.
 *   A fast flick only slows down; a normal flick may pick up slightly (at most about a third) and a slow release
 *   far from the page picks up more, so no glide takes longer than 250 ms and the page never drifts in;
 * - paused or moving away: the critically damped spring, which starts from the actual velocity.
 */
export function pageMotion(start:number,target:number,velocity:number){
 const distance=target-start,abs=Math.abs(distance);
 const toward=velocity*distance>0?Math.abs(velocity):0;
 if(abs>=.5&&toward>=.3){
  // `power` is the release speed relative to the average speed the glide needs (1.5 or more: it only slows down).
  let duration=Math.max(70,Math.min(250,2*abs/toward));
  if(toward*duration/abs<1.5&&1.5*abs/toward<=250)duration=1.5*abs/toward;
  const power=Math.min(6,toward*duration/abs);
  if(power<3){
   // Cubic Hermite from the release speed to rest; for power 2 this is the constant-deceleration curve.
   const carry=toward*duration*Math.sign(distance);
   return (t:number)=>{
    const s=Math.max(0,Math.min(1,t/duration));
    return {position:start+distance*(3*s*s-2*s*s*s)+carry*(s-2*s*s+s*s*s),velocity:(distance*(6*s-6*s*s)+carry*(1-4*s+3*s*s))/duration,done:s>=1};
   };
  }
  return (t:number)=>{
   const s=Math.max(0,Math.min(1,t/duration)),rest=1-s;
   return {position:start+distance*(1-rest**power),velocity:distance*power*rest**(power-1)/duration,done:s>=1};
  };
 }
 return (t:number)=>{
  const state=pageSpring(start,target,velocity,t);
  return {...state,done:abs<.5||Math.abs(state.position-target)<.25&&Math.abs(state.velocity)<.01||t>=320};
 };
}
