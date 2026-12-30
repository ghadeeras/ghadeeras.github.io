import type { Vec3, Vec4 } from "aether";
import * as gpu from "lumen";
import { Matrix } from "../space.js";
import { failure } from "../utils.js";
import * as mdl from "./model.js";
import * as scm from "./schema.js";

export type MatricesStruct = gpu.DataTypeOf<typeof matricesStruct>
export const matricesStruct = gpu.struct({
    matrix: gpu.mat4x4,
    antiMatrix: gpu.mat4x4,
}, ["matrix", "antiMatrix"]).clone(0, 256, false)

export type MaterialsStruct = gpu.DataTypeOf<typeof materialsStruct>
export const materialsStruct = gpu.struct({
    baseColorFactor: gpu.f32.x4,
    metallicFactor: gpu.f32,
    roughnessFactor: gpu.f32,
    emissiveFactor: gpu.f32.x3,
    alphaCutoff: gpu.f32
}).clone(0, 256, false)

export type PipelineDescriptorSupplier = (bufferLayouts: GPUVertexBufferLayout[], primitiveState: GPUPrimitiveState) => GPURenderPipelineDescriptor;

export class Compiler {
    
    private descriptorsCache = new Map<string, GPURenderPipelineDescriptor>()
    private pipelinesCache = new Map<GPURenderPipelineDescriptor, GPURenderPipeline>()

    private layouts: ReturnType<typeof layouts>
    private whiteImage: Promise<ImageBitmap>
    private blueImage: Promise<ImageBitmap>

    constructor(
        private device: gpu.Device, 
        private matricesGroupIndex: number,
        private materialsGroupIndex: number,
        private attributeLocations: Partial<Record<VertexAttribute["name"], number>>, 
        private pipelineDescriptorSupplier: PipelineDescriptorSupplier,
        private bundleSetup: (encoder: GPURenderBundleEncoder) => void
    ) {
        this.layouts = layouts(device)
        this.whiteImage = onePixelImage(1, 1, 1, 1);
        this.blueImage = onePixelImage(127.0 / 255.0, 127.0 / 255.0, 1, 1);
    }

    get matricesGroupLayout(): GPUBindGroupLayout {
        return this.layouts.node.wrapped
    }

    get materialsGroupLayout(): GPUBindGroupLayout {
        return this.layouts.material.wrapped
    }

    async compile(model: mdl.Model): Promise<CompiledModel> {
        const resources = await this.collectResources(model);
        return new CompiledModel(model, resources, this.createRenderBundle(resources))
    }

    private async collectResources(model: mdl.Model) {
        const nodeLevelResources = this.nodeLevelResources(model.scene);
        const primitiveLevelResources = await this.primitiveLevelResources(model);
        const buffers = this.inputBuffers(model);
        const maxAccessorCount = Math.max(...model.accessors.map(a => a.count))
        const zeroVertexBuffer = this.vertexBuffer(new DataView(new ArrayBuffer(maxAccessorCount * ZERO_VERTEX_BUFFER_STRIDE)), ZERO_VERTEX_BUFFER_STRIDE)
        return new ModelResources(nodeLevelResources, primitiveLevelResources, buffers, zeroVertexBuffer);
    }

    private nodeLevelResources(scene: mdl.Scene): NodeLevelResources {
        const info = collectNodeLevelInfo(scene);
        const dataView = matricesStruct.view(info.matrices.map(m => ({
            matrix: m.mat4,
            antiMatrix: m.withoutTranslation.comatrix.mat4
        })))
        const buffer = this.device.dataBuffer({
            label: "matrices",
            usage: ["UNIFORM"],
            data: dataView
        });
        const group = this.layouts.node.bindGroup({
            matrices: buffer.view({ size: matricesStruct.paddedSize })
        }, "nodeLevelResources");
        return new NodeLevelResources(group.wrapped, buffer, info)
    }

