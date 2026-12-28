import { mat4, vec3, vec4 } from "aether";
import { error } from "gear";
import * as gpu from "lumen";
import { glWebGPU } from "webgxx";
import { gltfMaterialsStruct } from "../djee/gltf.gpu.js";
import { GLTFRenderer } from "../djee/gltf/gltf.renderer.js";
import { gltf, gltf_gpu, Matrix, MutableCamera, MutablePose } from "../djee/index.js";
import { Effects, time } from "../djee/time.js";
import { Scene, View, ViewFactory } from "./view.js";

export type ModelIndexEntry = {
    name: string,
    screenshot: string,
    variants: {
      glTF: string,
      "glTF-Binary": string,
      "glTF-Draco": string,
      "glTF-Embedded": string
    }
}

type UniformsStruct =  gpu.DataTypeOf<typeof uniformsStruct>
const uniformsStruct = gpu.struct({
    mat: gpu.struct({
        positions: gpu.mat4x4,
        normals: gpu.mat4x4,
    }),
    projectionMat: gpu.mat4x4,
    lightPos: gpu.f32.x4,
    material: gltfMaterialsStruct,
})

type UniformGroupLayout = ReturnType<typeof uniformsGroupLayout>
function uniformsGroupLayout(device: gpu.Device) {
    return device.groupLayout({
        uniforms: gpu.uniform(uniformsStruct).asEntry(0, "VERTEX", "FRAGMENT"),
        clock: gpu.storage("read_write", gpu.u32).asEntry(1, "FRAGMENT"),
    });
}

type SkyPipelineLayout = ReturnType<typeof skyPipelineLayout>
function skyPipelineLayout(device: gpu.Device, layout: UniformGroupLayout) {
    return device.pipelineLayout({
        uniforms: { group: 0, layout: layout }
    }, "sky pipeline layout");
}

export class GPUView implements View {

    private gpuCanvas: gpu.Canvas
    private depthTexture: gpu.Texture

    private uniforms: UniformsStruct

    private uniformsBuffer: gpu.SyncBuffer
    private clock: gpu.DataBuffer
    private uniformsGroupLayout: UniformGroupLayout
    private uniformsGroup: gpu.CompatibleBindGroup<UniformGroupLayout>

    private pipelineLayout: GPUPipelineLayout
    private skyPipelineLayout: SkyPipelineLayout
    private skyPipeline: GPURenderPipeline

    private depthState: GPUDepthStencilState

    private rendererFactory: gltf_gpu.GPURendererFactory
    private renderer: GLTFRenderer<any, any, any, any, any, any, any> | null = null

    private _modelPose = new MutablePose({ modelMatrix: new Matrix(mat4.identity()), targetDistance: 1 })
    private _lightPose = new MutablePose({ modelMatrix: new Matrix(mat4.identity()), targetDistance: 1 })
    private _camera: MutableCamera = gltf.graph.defaultCamera().toMutable()
    private _modelView = time
        .array([this._camera.pose.varMatrix, this.modelPose.varMatrix])
        .derive(([cameraMat, modelMat]) => {
            const m = cameraMat.inverse.mul(modelMat)
            return { positions: m.mat4, normals: m.comatrix.mat4 }
        })
    
    private effects = new Effects()
        .observe(this.modelPose.varMatrix, () => this.uniforms.mat = this._modelView.value)
        .observe(this.camera.pose.varMatrix, () => this.uniforms.mat = this._modelView.value)
        .observe(this.camera.lens.varProjection, () => this.uniforms.projectionMat = this.camera.projection.mat4)
        .observe(this.camera.raster.varSize, () => this.uniforms.projectionMat = this.camera.projection.mat4)
        .observe(time.array([this.lightPose.varMatrix, this.camera.pose.varMatrix]), () => this.uniforms.lightPos = mat4.apply(this.camera.view.mat4, this.lightPose.position.asDirection().length !== 0 
            ? this.lightPose.varMatrix.value.origin 
            : this.lightPose.varMatrix.value.z
        ))

