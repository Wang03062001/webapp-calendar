import { mkdir, copyFile, cp } from 'node:fs/promises';
await mkdir('dist', { recursive: true });
await copyFile('index.html', 'dist/index.html');
await copyFile('manifest.webmanifest', 'dist/manifest.webmanifest');
await copyFile('favicon.svg', 'dist/favicon.svg');
await copyFile('.nojekyll', 'dist/.nojekyll');
await cp('src', 'dist/src', { recursive: true });
await cp('public', 'dist/public', { recursive: true });
console.log('Static production build created in dist/');
