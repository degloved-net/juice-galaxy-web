import {closeSync, openSync, readFileSync, readSync, readdirSync} from 'node:fs';
import {basename, join} from 'node:path';

const LAYOUTS = {
    Texture2D: 'string m_Name, int m_ForcedFallbackFormat, bool m_DownscaleFallback, bool! m_IsAlphaChannelOptional, int m_Width, '
        + 'int m_Height, uint m_CompleteImageSize, int m_MipsStripped, int m_TextureFormat, int m_MipCount, bool m_IsReadable, '
        + 'bool m_IsPreProcessed, bool m_IgnoreMasterTextureLimit, bool! m_StreamingMipmaps, int m_StreamingMipmapsPriority, '
        + 'int m_ImageCount, int m_TextureDimension, GLTextureSettings m_TextureSettings, int m_LightmapFormat, int m_ColorSpace, '
        + 'byte[] m_PlatformBlob, byte[] image data, StreamingInfo m_StreamData',
    GLTextureSettings: 'int m_FilterMode, int m_Aniso, float m_MipBias, int m_WrapU, int m_WrapV, int m_WrapW',
    StreamingInfo: 'ulong offset, uint size, string path',
};
LAYOUTS.Cubemap = LAYOUTS.Texture2D;
const CLASSES = {28: 'Texture2D', 89: 'Cubemap'};
const PRIMITIVES = {
    int: ['readInt32LE', 4], uint: ['readUInt32LE', 4], ushort: ['readUInt16LE', 2], float: ['readFloatLE', 4],
    sbyte: ['readInt8', 1], byte: ['readUInt8', 1], long: ['readBigInt64LE', 8], ulong: ['readBigUInt64LE', 8],
};

export class Reader {
    constructor(data, at) {
        Object.assign(this, {data, at, start: at});
    }

    align() {
        this.at += -(this.at - this.start) & 3;
    }

    bytes() {
        const size = this.read('int'), found = this.data.subarray(this.at, this.at + size);
        this.at += size;
        this.align();
        return found;
    }

    read(type) {
        if (type.endsWith('!')) {
            const value = this.read(type.slice(0, -1));
            this.align();
            return value;
        }
        if (type === 'byte[]') return this.bytes();
        if (type === 'string') return this.bytes().toString();
        if (type === 'bool') return !!this.read('byte');
        if (type.endsWith('[]')) {
            const found = [];
            for (let left = this.read('int'); left > 0; left--) found.push(this.read(type.slice(0, -2)));
            this.align();
            return found;
        }
        if (type in PRIMITIVES) {
            const [method, size] = PRIMITIVES[type], value = this.data[method](this.at);
            this.at += size;
            return value;
        }
        return Object.fromEntries(LAYOUTS[type].split(', ').map(field => {
            const space = field.indexOf(' ');
            return [field.slice(space + 1), this.read(field.slice(0, space))];
        }));
    }
}

export function objects(data, wanted) {
    const version = data.readUInt32BE(8);
    if (version < 22) throw Error(`serialized file version ${version}`);
    const base = Number(data.readBigInt64BE(32)), end = data.indexOf(0, 48);
    const r = new Reader(data, end + 1), types = [], found = [];
    r.start = 0;
    r.read('int');
    if (r.read('bool')) throw Error('type trees');
    for (let left = r.read('int'); left > 0; left--) {
        const type = r.read('int');
        r.at += 3 + (type === 114 ? 32 : 16);
        types.push(CLASSES[type]);
    }
    for (let left = r.read('int'); left > 0; left--) {
        r.align();
        r.read('long');
        const at = base + Number(r.read('long'));
        r.read('uint');
        const type = types[r.read('int')];
        if (wanted.includes(type)) found.push({type, value: new Reader(data, at).read(type)});
    }
    return found;
}

export function* gameObjects(folder, wanted) {
    const names = readdirSync(folder).filter(name => name.endsWith('.assets') || /^level\d+$/.test(name)).sort();
    for (const name of names) yield* objects(readFileSync(join(folder, name)), wanted);
}

export function pixels(folder, texture) {
    const {path, offset, size} = texture.m_StreamData;
    if (!size) return texture['image data'];
    const file = openSync(join(folder, basename(path))), data = Buffer.alloc(size);
    readSync(file, data, 0, size, Number(offset));
    closeSync(file);
    return data;
}
