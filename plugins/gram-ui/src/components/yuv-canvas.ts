export type YuvFrame = {
    width: number;
    height: number;
    yuv: Uint8Array;
    chromaWidth: number;
    chromaHeight: number;
};

const VERTEX = [
    'attribute vec2 a_pos;',
    'varying vec2 v_uv;',
    'void main() {',
    '  v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);',
    '  gl_Position = vec4(a_pos, 0.0, 1.0);',
    '}',
].join('\n');

const FRAGMENT = [
    'precision mediump float;',
    'varying vec2 v_uv;',
    'uniform sampler2D u_y;',
    'uniform sampler2D u_u;',
    'uniform sampler2D u_v;',
    'void main() {',
    '  float y = (texture2D(u_y, v_uv).r - 0.0625) * 1.164;',
    '  float u = texture2D(u_u, v_uv).r - 0.5;',
    '  float v = texture2D(u_v, v_uv).r - 0.5;',
    '  float r = y + 1.793 * v;',
    '  float g = y - 0.213 * u - 0.534 * v;',
    '  float b = y + 2.112 * u;',
    '  gl_FragColor = vec4(r, g, b, 1.0);',
    '}',
].join('\n');

function compile(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        gl.deleteShader(shader);
        return null;
    }
    return shader;
}

type WebGlCanvas = {
    getContext(contextId: 'webgl', options?: WebGLContextAttributes): WebGLRenderingContext | null;
};

export class YuvCanvasRenderer {
    private gl: WebGLRenderingContext;
    private textures: WebGLTexture[];
    private sizes: number[][];
    private disposed = false;

    private constructor(gl: WebGLRenderingContext, textures: WebGLTexture[]) {
        this.gl = gl;
        this.textures = textures;
        this.sizes = [[0, 0], [0, 0], [0, 0]];
    }

    static create(canvas: HTMLCanvasElement | OffscreenCanvas): YuvCanvasRenderer | null {
        let gl: WebGLRenderingContext | null = null;
        try {
            gl = (canvas as unknown as WebGlCanvas).getContext('webgl', { alpha: false, premultipliedAlpha: false, antialias: false });
        } catch {
            gl = null;
        }
        if (!gl) return null;
        const vs = compile(gl, gl.VERTEX_SHADER, VERTEX);
        const fs = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT);
        if (!vs || !fs) return null;
        const program = gl.createProgram();
        if (!program) return null;
        gl.attachShader(program, vs);
        gl.attachShader(program, fs);
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
        gl.useProgram(program);
        const buffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        const pos = gl.getAttribLocation(program, 'a_pos');
        gl.enableVertexAttribArray(pos);
        gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        const textures: WebGLTexture[] = [];
        for (let i = 0; i < 3; i += 1) {
            const texture = gl.createTexture();
            if (!texture) return null;
            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            textures.push(texture);
        }
        const names = ['u_y', 'u_u', 'u_v'];
        for (let i = 0; i < names.length; i += 1) {
            const loc = gl.getUniformLocation(program, names[i]);
            if (loc) gl.uniform1i(loc, i);
        }
        return new YuvCanvasRenderer(gl, textures);
    }

    draw(frame: YuvFrame): void {
        if (this.disposed || !frame.yuv) return;
        const { width, height, chromaWidth, chromaHeight } = frame;
        if (!width || !height || !chromaWidth || !chromaHeight) return;
        const luma = width * height;
        const chroma = chromaWidth * chromaHeight;
        if (frame.yuv.length < luma + chroma * 2) return;
        const gl = this.gl;
        gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
        this.upload(0, frame.yuv.subarray(0, luma), width, height);
        this.upload(1, frame.yuv.subarray(luma, luma + chroma), chromaWidth, chromaHeight);
        this.upload(2, frame.yuv.subarray(luma + chroma, luma + chroma * 2), chromaWidth, chromaHeight);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        for (const texture of this.textures) this.gl.deleteTexture(texture);
    }

    private upload(index: number, data: Uint8Array, width: number, height: number): void {
        const gl = this.gl;
        gl.activeTexture(gl.TEXTURE0 + index);
        gl.bindTexture(gl.TEXTURE_2D, this.textures[index]);
        const size = this.sizes[index];
        if (size[0] !== width || size[1] !== height) {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, width, height, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, data);
            size[0] = width;
            size[1] = height;
        } else {
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.LUMINANCE, gl.UNSIGNED_BYTE, data);
        }
    }
}
