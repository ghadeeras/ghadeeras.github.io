import { mat4 } from "aether";
import * as gpu from "lumen";
import { gltf, gltf_gpu, Matrix, Pose } from "../djee/index.js";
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
        this._modelPose = new Pose(new Matrix(mat4.identity()), pose => this.setModelViewMatrix(pose.matrix, this.camera.view));
        this._lightPose = new Pose(new Matrix(mat4.identity()));
        this._camera = gltf.graph.defaultCamera().clone(camera => this.setModelViewMatrix(this.modelPose.matrix, camera.view), camera => this.uniforms.projectionMat = camera.projection.mat4);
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
    setModelViewMatrix(modelMat, view) {
        const mvMat = mat4.mul(view.mat4, modelMat.mat4);
        this.uniforms.mat = { normals: mvMat, positions: mvMat };
    }
    async loadModel(modelUri) {
        const model = await gltf.graph.Model.create(modelUri);
        this.camera.copyFrom(model.scene.cameras[0]);
        this.modelPose.matrix = new Matrix(mat4.identity());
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
        this._camera.raster.size = [width, height];
        this.setModelViewMatrix(this.modelPose.matrix, this.camera.view);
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
}
//# sourceMappingURL=normals.gpu.js.map