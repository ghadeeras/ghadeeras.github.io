import * as gpu from "lumen";
import { NormalsFilter } from "./filter.gpu.js";
import { NormalsRenderer } from "./normals.gpu.js";
import { View, ViewFactory } from "./view.js";
import { gltf } from "../djee/index.js"

export class GPUView implements View {

    constructor(
        private normalsRenderer: NormalsRenderer,
        private normalsFilter: NormalsFilter,
        private gpuCanvas: gpu.Canvas,
    ) {}
    
    get gltfCompiler() {
        return this.normalsRenderer.gltfCompiler
    }

    get canvas() {
        return this.gpuCanvas.element
    }

    get device() {
        return this.gpuCanvas.device
    }

    set modelColor(color: [number, number, number, number]) {
    }

    set lightRadius(r: number) {
    }

    set roughnessFactor(r: number) {
    }

    set metallicFactor(m: number) {
    }

    set fogginess(f: number) {
    }

    get camera() {
        return this.normalsRenderer.camera
    }

    get modelPose() {
        return this.normalsRenderer.modelPose
    }

    get lightPose() {
        return this.normalsRenderer.lightPose
    }

    resize(): void {
        const width = this.gpuCanvas.element.width
        const height = this.gpuCanvas.element.height
        this.gpuCanvas.resize()
        this.normalsRenderer.resize(width, height)
        this.normalsFilter.resize(width, height)
    }

    draw(model: gltf.compiler.CompiledModel) {
        this.gpuCanvas.device.enqueueCommands("Draw", encoder => {
            this.normalsRenderer.render(model, encoder, this.normalsFilter.attachment())
            this.normalsFilter.render(encoder, this.gpuCanvas.attachment({r: 0, g: 0, b: 0, a: 0}))    
        })
    }

}

export async function newViewFactory(canvasId: string): Promise<ViewFactory> {
    const device = await gpu.Device.instance()
    const canvas = device.canvas(canvasId, 1)
    const modules = await device.shaderModules({
        normalsShaderModule: { path: "shaders/gltf-wires-normals.wgsl" },
        filterShaderModule: { path: "shaders/gltf-wires-filter.wgsl" }
    })
    return () => {
        const normalsRenderer = new NormalsRenderer(modules.normalsShaderModule, canvas.depthTexture())
        const normalsFilter = new NormalsFilter(modules.filterShaderModule, canvas.size, canvas.format, normalsRenderer.uniformsBuffer.gpuBuffer)
        return new GPUView(normalsRenderer, normalsFilter, canvas)
    }
}