    private async primitiveLevelResources(model: mdl.Model): Promise<PrimitiveLevelResources> {
        const materials = await this.gpuMaterials(model);
        const dataView = materialsStruct.view(materials)
        const buffer = this.device.dataBuffer({
            label: "materials",
            usage: ["UNIFORM"],
            data: dataView
        });
        const groups = materials.map((m, i) => this.layouts.material.bindGroup({
            uniform: buffer.view({ size: materialsStruct.paddedSize, offset: i * materialsStruct.stride }),
            baseColorTexture: m.baseColorTexture[0].createView({ format: "rgba8unorm-srgb" }),
            baseColorSampler: m.baseColorTexture[1],
            metallicRoughnessTexture: m.metallicRoughnessTexture[0].createView({ format: "rgba8unorm" }),
            metallicRoughnessSampler: m.metallicRoughnessTexture[1],
            emissiveFactorTexture: m.emissiveTexture[0].createView({ format: "rgba8unorm-srgb" }),
            emissiveFactorSampler: m.emissiveTexture[1],
            occlusionTexture: m.occlusionTexture[0].createView({ format: "rgba8unorm" }),
            occlusionSampler: m.occlusionTexture[1],
            normalTexture: m.normalTexture[0].createView({ format: "rgba8unorm" }),
            normalSampler: m.normalTexture[1],
        }, `material${i}`).wrapped);
        return new PrimitiveLevelResources(groups, buffer, materials)
    }

    private inputBuffers(model: mdl.Model): Map<mdl.BufferView, InputBuffer> {
        const buffers: Map<mdl.BufferView, InputBuffer> = new Map();
        for (const bufferView of model.bufferViews) {
            const dataView = new DataView(bufferView.buffer, bufferView.byteOffset, bufferView.byteLength);
            const buffer = bufferView.index ? 
                this.indexBuffer(dataView, bufferView.byteStride) :
                this.vertexBuffer(dataView, bufferView.byteStride)
            buffers.set(bufferView, buffer);
        }
        return buffers;
    }
    
    private async gpuMaterials(model: mdl.Model): Promise<Material[]> {
        const whiteImage = await this.whiteImage
        const blueImage = await this.blueImage
        const textures = this.gpuTextures(model);
        const samplers = this.gpuSamplers(model);
        const whiteBaseColorTexture = this.texture(whiteImage, false);
        const whiteBaseColorSampler = this.sampler(new mdl.Sampler({}, 0));
        const whiteMetallicRoughnessTexture = this.texture(whiteImage, true);
        const whiteMetallicRoughnessSampler = this.sampler(new mdl.Sampler({}, 0));
        const whiteEmissiveTexture = this.texture(whiteImage, false);
        const whiteEmissiveSampler = this.sampler(new mdl.Sampler({}, 0));
        const blueNormalTexture = this.texture(blueImage, true);
        const blueNormalSampler = this.sampler(new mdl.Sampler({}, 0));
        return model.materials.map(m => ({
            baseColorFactor: m.baseColorFactor,
            baseColorTexture: m.baseColorTexture !== null ? [
                textures.get(m.baseColorTexture.texture.source) ?? whiteBaseColorTexture,
                samplers.get(m.baseColorTexture.texture.sampler) ?? whiteBaseColorSampler,
            ] : [whiteBaseColorTexture, whiteBaseColorSampler],
            metallicFactor: m.metallicFactor,
            roughnessFactor: m.roughnessFactor,
            metallicRoughnessTexture: m.metallicRoughnessTexture !== null ? [
                textures.get(m.metallicRoughnessTexture.texture.source) ?? whiteMetallicRoughnessTexture,
                samplers.get(m.metallicRoughnessTexture.texture.sampler) ?? whiteMetallicRoughnessSampler,
            ] : [whiteMetallicRoughnessTexture, whiteMetallicRoughnessSampler],
            emissiveFactor: m.emissiveFactor,
            emissiveTexture: m.emissiveTexture !== null ? [
                textures.get(m.emissiveTexture.texture.source) ?? whiteEmissiveTexture,
                samplers.get(m.emissiveTexture.texture.sampler) ?? whiteEmissiveSampler,
            ] : [whiteEmissiveTexture, whiteEmissiveSampler],
            occlusionTexture: m.occlusionTexture !== null ? [
                textures.get(m.occlusionTexture.texture.source) ?? whiteBaseColorTexture,
                samplers.get(m.occlusionTexture.texture.sampler) ?? whiteBaseColorSampler,
            ] : [whiteBaseColorTexture, whiteBaseColorSampler],
            normalTexture: m.normalTexture !== null ? [
                textures.get(m.normalTexture.texture.source) ?? blueNormalTexture,
                samplers.get(m.normalTexture.texture.sampler) ?? blueNormalSampler,
            ] : [blueNormalTexture, blueNormalSampler],
            alphaCutoff:  
                  m.alphaMode === "OPAQUE" ? 0.0
                : m.alphaMode === "BLEND" ? 2.0
                : m.alphaCutoff,
            doubleSided: m.doubleSided,
        }));
    }

