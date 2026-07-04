import React from 'react';
import ReactDOM from 'react-dom/client';
import '@ant-design/x-markdown/dist/x-markdown.css';
import './styles/index.css';
import App from './App';
import { ErrorBoundary } from './components/ui/ErrorBoundary';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);
