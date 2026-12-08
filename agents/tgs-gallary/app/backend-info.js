
let info = { tgs: null, tlottie: null };

function copy(value) {
    return value && typeof value === 'object' ? { ...value } : null;
}

function snapshot(source) {
    return { tgs: copy(source.tgs), tlottie: copy(source.tlottie) };
}

export function setBackendInfo(name, value) {
    if (name !== 'tgs' && name !== 'tlottie') return;
    info = { ...info, [name]: copy(value) };
}

export function getBackendInfo() {
    return snapshot(info);
}

export function resetBackendInfo() {
    info = { tgs: null, tlottie: null };
}
