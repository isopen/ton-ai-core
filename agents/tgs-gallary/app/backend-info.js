
const NAMES = ['tgs', 'tgs-c', 'tgs-ts', 'tgs-ts-gl', 'tlottie'];
let info = { tgs: null, 'tgs-c': null, 'tgs-ts': null, 'tgs-ts-gl': null, tlottie: null };

function copy(value) {
    return value && typeof value === 'object' ? { ...value } : null;
}

function snapshot(source) {
    const out = {};
    for (const name of NAMES) out[name] = copy(source[name]);
    return out;
}

export function setBackendInfo(name, value) {
    if (!NAMES.includes(name)) return;
    info = { ...info, [name]: copy(value) };
}

export function getBackendInfo() {
    return snapshot(info);
}

export function resetBackendInfo() {
    info = { tgs: null, 'tgs-c': null, 'tgs-ts': null, 'tgs-ts-gl': null, tlottie: null };
}