    private gpuTextures(model: mdl.Model): Map<mdl.TextureImage, gpu.Texture> {
        const textures: Map<mdl.TextureImage, gpu.Texture> = new Map();
        for (const image of model.images) {
            const gpuTexture = this.texture(image.image, image.linear)
            textures.set(image, gpuTexture);
        }
        return textures;
    }
    
    private gpuSamplers(model: mdl.Model): Map<mdl.Sampler, gpu.Sampler> {
        const samplers: Map<mdl.Sampler, gpu.Sampler> = new Map();
        for (const sampler of model.samplers) {
            const gpuSampler = this.sampler(sampler)
            samplers.set(sampler, gpuSampler);
        }
        return samplers;
    }
    
    private vertexBuffer(dataView: DataView, stride: number): InputBuffer {
        return new InputBuffer(this.device.dataBuffer({
            label: "vertex",
            usage: ["VERTEX"],
            data: dataView
        }), stride)
    }

    private indexBuffer(dataView: DataView, stride: number): InputBuffer {
        return new InputBuffer(this.device.dataBuffer({
            label: "index",
            usage: ["INDEX"], 
            data: adapt(dataView, stride)
        }), Math.max(stride, 2))
    }

    private texture(imageBitmap: ImageBitmap, linear: boolean): gpu.Texture {
        const texture = this.device.texture({
            size: [imageBitmap.width, imageBitmap.height],
            format: linear ? "rgba8unorm" : "rgba8unorm-srgb",
            viewFormats: ["rgba8unorm-srgb", "rgba8unorm"],
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
        })
        this.device.wrapped.queue.copyExternalImageToTexture(
            { source: imageBitmap }, 
            { texture: texture.wrapped }, 
            [ imageBitmap.width, imageBitmap.height ]
        )
        if (texture.device.wrapped.adapterInfo.architecture !== "WebGL2") {
            texture.generateMipmaps()
        }
        return texture
    }

    private sampler(sampler: mdl.Sampler): gpu.Sampler {
        return this.device.sampler({
            magFilter: toFilterMode(sampler.magFilter),
            minFilter: toFilterMode(sampler.minFilter),
            mipmapFilter: toMipmapMode(sampler.minFilter),
            addressModeU: toAddressMode(sampler.wrapS),
            addressModeV: toAddressMode(sampler.wrapT),
        })
    }

    private createRenderBundle(resources: ModelResources) {
        const bundleEncoder = this.bundleEncoder();
        this.encodeRendering(bundleEncoder, resources);
        return bundleEncoder.finish();
    }

    private bundleEncoder(): GPURenderBundleEncoder {
        const pipelineDescriptor = this.pipelineDescriptorSupplier([], {})
        const descriptor: GPURenderBundleEncoderDescriptor = {
            colorFormats: (pipelineDescriptor.fragment?.targets ?? []).map(target => target?.format ?? null),
            depthStencilFormat: pipelineDescriptor.depthStencil?.format,
            depthReadOnly: !pipelineDescriptor.depthStencil?.depthWriteEnabled,
            stencilReadOnly: (pipelineDescriptor.depthStencil?.stencilWriteMask ?? 0) === 0,
            sampleCount: pipelineDescriptor.multisample?.count,
        }
        const encoder = this.device.wrapped.createRenderBundleEncoder(descriptor);
        this.bundleSetup(encoder)
        return encoder
    }

    private encodeRendering(encoder: GPURenderBundleEncoder, resources: ModelResources) {
        const nodeMappings = resources.nodeLevel.info.mappings;
        for (let i = 0; i < nodeMappings.length; i++) {
            const nodeMapping = nodeMappings[i]
            this.encodeNodeRendering(encoder, nodeMapping, i > 0 ? nodeMappings[i - 1].matrixIndex : null, resources)
        }
    }

    private encodeNodeRendering(encoder: GPURenderBundleEncoder, nodeMapping: NodeLevelMapping, prevMatrixIndex: number | null, resources: ModelResources) {
        if (nodeMapping.matrixIndex !== null && nodeMapping.matrixIndex !== prevMatrixIndex) {
            encoder.setBindGroup(this.matricesGroupIndex, resources.nodeLevel.group, [nodeMapping.matrixIndex * matricesStruct.stride])
        }
        if (nodeMapping.node instanceof mdl.Node) {
            for (const mesh of nodeMapping.node.meshes) {
                this.encodeMeshRendering(encoder, mesh, resources);
            }
        }
    }

