import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import './styles.css';

// Where the phones go, when it isn't this page's own address (useHostGame.ts): from whatever page it's opened on.
try {
  const join = new URLSearchParams(location.search).get('join');
  if (join !== null) localStorage.setItem('daerosquiz.join', join);
} catch {
  /* its own */
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
