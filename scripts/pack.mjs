import {createHash} from 'node:crypto';
import {mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {availableParallelism} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {brotliCompress, constants} from 'node:zlib';

process.env.UV_THREADPOOL_SIZE = availableParallelism();

const PART = 8 << 20;
const [stuff, web] = process.argv.slice(2), out = join(web, 'game');

function unityFiles(data) {
    const files = [];
    for (let at = 20; at < data.readUInt32LE(16);) {
        const [offset, size, length] = [0, 4, 8].map(field => data.readUInt32LE(at + field));
        files.push([`/${data.toString('utf8', at + 12, at + 12 + length)}`, data.subarray(offset, offset + size)]);
        at += 12 + length;
    }
    return files;
}

async function pack(data, squeeze) {
    const params = {[constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: data.length};
    const name = createHash('sha256').update(data).digest('hex').slice(0, 16), packed = squeeze ? await promisify(brotliCompress)(data, {params}) : data;
    writeFileSync(join(out, name), packed);
    return [name, packed.length, data.length, Number(squeeze)];
}

const build = readdirSync(join(web, 'Build')).map(name => join(web, 'Build', name));
const [data, code, wasm] = ['.data', '.framework.js', '.wasm'].map(ending => build.find(path => path.endsWith(ending)));
const files = unityFiles(readFileSync(data));
for (const name of readdirSync(stuff, {recursive: true}).sort()) {
    if (statSync(join(stuff, name)).isFile()) files.push([`/game/Stuff/${name}`, readFileSync(join(stuff, name))]);
}
const isSound = ([path]) => path.endsWith('.resource'), entries = [], parts = [];
const program = [['code', readFileSync(code)], ['wasm', readFileSync(wasm)], ...files.filter(file => !isSound(file))];
let at = 0;
for (const [group, squeeze] of [[program, true], [files.filter(isSound), false]]) {
    const stream = Buffer.concat(group.map(([, content]) => content));
    for (const [path, content] of group) {
        entries.push([path, at, content.length]);
        at += content.length;
    }
    for (let i = 0; i < stream.length; i += PART) parts.push([stream.subarray(i, i + PART), squeeze]);
}
mkdirSync(out);
const table = await Promise.all(parts.map(([part, squeeze]) => pack(part, squeeze)));
const [codeEntry, wasmEntry, ...others] = entries, script = join(web, 'files.js');
const manifest = JSON.stringify({parts: table, code: codeEntry, wasm: wasmEntry, files: others});
writeFileSync(script, readFileSync(script, 'utf8').replace('GAME_FILES', () => manifest));
for (const path of [data, code, wasm]) rmSync(path);
