import { mat4, vec3, vec4 } from "aether";
import { error } from "gear";
import * as gpu from "lumen";
import { glWebGPU } from "webgxx";
import { gltfMaterialsStruct } from "../djee/gltf.gpu.js";
import { gltf, gltf_gpu, Matrix, Pose } from "../djee/index.js";
const uniformsStruct = gpu.struct({
    mat: gpu.struct({
        positions: gpu.mat4x4,
        normals: gpu.mat4x4,
    }),
    projectionMat: gpu.mat4x4,
    lightPos: gpu.f32.x4,
    material: gltfMaterialsStruct,
});
function uniformsGroupLayout(device) {
    return device.groupLayout({
        uniforms: gpu.uniform(uniformsStruct).asEntry(0, "VERTEX", "FRAGMENT"),
        clock: gpu.storage("read_write", gpu.u32).asEntry(1, "FRAGMENT"),
    });
}
function skyPipelineLayout(device, layout) {
    return device.pipelineLayout({
        uniforms: { group: 0, layout: layout }
    }, "sky pipeline layout");
}
export class GPUView {
    constructor(device, vertexShader, fragmentShader, skyVertexShader, skyFragmentShader, canvasId) {
        this.device = device;
        this.vertexShader = vertexShader;
        this.fragmentShader = fragmentShader;
        this.skyVertexShader = skyVertexShader;
        this.skyFragmentShader = skyFragmentShader;
        this.renderer = null;
        this._modelPose = new Pose(new Matrix(mat4.identity()), pose => this.setModelViewMatrix(pose.matrix, this.camera.view));
        this._lightPose = new Pose(new Matrix(mat4.scaling(1, -1, -1)), pose => this.uniforms.lightPos = pose.position.asDirection().length !== 0 ? pose.matrix.mat4[3] : vec4.scale(pose.matrix.mat4[2], -1));
        this._camera = gltf.graph.defaultCamera().clone(camera => this.setModelViewMatrix(this.modelPose.matrix, camera.view), camera => this.uniforms.projectionMat = camera.projection.mat4);
        this.gpuCanvas = device.canvas(canvasId, 4);
        this.depthTexture = this.gpuCanvas.depthTexture();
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
        this.uniforms = this.uniformsBuffer.as(uniformsStruct);
        this.clock = device.dataBuffer({ usage: ["STORAGE", "UNIFORM"], data: gpu.u32.view([1]) });
        this.uniformsGroupLayout = uniformsGroupLayout(device);
        this.uniformsGroup = this.uniformsGroupLayout.bindGroup({
            uniforms: this.uniformsBuffer,
            clock: this.clock
        });
        this.rendererFactory = new gltf_gpu.GPURendererFactory(this.device, 1, 2, { POSITION: 0, NORMAL: 1, TANGENT: 2, TEXCOORD_BASE_COLOR: 3, TEXCOORD_METALLIC_ROUGHNESS: 4, TEXCOORD_TEXCOORD_EMISSIVE: 5, TEXCOORD_TEXCOORD_OCCLUSION: 6, TEXCOORD_TEXCOORD_NORMAL: 7 }, (layouts, primitiveState) => this.primitivePipeline(layouts, primitiveState));
        this.pipelineLayout = this.device.wrapped.createPipelineLayout({
            bindGroupLayouts: [this.uniformsGroupLayout.wrapped, this.rendererFactory.matricesGroupLayout, this.rendererFactory.materialsGroupLayout],
        });
        this.skyPipelineLayout = skyPipelineLayout(device, this.uniformsGroupLayout);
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
        });
        this.depthState = this.depthTexture.depthState({ depthCompare: "greater" });
    }
    get canvas() {
        return this.gpuCanvas.element;
    }
    set modelColor(color) {
        this.uniforms.material.baseColorFactor = color;
    }
    set roughnessFactor(r) {
        this.uniforms.material.roughnessFactor = r;
    }
    set metallicFactor(m) {
        this.uniforms.material.metallicFactor = m;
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
        this.camera.raster.size = [this.gpuCanvas.element.width, this.gpuCanvas.element.height];
    }
    draw(scenes = [{}]) {
        for (let i = 0; i < scenes.length; i++) {
            const scene = scenes[i];
            const viewport = scene.viewport ?? [0, 0, this.canvas.width, this.canvas.height];
            if (scene.state !== undefined) {
                this.camera.copyFrom(scene.state.camera, false);
                this.modelPose.matrix = scene.state.modelMat;
                this.lightPose.matrix = scene.state.lightMat;
                this.uniformsBuffer.sync();
            }
            this.clock.setData(gpu.u32.view([Math.round(Math.random() * 0xFFFFFFFF) | 1]));
            this.device.enqueueCommands("render", encoder => {
                const attachments = this.defaultAttachments(i === 0, scene.target);
                encoder.renderPass({
                    colorAttachments: [attachments.colorAttachment]
                }, pass => {
                    pass.setPipeline(this.skyPipeline);
                    pass.setViewport(...viewport, 0, 1);
                    this.skyPipelineLayout.addTo(pass, { uniforms: this.uniformsGroup });
                    pass.draw(3);
                });
                encoder.renderPass({
                    colorAttachments: [attachments.noClearColorAttachment],
                    depthStencilAttachment: attachments.depthAttachment
                }, pass => {
                    if (this.renderer !== null) {
                        pass.setBindGroup(0, this.uniformsGroup.wrapped);
                        pass.setViewport(...viewport, 0, 1);
                        this.renderer.render(pass);
                    }
                });
            });
        }
    }
    defaultAttachments(clear, target) {
        const t = target ?? {
            multiSampledTexture: (this.gpuCanvas.colorTexture ?? error("Expected multi-sampled texture")).wrapped,
            colorTexture: this.gpuCanvas.context.getCurrentTexture(),
            depthTexture: this.depthTexture.wrapped
        };
        return createAttachments(this.gpuCanvas.srgbFormat, t.multiSampledTexture, t.colorTexture, t.depthTexture, clear);
    }
}
function createAttachments(format, multiSampledTexture, colorTexture, depthTexture, clear) {
    const clearAttachment = {
        loadOp: "clear",
        clearValue: [0, 0, 0, 1],
        storeOp: "store",
        view: multiSampledTexture.createView({ format }),
        resolveTarget: colorTexture.createView({ format })
    };
    const clearDepthAttachment = {
        depthLoadOp: "clear",
        depthClearValue: 0,
        depthStoreOp: "store",
        view: depthTexture,
    };
    const noClearColorAttachment = { ...clearAttachment, loadOp: "load", clearValue: undefined };
    const attachments = {
        noClearColorAttachment,
        colorAttachment: clear ? clearAttachment : noClearColorAttachment,
        depthAttachment: clear ? clearDepthAttachment : { ...clearDepthAttachment, depthLoadOp: "load", depthClearValue: undefined },
    };
    return attachments;
}
export async function newViewFactory(canvasId) {
    const gpuParam = new URL(location.href).searchParams.get("gpu");
    if (gpuParam && gpuParam?.toUpperCase() == 'N') {
        throw new Error("Unsupported by choice");
    }
    const device = await gpu.Device.instance();
    const shaderModule = await device.shaderModule({ path: "shaders/gltf.wgsl" });
    return () => new GPUView(device, shaderModule, shaderModule, shaderModule, shaderModule, canvasId);
}
export async function newGLViewFactory(canvasId) {
    const gpuParam = new URL(location.href).searchParams.get("gpu");
    if (gpuParam && gpuParam?.toUpperCase() == 'N') {
        throw new Error("Unsupported by choice");
    }
    const device = await gpu.Device.instance({ xrCompatible: true }, glWebGPU(document.getElementById(canvasId)));
    const vertexShader = await device.shaderModule({ path: "shaders/gltf.vert" });
    const fragmentShader = await device.shaderModule({ path: "shaders/gltf.frag" });
    const skyVertexShader = await device.shaderModule({ path: "shaders/gltf.sky.vert" });
    const skyFragmentShader = await device.shaderModule({ path: "shaders/gltf.sky.frag" });
    return () => new GPUView(device, vertexShader, fragmentShader, skyVertexShader, skyFragmentShader, canvasId);
}
//# sourceMappingURL=view.gpu.js.map