    private encodeMeshRendering(encoder: GPURenderBundleEncoder, mesh: mdl.Mesh, resources: ModelResources) {
        for (const primitive of mesh.primitives) {
            this.encodePrimitiveRendering(encoder, primitive, resources);
        }
    }

    private encodePrimitiveRendering(encoder: GPURenderBundleEncoder, primitive: mdl.Primitive, resources: ModelResources) {
        const index = this.vertexIndex(primitive, resources);
        const indexFormat: GPUIndexFormat = index !== null ? toIndexFormat(index.componentType) : "uint32"
        const attributes = Object.keys(ZERO_VERTEX_BUFFER_LAYOUT).map(key => this.vertexAttribute(key as keyof typeof ZERO_VERTEX_BUFFER_LAYOUT, primitive, resources));
        const vertexBufferSlots = asVertexBufferSlots(attributes, this.attributeLocations);
        
        const pipeline = this.pipeline(primitive, vertexBufferSlots, indexFormat, resources);
        const group = resources.primitiveLevel.groups[primitive.material.index]

        encoder.setPipeline(pipeline);
        encoder.setBindGroup(this.materialsGroupIndex, group)
        vertexBufferSlots.forEach((buffer, slot) => encoder.setVertexBuffer(slot, buffer.gpuBuffer, buffer.offset));
        if (index !== null) {
            encoder.setIndexBuffer(index.buffer.data.wrapped, indexFormat, index.offset);
            encoder.drawIndexed(primitive.count);
        } else {
            encoder.draw(primitive.count);
        };
    }
    
    private pipeline(primitive: mdl.Primitive, vertexBufferSlots: VertexBufferSlot[], indexFormat: GPUIndexFormat, resources: ModelResources) {
        const bufferLayouts = vertexBufferSlots.map(b => b.gpuLayout);
        const topology = toTopology(primitive.mode);
        const primitiveState: GPUPrimitiveState = {
            topology: topology,
            stripIndexFormat: topology.endsWith("strip") ? indexFormat : undefined,
            cullMode: resources.primitiveLevel.materials[primitive.material.index].doubleSided ? "none" : "back"
        } as const;
        const descriptor = this.cachedPipelineDescriptor(bufferLayouts, primitiveState);
        return this.cachedPipeline(descriptor);
    }

    private vertexIndex(primitive: mdl.Primitive, resources: ModelResources): Index | null {
        return primitive.indices !== null ? {
            componentType: primitive.indices.componentType,
            offset: primitive.indices.byteOffset,
            buffer: resources.inputBuffers.get(primitive.indices.bufferView) ?? failure<InputBuffer>("Missing index buffer!"),
        } : null;
    }
    
    private vertexAttribute(name: keyof typeof ZERO_VERTEX_BUFFER_LAYOUT, primitive: mdl.Primitive, resources: ModelResources) {
        const key = Object.keys(primitive.attributes).find(k => semanticallyIs(name, k, primitive));
        const accessor = primitive.attributes[key ?? "UNKNOWN"];
        return accessor === undefined
            ? {
                name,
                type: ZERO_VERTEX_BUFFER_LAYOUT[name].type,
                offset: ZERO_VERTEX_BUFFER_LAYOUT[name].offset,
                stride: ZERO_VERTEX_BUFFER_STRIDE,
                componentType: WebGL2RenderingContext.FLOAT,
                normalized: false,
                buffer: resources.zeroVertexBuffer,
            }
            : {
                name,
                type: accessor.type,
                componentType: accessor.componentType,
                offset: accessor.byteOffset,
                stride: accessor.bufferView.byteStride,
                normalized: accessor.normalized,
                buffer: resources.inputBuffers.get(accessor.bufferView) ?? resources.zeroVertexBuffer,
            };
    }

    private cachedPipelineDescriptor(bufferLayouts: GPUVertexBufferLayout[], primitiveState: GPUPrimitiveState): GPURenderPipelineDescriptor {
        return computeIfAbsent(
            this.descriptorsCache, 
            digest(bufferLayouts, primitiveState), 
            () => this.pipelineDescriptorSupplier(bufferLayouts, primitiveState)
        )
    }

