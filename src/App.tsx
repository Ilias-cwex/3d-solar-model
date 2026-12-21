import { useEffect, useState } from 'react';
import LandingPage from '@/components/LandingPage';
import SolarSimulator from '@/components/SolarSimulator';

function useHashRoute(): string {
  const [hash, setHash] = useState(window.location.hash || '#/');
  useEffect(() => {
    const onChange = () => setHash(window.location.hash || '#/');
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return hash;
}

function App() {
  const hash = useHashRoute();
  if (hash.startsWith('#/sim')) {
    return <SolarSimulator />;
  }
  return <LandingPage />;
}

export default App;
