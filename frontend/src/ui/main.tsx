import 'katex/dist/katex.min.css';
import './styles.css';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { ready } from './client.ts';

const root = createRoot(document.getElementById('root')!);
ready.then(
  (build) => root.render(<App build={build} />),
  (e: Error) => root.render(<p className="error page">Could not open the data: {e.message}</p>),
);
