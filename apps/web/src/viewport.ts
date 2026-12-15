/** The visual viewport can retain a pan offset after rotation or pinch zoom.
 * Only a focused editor plus a substantial height reduction represents a keyboard. */
export function viewportLayout(layoutHeight:number,visualHeight:number,offsetTop:number,scale:number,editing:boolean){
 const keyboard=editing&&Math.abs(scale-1)<.05&&layoutHeight-visualHeight>120;
 return {
  height:keyboard?`${Math.max(1,Math.min(layoutHeight,visualHeight))}px`:'100dvh',
  top:keyboard?`${Math.max(0,Math.min(offsetTop,layoutHeight-visualHeight))}px`:'0px',
 };
}
