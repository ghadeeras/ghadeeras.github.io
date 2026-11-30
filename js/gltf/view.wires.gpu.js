import * as gpu from "lumen";
import { NormalsFilter } from "./filter.gpu.js";
import { NormalsRenderer } from "./normals.gpu.js";
export class GPUView {
    constructor(normalsRenderer, normalsFilter, gpuCanvas) {
        this.normalsRenderer = normalsRenderer;
        this.normalsFilter = normalsFilter;
        this.gpuCanvas = gpuCanvas;
    }
    async loadModel(modelUri) {
        return this.normalsRenderer.loadModel(modelUri);
    }
    get canvas() {
        return this.gpuCanvas.element;
    }
    get device() {
        return this.gpuCanvas.device;
    }
    set modelColor(color) {
    }
    set lightRadius(r) {
    }
    set roughnessFactor(r) {
    }
    set metallicFactor(m) {
    }
    set fogginess(f) {
    }
    get camera() {
        return this.normalsRenderer.camera;
    }
    get modelPose() {
        return this.normalsRenderer.modelPose;
    }
    get lightPose() {
        return this.normalsRenderer.lightPose;
    }
    resize() {
        const width = this.gpuCanvas.element.width;
        const height = this.gpuCanvas.element.height;
        this.gpuCanvas.resize();
        this.normalsRenderer.resize(width, height);
        this.normalsFilter.resize(width, height);
    }
    draw() {
        this.gpuCanvas.device.enqueueCommands("Draw", encoder => {
            this.normalsRenderer.render(encoder, this.normalsFilter.attachment());
            this.normalsFilter.render(encoder, this.gpuCanvas.attachment({ r: 0, g: 0, b: 0, a: 0 }));
        });
    }
}
export async function newViewFactory(canvasId) {
    const device = await gpu.Device.instance();
    const canvas = device.canvas(canvasId, 1);
    const modules = await device.shaderModules({
        normalsShaderModule: { path: "shaders/gltf-wires-normals.wgsl" },
        filterShaderModule: { path: "shaders/gltf-wires-filter.wgsl" }
    });
    return () => {
        const normalsRenderer = new NormalsRenderer(modules.normalsShaderModule, canvas.depthTexture());
        const normalsFilter = new NormalsFilter(modules.filterShaderModule, canvas.size, canvas.format, normalsRenderer.uniformsBuffer.gpuBuffer);
        return new GPUView(normalsRenderer, normalsFilter, canvas);
    };
}
//# sourceMappingURL=view.wires.gpu.js.map