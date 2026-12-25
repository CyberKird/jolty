import path from 'node:path'
import react from '@vitejs/plugin-react'
const root = path.resolve(import.meta.dirname, '../..')
export default { root: import.meta.dirname, base: './', plugins: [react()], resolve: { alias: { '@shared': path.join(root, 'src/shared') } }, build: { outDir: path.join(root, 'out-test/mark-gallery'), emptyOutDir: true } }
