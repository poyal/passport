// Only the explicit sparse comparison uses this pinned reference adapter.
import {pathToFileURL} from 'node:url';
import {optimized} from '../offline-58/mvs-fast.mjs';
import {renderer} from './render.mjs';
if(process.argv[3]!=='sparse63')throw Error('unexpected mode');
const root=pathToFileURL(process.argv[4]);
const {default:Base}=await import(root.href);
const tables=await import(new URL('mvs-tables.js',root).href);
const {idctFlat}=await import(new URL('mvs-idct.js',root).href);
export default renderer(optimized(Base),tables,idctFlat);