    private cachedPipeline(descriptor: GPURenderPipelineDescriptor): GPURenderPipeline {
        return computeIfAbsent(this.pipelinesCache, descriptor, d => this.device.wrapped.createRenderPipeline(d))
    }

}

export class CompiledModel implements gpu.Resource {

    constructor(
        readonly model: mdl.Model, 
        private resources: ModelResources,
        private renderBundle: GPURenderBundle,
    ) {}

    destroy() {
        this.resources.destroy()
    }

    render(pass: GPURenderPassEncoder) {
        pass.executeBundles([this.renderBundle])
    }

}

class ModelResources implements gpu.Resource {
    
    constructor(
        readonly nodeLevel: NodeLevelResources,
        readonly primitiveLevel: PrimitiveLevelResources,
        readonly inputBuffers: Map<mdl.BufferView, InputBuffer>,
        readonly zeroVertexBuffer: InputBuffer,
    ) {}
    
    destroy(): void {
        this.zeroVertexBuffer.destroy()
        this.nodeLevel.destroy()
        this.primitiveLevel.destroy()
        for (const buffer of this.inputBuffers.values()) {
            buffer.destroy()
        }
    }

}

class NodeLevelResources implements gpu.Resource {
    
    constructor(readonly group: GPUBindGroup, readonly matricesBuffer: gpu.DataBuffer, readonly info: NodeLevelInfo) {}

    destroy(): void {
        this.matricesBuffer.destroy()
    }

}

class InputBuffer implements gpu.Resource {

    constructor(readonly data: gpu.DataBuffer, readonly stride: number) {}

    destroy(): void {
        this.data.destroy();
    }

}

class PrimitiveLevelResources implements gpu.Resource {

    constructor(readonly groups: GPUBindGroup[], readonly materialsBuffer: gpu.DataBuffer, readonly materials: Material[]) {}

    destroy(): void {
        this.materialsBuffer.destroy()
    }

}

type VertexBufferSlot = {
    gpuBuffer: GPUBuffer,
    gpuLayout: GPUVertexBufferLayout,
    offset: number,
}

type Index = {
    componentType: scm.ScalarType,
    offset: number,
    buffer: InputBuffer,
}

type VertexAttribute = {
    name: keyof typeof ZERO_VERTEX_BUFFER_LAYOUT | "UNKNOWN",
    type: scm.ElementType,
    componentType: scm.ScalarType,
    offset: number,
    stride: number,
    normalized: boolean,
    buffer: InputBuffer,
}

type Material = {
    baseColorFactor: Vec4
    baseColorTexture: [gpu.Texture, gpu.Sampler]
    metallicFactor: number
    roughnessFactor: number
    metallicRoughnessTexture: [gpu.Texture, gpu.Sampler]
    emissiveFactor: Vec3
    emissiveTexture: [gpu.Texture, gpu.Sampler]
    occlusionTexture: [gpu.Texture, gpu.Sampler]
    normalTexture: [gpu.Texture, gpu.Sampler]
    alphaCutoff: number
    doubleSided: boolean
}

type NodeLevelMapping = {
    node: mdl.Node | mdl.Scene;
    matrixIndex: number | null;
};

type NodeLevelInfo = {
    matrices: Matrix[],
    mappings: NodeLevelMapping[]
}

// Layout of Zero Vertex Buffer (for missing vertex attributes)
const ZERO_VERTEX_BUFFER_STRIDE = 22 * 4
const ZERO_VERTEX_BUFFER_LAYOUT = {
    POSITION                   : { type: "VEC3", offset:  0 * 4},
    NORMAL                     : { type: "VEC3", offset:  4 * 4},
    TANGENT                    : { type: "VEC3", offset:  8 * 4},
    TEXCOORD_BASE_COLOR        : { type: "VEC2", offset: 12 * 4},
    TEXCOORD_METALLIC_ROUGHNESS: { type: "VEC2", offset: 14 * 4},
    TEXCOORD_TEXCOORD_EMISSIVE : { type: "VEC2", offset: 16 * 4},
    TEXCOORD_TEXCOORD_OCCLUSION: { type: "VEC2", offset: 18 * 4},
    TEXCOORD_TEXCOORD_NORMAL   : { type: "VEC2", offset: 20 * 4},
} as const

