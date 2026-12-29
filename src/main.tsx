import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { FirestoreErrorBoundary } from './components/FirestoreErrorBoundary';

createRoot(document.getElementById('root')!).render(
  <FirestoreErrorBoundary>
    <App />
  </FirestoreErrorBoundary>
);
