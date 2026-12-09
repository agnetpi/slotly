import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { Capacitor } from '@capacitor/core';
// SLOTLY: Fredoka — заголовки, Poppins — интерфейс. У обоих нет кириллицы, поэтому для русского и казахского
// браузер берёт следующий шрифт из стека: Nunito (округлый, как Fredoka) и Onest (как Poppins, с табличными цифрами).
import '@fontsource/fredoka/500.css';
import '@fontsource/fredoka/600.css';
import '@fontsource/poppins/400.css';
import '@fontsource/poppins/500.css';
import '@fontsource/poppins/600.css';
import '@fontsource/nunito/600.css';
import '@fontsource/nunito/700.css';
import '@fontsource/onest/400.css';
import '@fontsource/onest/500.css';
import '@fontsource/onest/600.css';
import './styles.css';
import './slotly.css';
import App from './App';

// В APK файлы уже внутри приложения — service worker нужен только веб-версии
if (!Capacitor.isNativePlatform()) registerSW({ immediate: true });

// экран загрузки (index.html) убираем, когда приложение готово
requestAnimationFrame(() => {
  const s = document.getElementById('splash');
  if (s) { s.classList.add('is-out'); setTimeout(() => s.remove(), 450); }
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
