// GitHub Pages is static. Only this build runs our room relay in the screen tab.
import { build } from 'esbuild';
import { readFile, writeFile, mkdir, readdir, copyFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';

const dest = process.argv[2];
if (!dest) throw Error('Pass an empty output directory');
const base = '/AhadHashmani';
await mkdir(dest, { recursive: true });
if ((await readdir(dest)).length) throw Error('Refusing to overwrite an existing build');
await writeFile(resolve(dest, '.nojekyll'), '');
await copyFile('node_modules/peerjs/LICENSE', resolve(dest, 'PEERJS-LICENSE.txt'));
for (const folder of ['public', 'shared']) {
  for (const f of await readdir(folder, { recursive: true, withFileTypes: true })) {
    if (!f.isFile() || f.name.startsWith('.') || ['controller-sw.js', 'login.html'].includes(f.name)) continue;
    const src = resolve(f.parentPath, f.name);
    const file = resolve(dest, folder === 'public' ? '' : 'shared', relative(folder, src));
    await mkdir(resolve(file,'..'), { recursive: true });
    if (!/\.(js|html|css|webmanifest)$/.test(file)) {
      await copyFile(src,file);
      continue;
    }
    let source = await readFile(src,'utf8');
    // Rebase root-relative assets, including the previously built arcade.
    source = source.replace(/(["'`(])\/(?=(?:kaleydo|brand|clips|assets|icons|js|css|fonts|shared|vendor)\/|(?:controller|golf|athlete|index)\.html|controller\.webmanifest|phone-\d+\.png)/g, '$1'+base+'/');
    if (f.name.startsWith('main-') && file.includes('/kaleydo/')) {
      // The built-in title screen should display the same join URL as the lobby.
      source = source.replace(/`\/api\/qr\.svg[^`]*`/g, 'window.parent.document.getElementById("qr").querySelector("img").src');
    }
    if (file.endsWith('.html')) {
      source = source.replace('<head>', '<head><meta name="referrer" content="no-referrer"><script src="'+base+'/party.js"></script>')
        .replace(/.*navigator\.serviceWorker\.register.*\n/g, '')
        .replaceAll('/socket.io/socket.io.js',base+'/socket.js')
        .replace('<a id="nav-account" class="navbtn" href="/login.html?next=/">Sign in</a>',
          '<button class="navbtn" onclick="paperFeedback()">Feedback</button>')
        .replace('</head>','<style>#auth-form,#auth-page,#auth-panel,#auth-error{display:none!important}</style></head>');
    }
    if (f.name === 'golf-phone.js') source = source.replace('/socket.io/socket.io.js',base+'/socket.js');
    if (f.name === 'playtest.js') source = source.replace('The host keeps the last 2,000 events.', 'The game screen keeps the last 2,000 events in this tab. Use Feedback to share a summary.');
    await writeFile(file,source);
  }
}
await writeFile(resolve(dest, 'socket.js'), '// window.io is installed by party.js.\n');
await build({
  entryPoints:['tools/pages/party.js'], bundle:true, minify:true, preserveSymlinks:true, outfile:resolve(dest,'party.js'),
  define:{ PAPER_BASE:JSON.stringify(base), 'process.env.DATA_DIR':'"browser"', 'process.env.GOLF_PROFILES_FILE':'"golf"' },
  plugins:[{name:'browser-room',setup(b){
    b.onResolve({filter:/^(?:node:(?:crypto|path|fs\/promises)|ws|\.\/(?:store|accounts)\.js)$/},()=>({path:resolve('tools/pages/browser.js')}));
  }}],
});
