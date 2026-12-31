const PROBE_VOLUME = new RegExp('^([ \\t]*(?:Texture3D unity_ProbeVolumeSH|SamplerState sampler_?unity_ProbeVolumeSH|float4 unity_ProbeVolumeParams|'
    + 'float4x4 unity_ProbeVolumeWorldToObject|float3 unity_ProbeVolumeSizeInv|float3 unity_ProbeVolumeMin);)[ \\t]*$', 'gm');

function fixProgram(code) {
    for (const [, line] of [...code.matchAll(/line\(s\) never switched off: (.*?) \(no variant/g)]) {
        for (const keyword of line.match(/\b[A-Z_]{3,}\b/g) ?? []) {
            code = code.replace(new RegExp(`(#pragma multi_compile\\w*) __ (?=${keyword}\\b)`, 'g'), '$1 ');
        }
    }
    code = code.replace(/^[ \t]*float4 (?:_LightShadowData|_LightPositionRange|_LightProjectionParams);[ \t]*\n/gm, '');
    code = code.replace(PROBE_VOLUME, '#if !UNITY_LIGHT_PROBE_PROXY_VOLUME\n$1\n#endif');
    if (code.includes('unity_WorldToLight') && !code.includes('float4x4 unity_WorldToLight;')) {
        code = code.replace(/^([ \t]*)#include "UnityCG\.cginc"[ \t]*$/gm, '$1#include "UnityCG.cginc"\n$1float4x4 unity_WorldToLight;');
    }
    code = fixShadowMaps(code.replaceAll('mul(unity_WorldToShadow,', 'mul(unity_WorldToShadow[0],'));
    for (const [, name] of [...code.matchAll(/\bTexture(?:2D|3D|Cube)\w* (\w+);/g)]) {
        code = code.replace(new RegExp(`\\bsampler_${name}\\b`, 'g'), `sampler${name}`);
    }
    code = code.replace(/^[ \t]*gl_PointSize = 1\.0;[ \t]*\n/gm, '');
    if (code.includes('gl_FrontFacing')) {
        const [head, ...parts] = code.split(/(?=^[ \t]*\w+ frag\()/m);
        code = head + parts.map(part => part.includes('gl_FrontFacing')
            ? part.replace(' frag(vs_in stage_in)', ' frag(vs_in stage_in, bool gl_FrontFacing : SV_IsFrontFace)') : part).join('');
    }
    return keepObjectPosition(matchInterpolators(code)).replace(/(\w+) = (?:(\w+\.x)xxx|\(float4\)\((\w+)\)) \* \1\.xyzz;/g,
        (all, vector, swizzled, plain) => `${vector}.xyz = ${swizzled ?? plain} * ${vector}.xyz; ${vector}.w = ${vector}.z;`);
}

function fixShadowMaps(code) {
    code = code.replace(new RegExp('^[ \\t]*(Texture2D|TextureCube) _ShadowMapTexture;\\s*\\n[ \\t]*SamplerState sampler__ShadowMapTexture;\\s*\\n'
        + '([ \\t]*)Texture2D hlslcc_zcmp_ShadowMapTexture;\\s*\\n[ \\t]*SamplerState sampler_hlslcc_zcmp_ShadowMapTexture;', 'gm'),
    '$2$1 _ShadowMapTexture;\n$2SamplerComparisonState sampler_ShadowMapTexture;');
    const size = {};
    return code.split('\n').map(line => {
        const declared = line.match(/float([34]) (txVec\d+) = /);
        if (declared) size[declared[2]] = declared[1];
        return line.replace(/hlslcc_zcmp_ShadowMapTexture\.Sample(?:Level)?\(sampler_hlslcc_zcmp_ShadowMapTexture, (txVec\d+)(?:, 0\.0)?\)/g,
            (all, at) => size[at] === '3' ? `_ShadowMapTexture.SampleCmpLevelZero(sampler_ShadowMapTexture, ${at}.xy, ${at}.z)`
                : `_ShadowMapTexture.SampleCmp(sampler_ShadowMapTexture, ${at}.xyz, ${at}.w)`);
    }).join('\n');
}

function matchInterpolators(code) {
    let slots = {};
    return code.replace(/struct (vs_out|vs_in)\b(.*?\};)/gs, (all, struct, body) => {
        if (struct === 'vs_out') {
            slots = Object.fromEntries([...body.matchAll(/(\w+)\s*:\s*(\w+)\s*;/g)].map(m => [m[1], m[2]]));
            return all;
        }
        return `struct ${struct}${body.replace(/(\w+)(\s*:\s*)(\w+)(\s*;)/g, (field, name, colon, slot, end) => name + colon + (slots[name] ?? slot) + end)}`;
    });
}

function keepObjectPosition(code) {
    const lines = [];
    let register = null, saved = null, count = 0;
    for (const line of code.split('\n')) {
        const start = line.match(/^([ \t]*)(u_xlat\d+) = mul\(unity_ObjectToWorld, float4\(\2\.x, \2\.y, \2\.z, 0\.0\)\);[ \t]*$/);
        if (start) {
            register = start[2];
            saved = `object_position${++count}`;
            lines.push(`${start[1]}float3 ${saved} = ${register}.xyz;`, line);
            continue;
        }
        if (!register) {
            lines.push(line);
            continue;
        }
        let fixed = line.replaceAll(`UnityObjectToClipPos(${register}.xyz)`, `UnityObjectToClipPos(${saved})`);
        for (const form of [`${register}.x, ${register}.y, ${register}.z, `, `${register}.xyz, `]) {
            fixed = fixed.replaceAll(`mul(unity_ObjectToWorld, float4(${form}`, `mul(unity_ObjectToWorld, float4(${saved}, `);
        }
        if (new RegExp(`^\\s*${register}(\\.\\w+)? = `).test(line) || line.startsWith('            }')) register = null;
        lines.push(fixed);
    }
    return lines.join('\n');
}

function variants(code) {
    const named = [...code.matchAll(/#pragma multi_compile\w* ([^\n]*)/g)].flatMap(m => m[1].split(/\s+/)).filter(k => k && k !== '__');
    if (!named.length) return null;
    const keywords = [...new Set(named)].filter(k => code.includes(`defined(${k})`)).sort();
    const guards = [...code.matchAll(/^\s*#(?:el)?if (.*defined\(.*)$/gm)].map(m => m[1])
        .filter(guard => [...guard.matchAll(/defined\((\w+)\)/g)].every(m => keywords.includes(m[1])));
    const sets = guards.map(guard => [...guard.matchAll(/(?<!!)defined\((\w+)\)/g)].map(m => m[1]).sort().join(' '));
    return {keywords, sets: [...new Set(sets)].sort()};
}

function speedUpSsao(text) {
    const swap = (old, changed, count = 1) => {
        if (text.split(old).length !== count + 1) throw Error(`MySSAO has changed: ${old}`);
        text = text.replaceAll(old, changed);
    };
    const depth = 'u_xlat18 = dot(u_xlat1.zw, float2(1.0, 0.00392156886));\n';
    swap(depth, `${depth}if (u_xlat18 >= 0.5) return 1.0;\n`);
    swap('u_xlat3 = _CameraDepthNormalsTexture.Sample(sampler_CameraDepthNormalsTexture, (u_xlat11).xy);\n',
        'float4 both = _AOTex.SampleLevel(sampler_AOTex, u_xlat11.xy, 0.0);\n'
        + '[branch] if (second) u_xlat3.xy = both.yz;\n'
        + 'else u_xlat3 = _CameraDepthNormalsTexture.SampleLevel(sampler_CameraDepthNormalsTexture, u_xlat11.xy, 0.0);\n', 2);
    text = text.replace(/(u_xlat[34]) = _AOTex\.Sample\(sampler_AOTex, \(u_xlat11\)\.xy\);/g, '$1 = both;');
    swap('u_xlat0.x = u_xlat0.x * 9.0;\n', 'bool second = _TexelOffsetScale.x == 0.0;\nu_xlat0.x = u_xlat0.x * 9.0;\n');
    swap('o0 = u_xlat0.xxxx / u_xlat0.yyyy;\n', 'o0 = float4(u_xlat0.x / u_xlat0.y, u_xlat1.xy, 1.0);\n');
    return text;
}

export function fixShader(text) {
    const name = text.match(/^Shader "([^"]+)"/m)[1], keep = {};
    let subshader = -1, pass = -1;
    text = text.split(/(HLSLPROGRAM.*?ENDHLSL)/s).map(piece => {
        if (!piece.startsWith('HLSLPROGRAM')) {
            for (const [, token] of piece.matchAll(/^\s*(SubShader|Pass|UsePass "[^"]*"|GrabPass)\s*(?:\{.*)?$/gm)) {
                if (token === 'SubShader') [subshader, pass] = [subshader + 1, -1];
                else pass++;
            }
            return piece;
        }
        const found = variants(piece);
        if (found) keep[`${subshader}/${pass}`] = found;
        const fixed = fixProgram(piece.replaceAll('#pragma target 5.0', '#pragma target 3.5'))
            .replace(/\basfloat\((asint\(u_xlat\d+\.\w\) \+ 1)\)/g, '(float)($1)');
        if (!fixed.includes('(float)(asint(') || fixed.includes('asfloat(')) return fixed;
        return fixed.replace(/\basint\((u_xlat\d+\.\w)\)/g, '(int)($1)');
    }).join('');
    return [name, name === 'Hidden/MySSAO' ? speedUpSsao(text) : text, keep];
}
