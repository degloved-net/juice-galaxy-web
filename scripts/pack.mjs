import {createHash} from 'node:crypto';
import {cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {availableParallelism} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {brotliCompress, constants} from 'node:zlib';

process.env.UV_THREADPOOL_SIZE = availableParallelism();

const PART = 8 << 20;
const [stuff, web, lite] = process.argv.slice(2), out = join(web, 'game');

function unityFiles(data) {
    const files = [];
    for (let at = 20; at < data.readUInt32LE(16);) {
        const [offset, size, length] = [0, 4, 8].map(field => data.readUInt32LE(at + field));
        files.push([`/${data.toString('utf8', at + 12, at + 12 + length)}`, data.subarray(offset, offset + size)]);
        at += 12 + length;
    }
    return files;
}

function silenceClips(path, data) {
    const quiet = Buffer.from(data);
    for (let at = 0; at + 8 <= data.length;) {
        const size = data.readUInt32BE(at), type = data.toString('latin1', at + 4, at + 8);
        if (size === 0) {
            at++;
        } else {
            if (!['ftyp', 'free', 'mdat', 'moov'].includes(type)) throw Error(`${path}: no sound at ${at}`);
            if (type === 'mdat') quiet.fill(0, at + 8, at + size);
            at += size;
        }
    }
    return quiet;
}

function silenceWav(data) {
    const quiet = Buffer.from(data);
    for (let at = 12; at + 8 <= data.length;) {
        const size = data.readUInt32LE(at + 4);
        if (data.toString('latin1', at, at + 4) === 'data') quiet.fill(0, at + 8, at + 8 + size);
        at += 8 + size + size % 2;
    }
    return quiet;
}

async function pack(data, squeeze, out) {
    const params = {[constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: data.length};
    const name = createHash('sha256').update(data).digest('hex').slice(0, 16), packed = squeeze ? await promisify(brotliCompress)(data, {params}) : data;
    writeFileSync(join(out, name), packed);
    return [name, packed.length, data.length, Number(squeeze)];
}

const build = readdirSync(join(web, 'Build')).map(name => join(web, 'Build', name));
const [data, code, wasm] = ['.data', '.framework.js', '.wasm'].map(ending => build.find(path => path.endsWith(ending)));
const files = unityFiles(readFileSync(data)), codeFile = readFileSync(code), wasmFile = readFileSync(wasm);
for (const name of readdirSync(stuff, {recursive: true}).sort()) {
    if (statSync(join(stuff, name)).isFile()) files.push([`/game/Stuff/${name}`, readFileSync(join(stuff, name))]);
}
for (const path of [data, code, wasm]) rmSync(path);
const isSound = ([path]) => path.endsWith('.resource'), isLoose = ([path]) => path.startsWith('/game/Stuff/Audio/');
const contents = [['code', codeFile], ['wasm', wasmFile], ...files.filter(file => !isSound(file) && !isLoose(file))];
const loose = files.filter(isLoose), sounds = files.filter(isSound), entries = [];
let end = 0;

function group(files) {
    for (const [path, content] of files) {
        entries.push([path, end, content.length]);
        end += content.length;
    }
    return Buffer.concat(files.map(([, content]) => content));
}

const slices = data => Array.from({length: Math.ceil(data.length / PART)}, (_, i) => data.subarray(i * PART, (i + 1) * PART));
const packAll = (data, squeeze, out) => Promise.all(slices(data).map(part => pack(part, squeeze, out)));

function finish(folder, parts, silent) {
    const [code, wasm, ...files] = entries, script = join(folder, 'files.js');
    const manifest = JSON.stringify({silent, parts: parts.flat(), code, wasm, files});
    writeFileSync(script, readFileSync(script, 'utf8').replace('GAME_FILES', () => manifest));
}

mkdirSync(out);
const program = await packAll(group(contents), true, out);
cpSync(web, lite, {recursive: true, filter: path => path !== join(web, 'reverb')});
const looseData = group(loose), soundData = group(sounds);
finish(web, [program, await packAll(looseData, true, out), await packAll(soundData, false, out)], false);
const quietLoose = Buffer.concat(loose.map(([path, data]) => path.endsWith('.wav') ? silenceWav(data) : data));
const quietSounds = Buffer.concat(sounds.map(([path, data]) => silenceClips(path, data)));
finish(lite, [program, await packAll(quietLoose, true, join(lite, 'game')), await packAll(quietSounds, true, join(lite, 'game'))], true);
