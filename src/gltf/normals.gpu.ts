import { mat4 } from "aether"
import * as gpu from "lumen"
import { GLTFRenderer } from "../djee/gltf/gltf.renderer.js"
import { gltf, gltf_gpu, Matrix, MutableCamera, MutablePose } from "../djee/index.js"
import { time } from "../djee/time.js"

type UniformsStruct =  gpu.DataTypeOf<typeof uniformsStruct>
const uniformsStruct = gpu.struct({
    mat: gpu.struct({
        positions: gpu.mat4x4,
        normals: gpu.mat4x4,
    }),
    projectionMat: gpu.mat4x4,
})

export class NormalsRenderer {

    private device: gpu.Device
    
    private uniforms: UniformsStruct
    readonly uniformsBuffer: gpu.SyncBuffer
    private uniformsGroup: GPUBindGroup

    private pipelineLayout: GPUPipelineLayout

    private fragmentState: GPUFragmentState
    private depthState: GPUDepthStencilState

    private rendererFactory: gltf_gpu.GPURendererFactory
    private renderer: GLTFRenderer<any, any, any, any, any, any, any> | null = null

    private _modelPose = new MutablePose({ modelMatrix: new Matrix(mat4.identity()), targetDistance: 1 })
    private _lightPose = new MutablePose({ modelMatrix: new Matrix(mat4.scaling(1, -1, -1)), targetDistance: 1 })
    private _camera: MutableCamera = gltf.graph.defaultCamera().toMutable()  
    private _modelView = time
        .array([this._camera.pose.varMatrix, this.modelPose.varMatrix])
        .derive<UniformsStruct["mat"]>(([cameraMat, modelMat]) => {
            const m = cameraMat.inverse.mul(modelMat)
            return { positions: m.mat4, normals: m.comatrix.mat4 }
        })

    private effects: (() => void)[] = [
        this.modelPose.varMatrix.effect(() => this.uniforms.mat = this._modelView.value),
        this.camera.pose.varMatrix.effect(() => this.uniforms.mat = this._modelView.value),
        this.camera.lens.varProjection.effect(() => this.uniforms.projectionMat = this.camera.projection.mat4),
        this.camera.raster.varSize.effect(() => this.uniforms.projectionMat = this.camera.projection.mat4),
    ]

    constructor(
        private shaderModule: gpu.ShaderModule,
        private depthTexture: gpu.Texture,
    ) {
        this.device = shaderModule.device;
        this.uniformsBuffer = this.device.syncBuffer({
            label: "uniforms",
            usage: ["UNIFORM"], 
            size: uniformsStruct.paddedSize
        });
        this.uniforms = this.uniformsBuffer.as(uniformsStruct)
        const uniformsGroupLayout = this.device.wrapped.createBindGroupLayout({
            entries: [{
                binding: 0,
                visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
                buffer: {
                    type: "uniform",
                },
            }],
        })
        this.uniformsGroup = this.device.wrapped.createBindGroup({
            layout: uniformsGroupLayout, 
            entries: [{
                binding: 0,
                resource: this.uniformsBuffer.asBindingResource()
            }]
        });

        this.rendererFactory = new gltf_gpu.GPURendererFactory(
            this.device,
            1,
            2,
            { POSITION: 0, NORMAL: 1 },
            (layouts, primitiveState) => this.primitivePipeline(layouts, primitiveState)
        )
        
        this.pipelineLayout = this.device.wrapped.createPipelineLayout({
            bindGroupLayouts: [uniformsGroupLayout, this.rendererFactory.matricesGroupLayout]
        });

        this.fragmentState = this.shaderModule.fragmentState("f_main", ["rgba32float"])
        this.depthState = this.depthTexture.depthState({ depthCompare: "greater" })

        this.update()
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
        this.camera.copyFrom(model.scene.cameras[0])
        this.modelPose.varMatrix.futureValue = new Matrix(mat4.identity())
        if (this.renderer !== null) {
            this.renderer.destroy();
            this.renderer = null;
        }
        this.renderer = await this.rendererFactory.newInstance(model);
        return model
    }

    private primitivePipeline(vertexLayouts: GPUVertexBufferLayout[], primitiveState: GPUPrimitiveState): GPURenderPipeline {
        return this.device.wrapped.createRenderPipeline({
            layout: this.pipelineLayout,
            fragment: this.fragmentState,
            depthStencil: this.depthState,
            vertex: this.shaderModule.vertexState("v_main", vertexLayouts),
            primitive: primitiveState,
        });
    }

    resize(width: number, height: number): void {
        this.depthTexture.size = { width, height }
        this._camera.raster.varSize.futureValue = [width, height]
    }

    render(encoder: gpu.CommandEncoder, attachment: GPURenderPassColorAttachment) {
        const passDescriptor: GPURenderPassDescriptor = {
            colorAttachments: [attachment],
            depthStencilAttachment: this.depthTexture.createView().depthAttachment(0)
        };
        encoder.renderPass(passDescriptor, pass => {
            if (this.renderer !== null) {
                pass.setBindGroup(0, this.uniformsGroup);
                this.renderer.render(pass);
            }
        });
    }

    private async update() {
        while (true) {
            await time.future
            for (const effect of this.effects) {
                effect()
            }
            this.uniformsBuffer.sync()
        }
    }

}