import { createRoot } from 'react-dom/client';
import './styles.css';
import { App } from './App';
import { initTheme } from './theme';
initTheme();
createRoot(document.getElementById('root')!).render(<App />);
// Service workers require HTTPS (localhost is the local-development exception).
if('serviceWorker' in navigator && window.isSecureContext && import.meta.env.PROD){window.addEventListener('load',()=>{navigator.serviceWorker.register('/sw.js',{updateViaCache:'none'}).then(r=>r.update()).catch(()=>{/* online UI still works; outbox reports storage errors separately */})});}
