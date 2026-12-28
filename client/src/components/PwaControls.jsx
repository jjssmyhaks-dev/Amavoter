import React, { useEffect, useState } from 'react';
import Icon from './Icons';

// Keep the browser's install event even while the login screen is visible.
let deferredInstallPrompt = null;
const promptListeners = new Set();
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    promptListeners.forEach((listener) => listener(event));
  });
}

export default function PwaControls() {
  const [installPrompt, setInstallPrompt] = useState(deferredInstallPrompt);
  const [online, setOnline] = useState(navigator.onLine);

  useEffect(() => {
    const promptListener = (event) => setInstallPrompt(event);
    promptListeners.add(promptListener);
    if (deferredInstallPrompt) setInstallPrompt(deferredInstallPrompt);
    const wentOnline = () => setOnline(true);
    const wentOffline = () => setOnline(false);
    window.addEventListener('online', wentOnline);
    window.addEventListener('offline', wentOffline);
    return () => {
      promptListeners.delete(promptListener);
      window.removeEventListener('online', wentOnline);
      window.removeEventListener('offline', wentOffline);
    };
  }, []);

  async function install() {
    if (!installPrompt) return;
    await installPrompt.prompt();
    await installPrompt.userChoice;
    deferredInstallPrompt = null;
    setInstallPrompt(null);
  }

  return <div className="pwa-controls">
    {!online && <span className="offline-badge" role="status"><span className="offline-dot" />Offline shell</span>}
    {installPrompt && <button className="install-button" type="button" onClick={install}><Icon name="download" size={16} />Install app</button>}
  </div>;
}
