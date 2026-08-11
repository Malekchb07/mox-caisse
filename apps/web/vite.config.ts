import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@caisse/shared': path.resolve(__dirname, '../../packages/shared/src'),
      '@caisse/types': path.resolve(__dirname, '../../packages/types/src'),
      '@caisse/ui': path.resolve(__dirname, '../../packages/ui/src'),
      '@caisse/utils': path.resolve(__dirname, '../../packages/utils/src'),
    },
  },
});
