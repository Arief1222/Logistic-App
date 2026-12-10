import { useState } from 'react';
import App from './App';
import Home from './Home';

type View = 'home' | 'monitor';

/** Menu awal -> fitur yang dipilih. */
function Root() {
  const [view, setView] = useState<View>('home');
  return view === 'home' ? (
    <Home onOpenMonitor={() => setView('monitor')} />
  ) : (
    <App onBack={() => setView('home')} />
  );
}

export default Root;