function layouts(device: gpu.Device) {
    return device.groupLayouts({
        node: {
            matrices: gpu.uniform(matricesStruct, 1, true).asEntry(0, "VERTEX", "FRAGMENT")
        },
        material: {
            uniform: gpu.uniform(materialsStruct).asEntry(0, "FRAGMENT"),
            baseColorTexture: gpu.texture_2d("float").asEntry(1, "FRAGMENT"),
            baseColorSampler: gpu.sampler("filtering").asEntry(2, "FRAGMENT"),
            metallicRoughnessTexture: gpu.texture_2d("float").asEntry(3, "FRAGMENT"),
            metallicRoughnessSampler: gpu.sampler("filtering").asEntry(4, "FRAGMENT"),
            emissiveFactorTexture: gpu.texture_2d("float").asEntry(5, "FRAGMENT"),
            emissiveFactorSampler: gpu.sampler("filtering").asEntry(6, "FRAGMENT"),
            occlusionTexture: gpu.texture_2d("float").asEntry(7, "FRAGMENT"),
            occlusionSampler: gpu.sampler("filtering").asEntry(8, "FRAGMENT"),
            normalTexture: gpu.texture_2d("float").asEntry(9, "FRAGMENT"),
            normalSampler: gpu.sampler("filtering").asEntry(10, "FRAGMENT"),
        }
    })
}

async function onePixelImage(r: number, g: number, b: number, a: number) {
    const array = new Uint8ClampedArray(4);
    array[0] = u8Shade(r);
    array[1] = u8Shade(g);
    array[2] = u8Shade(b);
    array[3] = u8Shade(a);
    const imageData = new ImageData(array, 1, 1);
    return await createImageBitmap(imageData);
}

function u8Shade(s: number): number {
    return Math.min(Math.max(Math.round(s * 0xFF), 0), 0xFF)
}

function collectNodeLevelInfo(scene: mdl.Scene): NodeLevelInfo {
    const matrix = Matrix.identity()
    const resources: NodeLevelInfo = {
        matrices: [],
        mappings: [{
            node: scene,
            matrixIndex: null
        }]
    }
    let index: number | null = null
    for (const node of scene.nodes) {
        index = doCollectNodeLevelData(node, matrix, index, resources)
    }
    return resources
}

function doCollectNodeLevelData(node: mdl.Node, parentMatrix: Matrix, parentIndex: number | null, resources: NodeLevelInfo): number | null {
    const matrix = node.isIdentityMatrix ? parentMatrix : parentMatrix.mul(node.pose.varMatrix.value)
    let index = node.isIdentityMatrix ? parentIndex : null
    if (index === null && node.meshes.length > 0) {
        index = resources.matrices.length
        resources.matrices.push(matrix)
    }
    resources.mappings.push({ node, matrixIndex: index })
    for (const child of node.children) {
        index = doCollectNodeLevelData(child, matrix, index, resources)
    }
    return parentIndex === null && node.isIdentityMatrix && index !== null ? index : parentIndex
}

function adapt(dataView: DataView, stride: number) {
    if (stride == 1) {
        const oldBuffer = new Uint8Array(dataView.buffer, dataView.byteOffset, dataView.byteLength);
        const newBuffer = new Uint16Array(dataView.byteLength);
        newBuffer.set(oldBuffer);
        dataView = new DataView(newBuffer.buffer);
    }
    return dataView;
}

function asVertexBufferSlots(attributes: VertexAttribute[], attributeLocations: Partial<Record<string, number>>): VertexBufferSlot[] {
    const attributesByBuffersThenLocations = groupAttributesByBuffersThenLocations(attributes, attributeLocations);

    const vertexBufferSlots: VertexBufferSlot[] = [];
    for (const [buffer, bufferAttributesByLocation] of attributesByBuffersThenLocations.entries()) {
        const baseOffset = baseOffsetOf(bufferAttributesByLocation);
        if (areInterleaved(buffer.stride, baseOffset, bufferAttributesByLocation)) {
            vertexBufferSlots.push(interleavedBuffer(buffer, baseOffset, bufferAttributesByLocation));
        } else for (const [location, attribute] of bufferAttributesByLocation.entries()) {
            vertexBufferSlots.push(nonInterleavedBuffer(buffer, attribute, location));
        }
    }
    return sortedVertexBuffers(vertexBufferSlots);
}

