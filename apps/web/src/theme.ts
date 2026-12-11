// Appearance: follows the device on first use, then remembers the person's choice when storage is available.
export type Theme='dark'|'light';
const KEY='hostelmate.theme';
const read=():Theme|null=>{try{const v=window.localStorage.getItem(KEY);return v==='dark'||v==='light'?v:null}catch{return null}};
export const systemTheme=():Theme=>window.matchMedia?.('(prefers-color-scheme: light)').matches?'light':'dark';
export const currentTheme=():Theme=>document.documentElement.dataset.theme==='light'?'light':'dark';
export function applyTheme(theme:Theme){
 document.documentElement.dataset.theme=theme;
 document.querySelector('meta[name="theme-color"]')?.setAttribute('content',theme==='light'?'#F7F7F8':'#0D0D0F');
 window.dispatchEvent(new Event('hostelmate:theme'));
}
export function initTheme(){
 applyTheme(read()??systemTheme());
 window.matchMedia?.('(prefers-color-scheme: light)').addEventListener?.('change',()=>{if(!read())applyTheme(systemTheme())});
}
export function setTheme(theme:Theme){try{window.localStorage.setItem(KEY,theme)}catch{/* choice still applies for this visit */}applyTheme(theme)}