    constructor(
        readonly device: gpu.Device,
        private vertexShader: gpu.ShaderModule,
        private fragmentShader: gpu.ShaderModule,
        private skyVertexShader: gpu.ShaderModule,
        private skyFragmentShader: gpu.ShaderModule,
        canvasId: string,
    ) {
 
        this.gpuCanvas = device.canvas(canvasId, 4)
        this.depthTexture = this.gpuCanvas.depthTexture()

        this.uniformsBuffer = device.syncBuffer({
            label: "uniforms",
            usage: ["UNIFORM"], 
            data: uniformsStruct.view([{
                lightPos: vec4.of(0, 0, 1, 0),
                mat: {
                    positions: mat4.identity(),
                    normals: mat4.identity(),
                },
                projectionMat: mat4.identity(),
                material: {
                    baseColorFactor: vec4.fromScalar(1.0),
                    emissiveFactor: vec3.fromScalar(1.0),
                    metallicFactor: 1.0,
                    roughnessFactor: 1.0,
                    alphaCutoff: 0.0
                }
            }])
        });
        this.uniforms = this.uniformsBuffer.as(uniformsStruct)
        this.clock = device.dataBuffer({ usage: ["STORAGE", "UNIFORM"], data: gpu.u32.view([1]) })
        this.uniformsGroupLayout = uniformsGroupLayout(device)
        this.uniformsGroup = this.uniformsGroupLayout.bindGroup({
            uniforms: this.uniformsBuffer,
            clock: this.clock
        });

        this.rendererFactory = new gltf_gpu.GPURendererFactory(
            this.device,
            1, 
            2,
            { POSITION: 0, NORMAL: 1, TANGENT:2, TEXCOORD_BASE_COLOR: 3, TEXCOORD_METALLIC_ROUGHNESS: 4, TEXCOORD_TEXCOORD_EMISSIVE: 5, TEXCOORD_TEXCOORD_OCCLUSION: 6, TEXCOORD_TEXCOORD_NORMAL: 7 },
            (layouts, primitiveState) => this.primitivePipeline(layouts, primitiveState)
        )

        this.pipelineLayout = this.device.wrapped.createPipelineLayout({
            bindGroupLayouts: [this.uniformsGroupLayout.wrapped, this.rendererFactory.matricesGroupLayout, this.rendererFactory.materialsGroupLayout],
        });

        this.skyPipelineLayout = skyPipelineLayout(device, this.uniformsGroupLayout)
        this.skyPipeline = device.wrapped.createRenderPipeline({
            layout: this.skyPipelineLayout.wrapped,
            vertex: {
                module: this.skyVertexShader.wrapped,
                entryPoint: "v_sky",
            },
            fragment: {
                module: this.skyFragmentShader.wrapped,
                entryPoint: "f_sky",
                targets: [{
                    format: this.gpuCanvas.srgbFormat
                }],
            },
            multisample: {
                count: this.gpuCanvas.sampleCount
            },
        })

        this.depthState = this.depthTexture.depthState({ depthCompare: "greater" })
    }

    get canvas(): HTMLCanvasElement {
        return this.gpuCanvas.element
    }

    set modelColor(color: [number, number, number, number]) {
        this.uniforms.material.baseColorFactor = color
    }

    set roughnessFactor(r: number) {
        this.uniforms.material.roughnessFactor = r
    }

    set metallicFactor(m: number) {
        this.uniforms.material.metallicFactor = m
    }

    get camera(): MutableCamera {
        return this._camera
    }

    get modelPose() {
        return this._modelPose
    }

    get lightPose() {
        return this._lightPose
    }

    async loadModel(modelUri: string): Promise<gltf.graph.Model> {
        const model = await gltf.graph.Model.create(modelUri);
        if (this.renderer !== null) {
            this.renderer.destroy();
            this.renderer = null;
        }
        this.renderer = await this.rendererFactory.newInstance(model);
        this.camera.copyFrom(model.scene.cameras[0])
        this.modelPose.varMatrix.futureValue = new Matrix(mat4.identity())
        this.lightPose.varMatrix.futureValue = model.scene.cameras[0].pose.modelMatrix.withoutTranslation
        return model
    }

    private primitivePipeline(vertexLayouts: GPUVertexBufferLayout[], primitiveState: GPUPrimitiveState): GPURenderPipeline {
        return this.device.wrapped.createRenderPipeline({
            layout: this.pipelineLayout,
            vertex: {
                module: this.vertexShader.wrapped,
                entryPoint: "v_main",
                buffers: vertexLayouts
            },
            primitive: primitiveState,
            fragment: this.fragmentShader.fragmentState("f_main", [this.gpuCanvas.srgbFormat]),
            depthStencil: this.depthState,
            multisample: {
                count: this.gpuCanvas.sampleCount
            },
        });
    }

    resize() {
        this.gpuCanvas.resize();
        this.depthTexture.size = this.gpuCanvas.size;
        this.camera.raster.varSize.futureValue = [this.canvas.width, this.canvas.height]
    }

