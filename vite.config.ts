import { readFileSync } from 'node:fs';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';

export default defineConfig(({ command, mode }) => {
  if (command === 'build') {
    const env = loadEnv(mode, process.cwd(), 'VITE_');
    const privateSettings = ['VITE_FIREBASE_APPCHECK_DEBUG_TOKEN', 'VITE_FIREBASE_API_KEY'];
    if (privateSettings.some((key) => env[key]?.trim())) {
      throw new Error('The distributable build requires empty Firebase API key and App Check debug token settings. Firebase Hosting supplies the web configuration at runtime.');
    }
  }

  return {
    plugins: [
      react(), tailwindcss(),
      {
        name: 'poker-lab-license-files',
        generateBundle() {
          for (const name of ['LICENSE', 'NOTICE']) {
            this.emitFile({ type: 'asset', fileName: `licenses/Poker-Lab-${name}.txt`,
              source: readFileSync(new URL(name, import.meta.url), 'utf8') });
          }
        },
      },
    ],
    // React in its own chunk, loaded with the page as before; Firebase stays a separate chunk loaded on demand.
    build: {
      license: { fileName: 'licenses/bundled-packages.md' },
      rolldownOptions: {
        output: {
          codeSplitting: { groups: [{ name: 'react', test: /[\\/]node_modules[\\/](?:react|react-dom|scheduler)[\\/]/ }] },
        },
      },
    },
    server: { host: '127.0.0.1', port: 4710, strictPort: true },
    preview: { host: '127.0.0.1', port: 4710, strictPort: true },
    test: { include: ['src/**/*.test.ts', 'src/**/*.test.tsx'], environment: 'node' },
  };
});