function groupAttributesByBuffersThenLocations(attributes: VertexAttribute[], attributeLocations: Partial<Record<string, number>>): Map<InputBuffer, Map<number, VertexAttribute>> {
    const accessorsByBuffersThenLocations: Map<InputBuffer, Map<number, VertexAttribute>> = new Map();
    for (const attribute of attributes) {
        const location = attributeLocations[attribute.name];
        if (location !== undefined) {
            const attributesByLocations = computeIfAbsent(accessorsByBuffersThenLocations, attribute.buffer, () => new Map()); 
            attributesByLocations.set(location, attribute);
        }
    }
    return accessorsByBuffersThenLocations;
}

function baseOffsetOf(attributesByLocation: Map<number, VertexAttribute>) {
    return Math.min(...[...attributesByLocation.values()].map(attribute => attribute.offset));
}

function areInterleaved(stride: number, baseOffset: number, bufferAttributesByLocation: Map<number, VertexAttribute>) {
    const attributes = [...bufferAttributesByLocation.values()];
    return attributes.every(attribute => (attribute.offset - baseOffset) < stride);
}

function interleavedBuffer(buffer: InputBuffer, baseOffset: number, attributesByLocation: Map<number, VertexAttribute>) {
    const attributes: GPUVertexAttribute[] = [];
    for (const [location, attribute] of attributesByLocation.entries()) {
        attributes.push({
            format: vertexFormatOf(attribute),
            offset: attribute.offset - baseOffset,
            shaderLocation: location,
        });
    }

    const vertexBuffer: VertexBufferSlot = {
        gpuBuffer: buffer.data.wrapped,
        offset: baseOffset,
        gpuLayout: {
            arrayStride: buffer.stride,
            attributes: attributes,
            stepMode: "vertex",
        }
    };
    return vertexBuffer;
}

function nonInterleavedBuffer(buffer: InputBuffer, attribute: VertexAttribute, location: number): VertexBufferSlot {
    return {
        gpuBuffer: buffer.data.wrapped,
        offset: attribute.offset,
        gpuLayout: {
            arrayStride: buffer.stride,
            attributes: [{
                format: vertexFormatOf(attribute),
                offset: 0,
                shaderLocation: location,
            }],
            stepMode: "vertex",
        }
    };
}

function sortedVertexBuffers(vertexBuffers: VertexBufferSlot[]) {
    return vertexBuffers.map(b => {
        b.gpuLayout.attributes = [...b.gpuLayout.attributes].sort((a1, a2) => a1.shaderLocation - a2.shaderLocation) 
        return b
    }).sort((b1, b2) => {
        const [a1] = b1.gpuLayout.attributes;
        const [a2] = b2.gpuLayout.attributes;
        return a1.shaderLocation - a2.shaderLocation;
    });
}

function semanticallyIs(attributeName: VertexAttribute["name"], key: string, primitive: mdl.Primitive): boolean {
    const m = primitive.material
    switch (attributeName) {
        case "POSITION":
        case "NORMAL":
        case "TANGENT": return attributeName === key
        case "TEXCOORD_BASE_COLOR": return m.baseColorTexture !== null && `TEXCOORD_${m.baseColorTexture.texCoord}` === key
        case "TEXCOORD_METALLIC_ROUGHNESS": return m.metallicRoughnessTexture !== null && `TEXCOORD_${m.metallicRoughnessTexture.texCoord}` === key
        case "TEXCOORD_TEXCOORD_EMISSIVE": return m.emissiveTexture !== null && `TEXCOORD_${m.emissiveTexture.texCoord}` === key
        case "TEXCOORD_TEXCOORD_OCCLUSION": return m.occlusionTexture !== null && `TEXCOORD_${m.occlusionTexture.texCoord}` === key
        case "TEXCOORD_TEXCOORD_NORMAL": return m.normalTexture !== null && `TEXCOORD_${m.normalTexture.texCoord}` === key
        case "UNKNOWN": return true
    }
}

