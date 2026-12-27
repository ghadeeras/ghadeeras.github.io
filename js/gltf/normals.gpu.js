import { mat4 } from "aether";
import * as gpu from "lumen";
import { gltf, gltf_gpu, Matrix, MutablePose } from "../djee/index.js";
import { time } from "../djee/time.js";
const uniformsStruct = gpu.struct({
    mat: gpu.struct({
        positions: gpu.mat4x4,
        normals: gpu.mat4x4,
    }),
    projectionMat: gpu.mat4x4,
});
export class NormalsRenderer {
    constructor(shaderModule, depthTexture) {
        this.shaderModule = shaderModule;
        this.depthTexture = depthTexture;
        this.renderer = null;
        this._modelPose = new MutablePose({ modelMatrix: new Matrix(mat4.identity()), targetDistance: 1 });
        this._lightPose = new MutablePose({ modelMatrix: new Matrix(mat4.scaling(1, -1, -1)), targetDistance: 1 });
        this._camera = gltf.graph.defaultCamera().toMutable();
        this._modelView = time
            .array([this._camera.pose.varMatrix, this.modelPose.varMatrix])
            .derive(([cameraMat, modelMat]) => {
            const m = cameraMat.inverse.mul(modelMat);
            return { positions: m.mat4, normals: m.comatrix.mat4 };
        });
        this.effects = [
            this.modelPose.varMatrix.effect(() => this.uniforms.mat = this._modelView.value),
            this.camera.pose.varMatrix.effect(() => this.uniforms.mat = this._modelView.value),
            this.camera.lens.varProjection.effect(() => this.uniforms.projectionMat = this.camera.projection.mat4),
            this.camera.raster.varSize.effect(() => this.uniforms.projectionMat = this.camera.projection.mat4),
        ];
        this.device = shaderModule.device;
        this.uniformsBuffer = this.device.syncBuffer({
            label: "uniforms",
            usage: ["UNIFORM"],
            size: uniformsStruct.paddedSize
        });
        this.uniforms = this.uniformsBuffer.as(uniformsStruct);
        const uniformsGroupLayout = this.device.wrapped.createBindGroupLayout({
            entries: [{
                    binding: 0,
                    visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
                    buffer: {
                        type: "uniform",
                    },
                }],
        });
        this.uniformsGroup = this.device.wrapped.createBindGroup({
            layout: uniformsGroupLayout,
            entries: [{
                    binding: 0,
                    resource: this.uniformsBuffer.asBindingResource()
                }]
        });
        this.rendererFactory = new gltf_gpu.GPURendererFactory(this.device, 1, 2, { POSITION: 0, NORMAL: 1 }, (layouts, primitiveState) => this.primitivePipeline(layouts, primitiveState));
        this.pipelineLayout = this.device.wrapped.createPipelineLayout({
            bindGroupLayouts: [uniformsGroupLayout, this.rendererFactory.matricesGroupLayout]
        });
        this.fragmentState = this.shaderModule.fragmentState("f_main", ["rgba32float"]);
        this.depthState = this.depthTexture.depthState({ depthCompare: "greater" });
        this.update();
    }
    get camera() {
        return this._camera;
    }
    get modelPose() {
        return this._modelPose;
    }
    get lightPose() {
        return this._lightPose;
    }
    async loadModel(modelUri) {
        const model = await gltf.graph.Model.create(modelUri);
        this.camera.copyFrom(model.scene.cameras[0]);
        this.modelPose.varMatrix.futureValue = new Matrix(mat4.identity());
        if (this.renderer !== null) {
            this.renderer.destroy();
            this.renderer = null;
        }
        this.renderer = await this.rendererFactory.newInstance(model);
        return model;
    }
    primitivePipeline(vertexLayouts, primitiveState) {
        return this.device.wrapped.createRenderPipeline({
            layout: this.pipelineLayout,
            fragment: this.fragmentState,
            depthStencil: this.depthState,
            vertex: this.shaderModule.vertexState("v_main", vertexLayouts),
            primitive: primitiveState,
        });
    }
    resize(width, height) {
        this.depthTexture.size = { width, height };
        this._camera.raster.varSize.futureValue = [width, height];
    }
    render(encoder, attachment) {
        const passDescriptor = {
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
    async update() {
        while (true) {
            await time.future;
            for (const effect of this.effects) {
                effect();
            }
            this.uniformsBuffer.sync();
        }
    }
}
//# sourceMappingURL=normals.gpu.js.map