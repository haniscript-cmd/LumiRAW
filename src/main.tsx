import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { applyThemeToDocument, loadCustomThemes } from './utils/themeSystem';
import { loadStudioSettings } from './utils/settingsStore';

try {
  const settings = loadStudioSettings();
  const customThemes = loadCustomThemes();
  applyThemeToDocument(settings.themeId, customThemes);
} catch {
  // Fallback to default CSS theme tokens
}

createRoot(document.getElementById('root')!).render(<App />);
