import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) {
            return undefined;
          }
          if (id.includes('/react/') || id.includes('/react-dom/')) {
            return 'react-vendor';
          }
          if (id.includes('/@ant-design/x') || id.includes('/@ant-design/x-markdown')) {
            return 'ant-design-x';
          }
          if (
            id.includes('/antd/')
            || id.includes('/@ant-design/icons')
            || id.includes('/@ant-design/cssinjs')
            || id.includes('/@ant-design/cssinjs-utils')
            || id.includes('/@ant-design/colors')
            || id.includes('/@ant-design/fast-color')
          ) {
            return 'antd-core';
          }
          if (id.includes('/rc-')) {
            return 'rc-vendor';
          }
          return undefined;
        },
      },
    },
  },
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:3000',
    },
  },
});