    draw(scenes: Scene[] = [{}]) {
        for (let i = 0; i < scenes.length; i++) {
            const scene = scenes[i]
            const viewport = scene.viewport ?? [0, 0, this.canvas.width, this.canvas.height]
            if (scene.state !== undefined) {
                this.camera.copyFrom(scene.state.camera, false)
                this.modelPose.varMatrix.futureValue = scene.state.modelMat
                this.lightPose.varMatrix.futureValue = scene.state.lightMat
            }
            this.update()            
            this.clock.setData(gpu.u32.view([Math.round(Math.random() * 0xFFFFFFFF) | 1]))
            this.device.enqueueCommands("render", encoder => {
                const attachments = this.defaultAttachments(i === 0, scene.target);
                encoder.renderPass({
                    colorAttachments: [attachments.colorAttachment]
                }, pass => {
                    pass.setPipeline(this.skyPipeline)
                    pass.setViewport(...viewport, 0, 1)
                    this.skyPipelineLayout.addTo(pass, { uniforms: this.uniformsGroup })
                    pass.draw(3)
                })
                encoder.renderPass({
                    colorAttachments: [attachments.noClearColorAttachment],
                    depthStencilAttachment: attachments.depthAttachment
                }, pass => {
                    if (this.renderer !== null) {
                        pass.setBindGroup(0, this.uniformsGroup.wrapped)
                        pass.setViewport(...viewport, 0, 1)
                        this.renderer.render(pass)
                    }
                })
            })
        }
    }

    private update() {
        this.effects.perform()
        this.uniformsBuffer.sync()
    }

    private defaultAttachments(clear: boolean, target: Scene["target"]) {
        const t: Exclude<typeof target, undefined> = target ?? {
            multiSampledTexture: (this.gpuCanvas.colorTexture ?? error<gpu.Texture>("Expected multi-sampled texture")).wrapped,
            colorTexture: this.gpuCanvas.context.getCurrentTexture(),
            depthTexture: this.depthTexture.wrapped
        }
        return createAttachments(this.gpuCanvas.srgbFormat, t.multiSampledTexture, t.colorTexture, t.depthTexture, clear)
    }

}

function createAttachments(format: GPUTextureFormat, multiSampledTexture: GPUTexture, colorTexture: GPUTexture, depthTexture: GPUTexture, clear: boolean) {
    const clearAttachment: GPURenderPassColorAttachment = {
        loadOp: "clear",
        clearValue: [0, 0, 0, 1],
        storeOp: "store",
        view: multiSampledTexture.createView({ format }),
        resolveTarget: colorTexture.createView({ format })
    };
    const clearDepthAttachment: GPURenderPassDepthStencilAttachment = {
        depthLoadOp: "clear",
        depthClearValue: 0,
        depthStoreOp: "store",
        view: depthTexture,
    };
    const noClearColorAttachment = { ...clearAttachment, loadOp: "load", clearValue: undefined } satisfies GPURenderPassColorAttachment;
    const attachments = {
        noClearColorAttachment,
        colorAttachment: clear ? clearAttachment : noClearColorAttachment,
        depthAttachment: clear ? clearDepthAttachment : { ...clearDepthAttachment, depthLoadOp: "load", depthClearValue: undefined } satisfies GPURenderPassDepthStencilAttachment,
    } as const;
    return attachments;
}

export async function newViewFactory(canvasId: string): Promise<ViewFactory> {
    const gpuParam = new URL(location.href).searchParams.get("gpu")
    if (gpuParam && gpuParam?.toUpperCase() == 'N') {
        throw new Error("Unsupported by choice")
    }
    const device = await gpu.Device.instance()
    const shaderModule = await device.shaderModule({ path: "shaders/gltf.wgsl" })
    return () => new GPUView(device, shaderModule, shaderModule, shaderModule, shaderModule, canvasId)
}

export async function newGLViewFactory(canvasId: string): Promise<ViewFactory> {
    const gpuParam = new URL(location.href).searchParams.get("gpu")
    if (gpuParam && gpuParam?.toUpperCase() == 'N') {
        throw new Error("Unsupported by choice")
    }
    const device = await gpu.Device.instance({ xrCompatible: true }, glWebGPU(document.getElementById(canvasId) as HTMLCanvasElement))
    const vertexShader = await device.shaderModule({ path: "shaders/gltf.vert" })
    const fragmentShader = await device.shaderModule({ path: "shaders/gltf.frag" })
    const skyVertexShader = await device.shaderModule({ path: "shaders/gltf.sky.vert" })
    const skyFragmentShader = await device.shaderModule({ path: "shaders/gltf.sky.frag" })
    return () => new GPUView(device, vertexShader, fragmentShader, skyVertexShader, skyFragmentShader, canvasId)
}
