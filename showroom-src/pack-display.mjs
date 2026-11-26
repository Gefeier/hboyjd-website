import {readFile, writeFile} from 'node:fs/promises';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
const dir=new URL('../assets/models/plan133-r14/edges/',import.meta.url);
const manifest=JSON.parse(await readFile(new URL('manifest.json',dir),'utf8'));
const buffers=[];
for(const part of manifest.parts){
 const file=part.files.display;
 const bytes=await readFile(new URL(file.file,dir));
 if(createHash('sha256').update(bytes).digest('hex')!==file.sha256) throw Error(file.file);
 buffers.push(bytes);
}
const packed=gzipSync(Buffer.concat(buffers),{level:9});
await writeFile(new URL('display-v1.bin.gz',dir),packed);
console.log(packed.length);