function vertexFormatOf(attribute: VertexAttribute): GPUVertexFormat {
    switch (attribute.type) {
        case "SCALAR": switch (attribute.componentType) {
            case WebGL2RenderingContext.FLOAT: return "float32"
            case WebGL2RenderingContext.INT: return "sint32"
            case WebGL2RenderingContext.UNSIGNED_INT: return "uint32"
            default: return failure("Unsupported accessor type!") 
        }
        case "VEC2": switch (attribute.componentType) {
            case WebGL2RenderingContext.FLOAT: return "float32x2"
            case WebGL2RenderingContext.INT: return "sint32x2"
            case WebGL2RenderingContext.UNSIGNED_INT: return "uint32x2"
            default: return failure("Unsupported accessor type!") 
        }
        case "VEC3": switch (attribute.componentType) {
            case WebGL2RenderingContext.FLOAT: return "float32x3"
            case WebGL2RenderingContext.INT: return "sint32x3"
            case WebGL2RenderingContext.UNSIGNED_INT: return "uint32x3"
            default: return failure("Unsupported accessor type!") 
        }
        case "VEC4": switch (attribute.componentType) {
            case WebGL2RenderingContext.FLOAT: return "float32x4"
            case WebGL2RenderingContext.INT: return "sint32x4"
            case WebGL2RenderingContext.UNSIGNED_INT: return "uint32x4"
            default: return failure("Unsupported accessor type!") 
        }
        default: return failure("Unsupported accessor type!") 
    }
}

function toFilterMode(filter: number): GPUFilterMode {
    switch (filter) {
        case WebGL2RenderingContext.NEAREST:
        case WebGL2RenderingContext.NEAREST_MIPMAP_NEAREST:
        case WebGL2RenderingContext.LINEAR_MIPMAP_NEAREST: return "nearest"
        default: return "linear"
    }
}

function toMipmapMode(filter: number): GPUMipmapFilterMode {
    switch (filter) {
        case WebGL2RenderingContext.NEAREST:
        case WebGL2RenderingContext.NEAREST_MIPMAP_NEAREST:
        case WebGL2RenderingContext.NEAREST_MIPMAP_LINEAR: return "nearest"
        default: return "nearest"
    }
}

function toAddressMode(wrap: number): GPUAddressMode {
    switch (wrap) {
        case WebGL2RenderingContext.CLAMP_TO_EDGE: return "clamp-to-edge"
        case WebGL2RenderingContext.MIRRORED_REPEAT: return "mirror-repeat"
        default: return "repeat"
    }
}

function toIndexFormat(componentType: scm.ScalarType): GPUIndexFormat {
    switch (componentType) {
        case WebGL2RenderingContext.UNSIGNED_INT: return "uint32"
        case WebGL2RenderingContext.UNSIGNED_SHORT:
        case WebGL2RenderingContext.UNSIGNED_BYTE: return "uint16"
        default: return failure("Unsupported accessor type!") 
    }
}

function toTopology(primitiveMode: scm.PrimitiveMode): GPUPrimitiveTopology {
    switch (primitiveMode) {
        case WebGL2RenderingContext.TRIANGLES: return "triangle-list"
        case WebGL2RenderingContext.TRIANGLE_STRIP: return "triangle-strip"
        case WebGL2RenderingContext.LINES: return "line-list"
        case WebGL2RenderingContext.LINE_STRIP: return "line-strip"
        case WebGL2RenderingContext.POINTS: return "point-list"
        default: return failure("Unsupported primitive mode!")
    }
}

function computeIfAbsent<K, V, T extends V>(map: Map<K, V>, key: K, computer: (key: K) => T) {
    let result = map.get(key);
    if (result === undefined) {
        result = computer(key);
        map.set(key, result);
    }
    return result;
}

function digest(bufferLayouts: GPUVertexBufferLayout[], primitiveState: GPUPrimitiveState): string {
    return [...bufferLayouts]
        .map(l => ({
            ...l, 
            attributes: [...l.attributes].sort((a1, a2) => a1.shaderLocation - a2.shaderLocation)
        }))
        .sort((l1, l2) => l1.attributes[0].shaderLocation - l2.attributes[0].shaderLocation)
        .reduce((s, l, i) => s + (i > 0 ? "|" : "") + digestLayout(l), "[") + "]"
        +
        `[${primitiveState.topology ?? ""}|${primitiveState.stripIndexFormat ?? ""}|${primitiveState.cullMode ?? ""}|]`
}

function digestLayout(l: GPUVertexBufferLayout) {
    return "{" + l.arrayStride + ":" + [...l.attributes].reduce((s, a, i) => s + (i > 0 ? "|" : "") + digestAttribute(a), "[") + "]}"
}

function digestAttribute(a: GPUVertexAttribute) {
    return "{" + a.shaderLocation + ":" + a.offset + ":" + a.format + "}"
}
