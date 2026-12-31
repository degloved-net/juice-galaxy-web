import {createHash} from 'node:crypto';
import {cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {basename, dirname, extname, join, relative} from 'node:path';
import {fixShader} from './fix-shaders.mjs';
import {md4} from './md4.mjs';

const [ripped, shaders, textures, packages, overlay, project] = process.argv.slice(2);

const LIBRARIES = {
    'UnityEngine.UI': 'com.unity.ugui',
    'Unity.TextMeshPro': 'com.unity.textmeshpro',
    'Unity.InputSystem': 'com.unity.inputsystem',
    'Unity.InputSystem.ForUI': 'com.unity.inputsystem',
};
const UNUSED = [
    'Unity.Mathematics', 'Unity.Burst', 'Unity.Burst.Unsafe', 'glTFast', 'glTFast.dots', 'glTFast.Export', 'Unity.Timeline',
    'Unity.Postprocessing.Runtime', 'System.Runtime.CompilerServices.Unsafe', 'com.rlabrecque.steamworks.net',
];
const DEPENDENCIES = JSON.parse(readFileSync(new URL('packages.json', import.meta.url)));
const RULES = [
    [/\bApplication\.dataPath\b/g, 'WebApp.dataPath'],
    [/(\w+)\.Load\(uri, importSettings\)/g, '$1.LoadGltfBinary(System.IO.File.ReadAllBytes(uri.LocalPath), uri, importSettings)'],
    [/(UnityWebRequest(?:Multimedia\.GetAudioClip|Texture\.GetTexture)\()(text|MediaUrl)\b/g, '$1WebApp.FileUrl($2)'],
    [/(\bstreamWriter\w*\.Close\(\);)/g, '$1 WebApp.SyncFiles();'],
    [/(\bFile\.Delete\(.*\);)/g, '$1 WebApp.SyncFiles();'],
    [/while \(!(\w*[hH]andle)\.IsCompleted(?: && [^\n]*)?\)(?=\r?\n)/g,
        'for (bool finished = false; !finished; finished = true, $1.Complete())'],
    [/(void LogMethodCall\([^)]*\)\s*\{)/g, '$1 return;'],
    [/\/ \(float\)Display\.main\.systemWidth \* 1420f/g, '* WebApp.MouseScale * 1420f'],
    [/\bInput\.mouseScrollDelta\b/g, 'WebApp.MouseScroll'],
    [/\bScreen\.resolutions\b/g, 'WebApp.Resolutions'],
    [/\bScreen\.SetResolution\([^;]*;/g, '{ }'],
    [/"Full Screen" => "1"/g, '"Full Screen" => "0"'],
    [/\.GetSpectrumData\(/g, '.WebSpectrum('],
    [/(temporary[23] = RenderTexture\.GetTemporary\()source\.width, source\.height, 0\)/g,
        '$1source.width / WebApp.BlurScale, source.height / WebApp.BlurScale, 0)'],
    [/\b(_?(?:prompt|juice)Text)\.SetText\(text\);/g, '$1.text = text;'],
    [/(Cursor\.lockState = \(val [^;]*;)/g, '$1 WebApp.CursorLockChanged();'],
    [/(tree == null && )(MyInput\.GetButtonDown_Raw\("Cancel"\))( && \(!MyInput)/g, '$1($2 || WebApp.CursorLockLost())$3'],
    [/^(\s*(?!songSinger\b)[\w.\[\]]*\w)\.pitch = ([^;]+);/gm, '$1.SetPitch($2);'],
    [/\b((?:\w+\.)*asrc\w*)\.pitch\b(?! *[-+*/]?=(?!=))/g, '$1.GetPitch()'],
    [/^(\s*(?:\w+\.)*asrc\w*)\.time = ([^;]+);/gm, '$1.SetTime($2);'],
    [/\basrc\.time <= 0f/g, 'asrc.AtStart()'],
    [/(element\.args = new string\[2\] \{ "<b>LOAD GAME<\/b>"[\s\S]*?)dG_Data\.rows\[1\]\.InitCells\(3\);/g,
        '$1dG_Data.rows[1].InitCells(5); WebSaves.ExportButton(dG_Data.GetElement(1, 3)); '
        + 'WebSaves.ImportButton(dG_Data.GetElement(1, 4), titleMenu);'],
    [/(if \(saves\.Count > 0\)\s*\{\s*element = dG_Data\.GetElement\(1, 0\);\s*row = 0;)/g,
        'if (saves.Count == 0) { WebSaves.BigImportButton(dG_Data.GetElement(0, 0), text, this); } $1'],
    [/(private void ClosePanels\(\))/g, 'public void ShowLoadGame() { ClosePanels(); Hide(); loadGamePanel.Show(); } $1'],
    [/element\.type = "bigbutton";\s*element\.args = new string\[2\] \{ "Exit", text \};[\s\S]*?\n\t\t\}\);/g,
        'element.type = "rect"; element.postGen.Add(WebApp.PortCredit);'],
    [new RegExp(String.raw`dG_Data\.InitGrid\(1, 3\);(?<a>\s*element = dG_Data\.GetElement\()0(?<b>, 0\);[^{]*\{ "About"[\s\S]*?GetElement\()1`
        + String.raw`(?<c>, 0\);[^{]*\{ "Music"[\s\S]*?GetElement\()2(?<d>, 0\);[^{]*\{ "Settings"[\s\S]*?buttonSize\.y \* )3f`, 'g'),
    'dG_Data.InitGrid(1, 4); WebApp.GitHubButton(dG_Data.GetElement(0, 0), text);$<a>1$<b>2$<c>3$<d>4f'],
    [/\bApplication\.Quit\(\)/g, 'Debug.Log("Quit is not available on the web")'],
];
const YAML = ['.unity', '.prefab', '.asset', '.mat', '.controller', '.anim', '.playable'];

const read = path => readFileSync(path, 'utf8');
const stem = path => basename(path, extname(path));
const guid = meta => read(meta).match(/^guid: (\w+)/m)[1];
const byText = (a, b) => a < b ? -1 : a > b ? 1 : 0;

function walk(folder, ...endings) {
    const found = readdirSync(folder, {recursive: true}).filter(file => !endings.length || endings.includes(extname(file)));
    return found.sort((a, b) => byText(a.replaceAll('/', '\0'), b.replaceAll('/', '\0'))).map(file => join(folder, file));
}

const files = (folder, ...endings) => walk(folder, ...endings).filter(path => statSync(path).isFile());

function rewriteYaml(assets, rewrite, ...others) {
    for (const path of files(assets, ...YAML, ...others)) {
        const text = readFileSync(path, 'latin1'), changed = text.startsWith('%YAML') ? rewrite(text) : text;
        if (changed !== text) writeFileSync(path, changed, 'latin1');
    }
}

function nameGuidsAfterPaths(assets) {
    const renamed = {};
    for (const meta of files(assets, '.meta')) renamed[guid(meta)] = createHash('md5').update(relative(assets, meta)).digest('hex');
    const rename = text => text.replace(/\bguid: (\w{32})\b/g, (all, id) => `guid: ${renamed[id] ?? id}`);
    for (const meta of files(assets, '.meta')) writeFileSync(meta, rename(readFileSync(meta, 'latin1')).replace(/^timeCreated: .*\n/m, ''), 'latin1');
    rewriteYaml(assets, rename, '.flare', '.shadervariants');
    rewriteYaml(join(project, 'ProjectSettings'), rename);
}

const dllFileId = (namespace, name) => md4(`s\0\0\0${namespace}${name}`).readInt32LE(0);

function replaceLibraries(assets) {
    const scripts = {}, replaced = new Set(), missing = new Set();
    for (const library of [...Object.keys(LIBRARIES), ...UNUSED]) {
        const dll = join(assets, 'Plugins', `${library}.dll`);
        if (!existsSync(dll)) {
            console.log(`note: this version does not ship ${library}.dll`);
            continue;
        }
        const id = guid(`${dll}.meta`);
        for (const source of library in LIBRARIES ? files(join(packages, LIBRARIES[library]), '.cs') : []) {
            if (!existsSync(`${source}.meta`)) continue;
            const namespaces = [...read(source).matchAll(/^\s*namespace\s+([\w.]+)/gm)].map(m => m[1]);
            for (const namespace of ['', ...namespaces]) scripts[`${id} ${dllFileId(namespace, stem(source))}`] = guid(`${source}.meta`);
            replaced.add(id);
        }
        rmSync(dll);
        rmSync(`${dll}.meta`);
    }
    let count = 0;
    rewriteYaml(assets, text => text.replace(/\{fileID: (-?\d+), guid: (\w{32}), type: 3\}/g, (all, file, library) => {
        if (!replaced.has(library)) return all;
        const script = scripts[`${library} ${file}`];
        if (!script) missing.add(`${library} ${file}`);
        count++;
        return `{fileID: 11500000, guid: ${script}, type: 3}`;
    }));
    if (missing.size) throw Error(`no package script found for ${[...missing].join(', ')}`);
    console.log(`pointed ${count} references at official packages`);
}

function replaceShaders(assets) {
    const keep = {}, placeholders = files(assets, '.shader');
    for (const placeholder of placeholders) {
        const real = join(shaders, 'Assets', relative(assets, placeholder));
        if (!existsSync(real)) throw Error(`shader was not recovered: ${basename(placeholder)}`);
        const [name, text, variants] = fixShader(read(real));
        writeFileSync(placeholder, text);
        if (Object.keys(variants).length) keep[name] = variants;
    }
    const lines = Object.entries(keep).sort(([a], [b]) => byText(a, b)).flatMap(([name, passes]) =>
        Object.entries(passes).map(([where, {keywords, sets}]) => [name, where, keywords.join(' '), sets.join('|')].join('\t') + '\n'));
    writeFileSync(join(project, 'shipped-variants.txt'), lines.join(''));
    console.log(`restored ${placeholders.length} shaders`);
}

function textureAsset(name, kind, texture, pixels) {
    const classId = kind === 'Cubemap' ? 89 : 28, settings = texture.m_TextureSettings;
    const quoted = JSON.stringify(name).replace(/[^\0-\x7f]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
    const fields = ['m_MipsStripped', 'm_TextureFormat', 'm_MipCount', 'm_IsReadable', 'm_IsPreProcessed', 'm_StreamingMipmaps',
        'm_StreamingMipmapsPriority', 'm_VTOnly', 'm_AlphaIsTransparency', 'm_ImageCount', 'm_TextureDimension'];
    return `%YAML 1.1
%TAG !u! tag:unity3d.com,2011:
--- !u!${classId} &${classId}00000
${kind}:
  m_ObjectHideFlags: 0
  m_CorrespondingSourceObject: {fileID: 0}
  m_PrefabInstance: {fileID: 0}
  m_PrefabAsset: {fileID: 0}
  m_Name: ${quoted}
  m_ImageContentsHash:
    serializedVersion: 2
    Hash: 00000000000000000000000000000000
  m_ForcedFallbackFormat: 4
  m_DownscaleFallback: 0
  m_IsAlphaChannelOptional: 0
  serializedVersion: 2
  m_Width: ${texture.m_Width}
  m_Height: ${texture.m_Height}
  m_CompleteImageSize: ${texture.m_CompleteImageSize}
${fields.map(key => `  ${key}: ${texture[key] ?? 0}`).join('\n')}
  m_TextureSettings:
    serializedVersion: 2
${Object.entries(settings).map(([key, value]) => `    ${key}: ${value}`).join('\n')}
  m_LightmapFormat: ${texture.m_LightmapFormat}
  m_ColorSpace: ${texture.m_ColorSpace}
  m_PlatformBlob: 
  image data: ${pixels.length}
  _typelessdata: ${pixels.toString('hex')}
  m_StreamData:
    serializedVersion: 2
    offset: 0
    size: 0
    path: 
${kind === 'Cubemap' ? '  m_SourceTextures: []\n' : ''}`;
}

function restoreTextures(assets) {
    const shipped = {}, restored = new Set();
    for (const texture of JSON.parse(read(join(textures, 'index.json')))) (shipped[`${texture.type} ${texture.m_Name}`] ??= []).push(texture);
    for (const image of files(assets, '.png', '.exr')) {
        const meta = read(`${image}.meta`), kind = meta.includes('textureShape: 2') ? 'Cubemap' : 'Texture2D';
        const found = shipped[`${kind} ${stem(image)}`] ?? [], asset = image.slice(0, -4) + '.asset', id = guid(`${image}.meta`);
        if (found.length !== 1) {
            console.log(`kept as an image: ${relative(assets, image)}`);
            continue;
        }
        writeFileSync(asset, textureAsset(stem(image), kind, found[0], readFileSync(join(textures, found[0].pixels))));
        writeFileSync(`${asset}.meta`, `fileFormatVersion: 2
guid: ${id}
NativeFormatImporter:
  externalObjects: {}
  mainObjectFileID: ${kind === 'Cubemap' ? 89 : 28}00000
  userData: 
  assetBundleName: 
  assetBundleVariant: 
`);
        restored.add(id);
        rmSync(image);
        rmSync(`${image}.meta`);
    }
    for (const path of files(assets, '.asset', '.mat', '.prefab', '.unity', '.flare')) {
        const text = readFileSync(path, 'latin1');
        const fixed = text.replace(/(guid: (\w{32}),\s+type: )3/g, (all, start, id) => start + (restored.has(id) ? 2 : 3));
        if (fixed !== text) writeFileSync(path, fixed, 'latin1');
    }
    console.log(`${restored.size} textures restored`);
}

function rewriteCode(folder) {
    const used = RULES.map(() => 0);
    for (const path of files(folder, '.cs')) {
        const text = read(path).replace(/^﻿/, '');
        const changed = RULES.reduce((code, [pattern, replacement], i) => {
            used[i] += code.match(pattern)?.length ?? 0;
            return code.replace(pattern, replacement);
        }, text);
        if (changed !== text) writeFileSync(path, changed);
    }
    RULES.forEach(([pattern], i) => {
        console.log(`${String(used[i]).padStart(4)} x ${pattern.source}`);
        if (!used[i]) throw Error('that rewrite no longer matches the game code');
    });
}

function repairMusicPanel(path) {
    let text = read(path);
    const broken = text.match(/\t*_003C_003Ec__DisplayClass\w+ (\w+);\r?\n/);
    if (!broken) return;
    const [line, name] = broken;
    text = text.replaceAll(line, '');
    for (const url of ['ai.urlYoutube', 'ai.urlBandcamp']) {
        text = text.replace(`${name} == null`, `${url} == null`).replace(`(string)(object)${name}`, url);
    }
    if (text.includes(name)) throw Error('could not repair DynaMusicPanel.cs');
    writeFileSync(path, text);
}

function convertAudio(assets) {
    for (const meta of files(join(assets, 'AudioClip'), '.meta')) {
        const clip = meta.slice(0, -5);
        if (extname(clip) === '.wav') {
            const data = readFileSync(clip);
            if (!data.readUInt32LE(40)) {
                data.writeUInt32LE(data.length - 8, 4);
                data.writeUInt32LE(data.length - 44, 40);
                writeFileSync(clip, data);
            }
        }
        const streamed = Number(statSync(clip).size > 150_000);
        writeFileSync(meta, read(meta).replace('    loadType: 0', `    loadType: ${streamed}`).replace('    quality: 0', '    quality: 0.25'));
    }
}

function separateCaseTwins(assets) {
    const seen = new Set();
    for (const path of files(assets).filter(path => extname(path) !== '.meta')) {
        const lower = path.toLowerCase();
        if (seen.has(lower)) {
            if (path.includes('/Resources/')) throw Error(`${path} differs from another resource only by case`);
            const folder = join(dirname(path), 'CaseTwins');
            mkdirSync(folder, {recursive: true});
            renameSync(path, join(folder, basename(path)));
            renameSync(`${path}.meta`, join(folder, `${basename(path)}.meta`));
        }
        seen.add(lower);
    }
}

function restorePrefabNames(assets) {
    for (const path of files(assets, '.prefab')) {
        const objects = read(path).split(/^--- /m), root = objects.find(o => /^!u!(4|224) /.test(o) && o.includes('m_Father: {fileID: 0}'));
        const owner = root.match(/m_GameObject: \{fileID: (-?\d+)\}/)[1];
        const name = objects.find(o => o.startsWith(`!u!1 &${owner}\n`)).match(/^  m_Name: ?(.*)$/m)[1], file = stem(path);
        if (!file.startsWith(`${name}_`) || !/^\d+$/.test(file.slice(name.length + 1))) continue;
        const folder = join(dirname(path), file);
        mkdirSync(folder);
        renameSync(path, join(folder, `${name}.prefab`));
        renameSync(`${path}.meta`, join(folder, `${name}.prefab.meta`));
        console.log(`renamed ${file} back to ${name}`);
    }
}

function showHiddenFiles(assets) {
    for (const path of walk(assets).reverse().filter(path => basename(path).startsWith('.'))) {
        renameSync(path, join(dirname(path), `_${basename(path)}`));
    }
}

function changeSetting(file, pattern, replacement) {
    const path = join(project, 'ProjectSettings', file), text = read(path);
    if (text.match(pattern)?.length !== 1) throw Error(`${file} has changed`);
    writeFileSync(path, text.replace(pattern, replacement(text)));
}

const copy = (from, to) => cpSync(from, to, {recursive: true, preserveTimestamps: true});

mkdirSync(project, {recursive: true});
for (const old of readdirSync(project).filter(name => name !== 'Library')) rmSync(join(project, old), {recursive: true});
copy(ripped, project);
const assets = join(project, 'Assets'), code = join(assets, 'Scripts', 'Assembly-CSharp');
showHiddenFiles(assets);
separateCaseTwins(assets);
restorePrefabNames(assets);
nameGuidsAfterPaths(assets);
replaceLibraries(assets);
replaceShaders(assets);
restoreTextures(assets);
rmSync(join(assets, 'ComputeShader'), {recursive: true, force: true});
rewriteCode(code);
repairMusicPanel(join(code, 'DynaMusicPanel.cs'));
convertAudio(assets);
changeSetting('TimeManager.asset', /Maximum Allowed Timestep: .*/g, () => 'Maximum Allowed Timestep: 0.064');
changeSetting('QualitySettings.asset', /^    WebGL: \d+$/gm, text => `    WebGL: ${text.match(/^    Standalone: (\d+)$/m)[1]}`);
copy(overlay, project);
const manifest = join(project, 'Packages', 'manifest.json'), data = JSON.parse(read(manifest));
Object.assign(data.dependencies, DEPENDENCIES);
writeFileSync(manifest, JSON.stringify(data, null, 2) + '\n');
