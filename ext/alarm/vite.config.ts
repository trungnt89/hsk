import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    publicDir: false as const,
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'copy-extention-dir',
        closeBundle() {
          const srcDir = path.resolve(__dirname, 'extention');
          const destDir = path.resolve(__dirname, 'dist/extention');
          if (fs.existsSync(srcDir)) {
            fs.cpSync(srcDir, destDir, {recursive: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
