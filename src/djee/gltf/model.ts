import type { Vec3, Vec4 } from "aether"
import { isIdentity, mat3, mat4, quat, vec3, vec4 } from "aether"
import * as aetherX from '../../utils/aether.js'
import { StaticCamera, StaticLens, StaticRaster } from "../camera.js"
import { MutablePose, PoseDescriptor, PoseMatrix, StaticPose } from "../pose.js"
import { Direction, Matrix, Position } from "../space.js"
import * as utils from '../utils.js'
import { fetchModel } from "./imp.exp.js"
import * as scm from './schema.js'

export class Model {

    readonly scene: Scene
    readonly scenes: Scene[]
    readonly nodes: Node[]
    readonly cameras: StaticCamera[]
    readonly meshes: Mesh[]
    readonly accessors: Accessor[]
    readonly materials: Material[]
    readonly bufferViews: BufferView[]
    readonly samplers: Sampler[]
    readonly textures: Texture[]
    readonly images: TextureImage[]

    constructor(model: scm.Model, readonly buffers: ArrayBuffer[], images: ImageBitmap[]) {
        enrichBufferViews(model)

        this.bufferViews = model.bufferViews.map((bufferView, i) => new BufferView(bufferView, i, buffers, model.accessors))
        this.accessors = model.accessors.map((accessor, i) => new Accessor(accessor, i, this.bufferViews))

        this.images = images.map(i => ({ image: i, linear: false }))
        this.samplers = [...(model.samplers ?? []), {}].map((s, i) => new Sampler(s, i))
        this.textures = (model.textures ?? []).map((t, i) => new Texture(t, i, this.samplers, this.images))

        const materials = model.materials === undefined || model.materials.length === 0 ? [{}] : model.materials
        this.materials = materials.map((material, i) => new Material(material, i, this.textures))

        for (const m of this.materials) {
            if (m.metallicRoughnessTexture !== null) {
                m.metallicRoughnessTexture.texture.source.linear = true
            }
            if (m.occlusionTexture !== null) {
                m.occlusionTexture.texture.source.linear = true
            }
            if (m.normalTexture !== null) {
                m.normalTexture.texture.source.linear = true
            }
        }

        this.meshes = model.meshes.map((mesh, i) => new Mesh(mesh, i, this.accessors, this.materials))
        
        this.cameras = (model.cameras ?? []).map(camera => newCamera(camera))
        const nodes: utils.Supplier<Node>[] = model.nodes.map((node, i) => 
            utils.lazily(() => new Node(node, i, this.meshes, this.cameras, nodes))
        )
        
        this.nodes = nodes.map(node => node())
        this.scenes = model.scenes.map((scene, i) => new Scene(scene, i, this.nodes))
        this.scene = this.scenes[model.scene ?? 0]
    }

    static async fetch(modelUri: string) {
        const { model, buffers, images } = await fetchModel(modelUri)
        return new Model(model, buffers, images)
    }

}

export interface Identifiable {

    readonly key: string

}

class IdentifiableObject implements Identifiable {

    constructor(readonly key: string) {
    }

} 

export class Scene extends IdentifiableObject {

    readonly nodes: Node[] = []
    readonly range: aetherX.Range3D
    readonly cameras: StaticCamera[]
    readonly centeringMatrix: Matrix

    constructor(scene: scm.Scene, i: number, nodes: Node[]) {
        super(`scene#${i}`)
        for (const node of scene.nodes) {
            this.nodes.push(nodes[node])
        }
        const ranges = this.nodes.map(node => node.range);
        const range = aetherX.union(ranges);
        this.range = aetherX.isOpen(range) ? [[-1, -1, -1], [1, 1, 1]] : range
        this.cameras = collectSceneCameras(this)
        this.cameras.push(defaultCamera(this.range))
        this.centeringMatrix = centeringMatrix(range)
    }

}

export class Node extends IdentifiableObject {

    readonly cameras: [StaticCamera] | []
    readonly meshes: [Mesh] | []
    readonly children: Node[]
    readonly pose: MutablePose
    readonly isIdentityMatrix: boolean
    readonly range: aetherX.Range3D

    constructor(node: scm.Node, i: number, meshes: Mesh[], cameras: StaticCamera[], nodes: utils.Supplier<Node>[]) {
        super(`node#${i}`)
        this.pose = new MutablePose(matrixOf(node))
        this.isIdentityMatrix = isIdentity(this.pose.varMatrix.value.mat4)
        this.cameras = node.camera !== undefined ? [cameras[node.camera]] : []
        this.meshes = node.mesh !== undefined ? [meshes[node.mesh]] : []
        this.children = node.children !== undefined ? node.children.map(child => nodes[child]()) : []
        this.range = aetherX.applyMatrixToRange(this.pose.varMatrix.value.mat4, aetherX.union([
            aetherX.union(this.meshes.map(mesh => mesh.range)), 
            aetherX.union(this.children.map(child => child.range))
        ]))
    }

}

export class Texture extends IdentifiableObject {

    readonly sampler: Sampler
    readonly source: TextureImage

    constructor(texture: scm.Texture, i: number, samplers: Sampler[], images: TextureImage[]) {
        super(`texture#${i}`)
        this.sampler = samplers[texture.sampler ?? samplers.length - 1]
        this.source = images[texture.source]
    }

}

export class Sampler extends IdentifiableObject {

    readonly magFilter: number
    readonly minFilter: number
    readonly wrapS: number
    readonly wrapT: number

    constructor(sampler: scm.Sampler, i: number) {
        super(`sampler#${i}`)
        this.magFilter = sampler.magFilter ?? WebGL2RenderingContext.LINEAR
        this.minFilter = sampler.minFilter ?? WebGL2RenderingContext.LINEAR
        this.wrapS     = sampler.wrapS     ?? WebGL2RenderingContext.REPEAT
        this.wrapT     = sampler.wrapT     ?? WebGL2RenderingContext.REPEAT
    }

}

export type TextureImage = {
    image: ImageBitmap,
    linear: boolean
}

export class Mesh extends IdentifiableObject {

    readonly primitives: Primitive[]
    readonly range: aetherX.Range3D

    constructor(mesh: scm.Mesh, i: number, accessors: Accessor[], materials: Material[]) {
        super(`mesh#${i}`)
        this.primitives = mesh.primitives.map((primitive, p) => new Primitive(primitive, i, p, accessors, materials))
        this.range = aetherX.union(this.primitives.map(p => p.range))
    }

}

export class Primitive extends IdentifiableObject {

    readonly mode: scm.PrimitiveMode
    readonly indices: Accessor | null
    readonly count: number;
    readonly attributes: {
        [attributeName: string]: Accessor
    }
    readonly material: Material
    readonly range: aetherX.Range3D

    constructor(primitive: scm.MeshPrimitive, readonly meshIndex: number, readonly index: number, accessors: Accessor[], materials: Material[]) {
        super(`primitive#${meshIndex}_${index}`)
        this.mode = primitive.mode ?? WebGL2RenderingContext.TRIANGLES
        this.indices = primitive.indices !== undefined ? accessors[primitive.indices] : null
        this.count = this.indices !== null ? this.indices.count : Number.MAX_SAFE_INTEGER
        this.attributes = {}
        for (const key of Object.keys(primitive.attributes)) {
            const accessor = accessors[primitive.attributes[key]]
            this.attributes[key] = accessor
            if (this.indices === null && accessor.count < this.count) {
                this.count = accessor.count
            }
        }
        const position = this.attributes["POSITION"]
        this.material = materials[primitive.material !== undefined ? primitive.material: 0]
        this.range = position.range
    }

}

export class Accessor extends IdentifiableObject {

    readonly bufferView: BufferView
    readonly byteOffset: number
    readonly componentType: scm.ScalarType
    readonly normalized: boolean
    readonly count: number
    readonly type: scm.ElementType
    readonly range: aetherX.Range3D

    constructor(accessor: scm.Accessor, i: number, bufferViews: BufferView[]) {
        super(`accessor#${i}`)
        this.bufferView = bufferViews[accessor.bufferView ?? utils.failure<number>("Using zero buffers not supported yet!")]
        this.byteOffset = accessor.byteOffset ?? 0
        this.componentType = accessor.componentType
        this.normalized = accessor.normalized ?? false
        this.count = accessor.count
        this.type = accessor.type
        this.range = [
            accessor.min !== undefined ? vec3.from(accessor.min) : aetherX.maxVecEver(), 
            accessor.max !== undefined ? vec3.from(accessor.max) : aetherX.minVecEver()
        ] 
    }

}

export class BufferView extends IdentifiableObject {

    readonly buffer: ArrayBuffer
    readonly byteLength: number
    readonly byteOffset: number
    readonly byteStride: number
    readonly index: boolean
    readonly interleaved: boolean

    constructor(bufferView: scm.BufferView, i: number, buffers: ArrayBuffer[], accessors: scm.Accessor[]) {
        super(`bufferView#${i}`)
        const references = accessors.filter(accessor => accessor.bufferView === i)
        const offsets = references.map(r => r.byteOffset ?? 0)
        this.index = bufferView.target == WebGL2RenderingContext.ELEMENT_ARRAY_BUFFER
        this.interleaved = offsets.length === 0 || !this.index && offsets.every(o => o === offsets[0])
        this.buffer = buffers[bufferView.buffer]
        this.byteLength = bufferView.byteLength
        this.byteOffset = bufferView.byteOffset ?? 0
        this.byteStride = bufferView.byteStride ?? (this.interleaved ?
            references
                .map(accessor => sizeOf(accessor))
                .reduce((s1, s2) => s1 + s2, 0) :
            sizeOf(references[0])
        )
    }

}

export class Material extends IdentifiableObject {
    
    readonly baseColorFactor: Vec4
    readonly baseColorTexture: TextureInfo | null
    readonly metallicFactor: number
    readonly roughnessFactor: number
    readonly metallicRoughnessTexture: TextureInfo | null
    readonly emissiveFactor: Vec3
    readonly emissiveTexture: TextureInfo | null
    readonly occlusionTexture: TextureInfo | null
    readonly normalTexture: TextureInfo | null
    readonly alphaMode: "OPAQUE" | "MASK" | "BLEND"
    readonly alphaCutoff: number
    readonly doubleSided: boolean

    constructor(material: scm.Material, readonly index: number, textures: Texture[]) {
        super(`material${index}`)
        const pbr = material.pbrMetallicRoughness ?? {}
        this.baseColorFactor = pbr.baseColorFactor ?? vec4.fromScalar(1)
        this.baseColorTexture = pbr.baseColorTexture !== undefined ? new TextureInfo(pbr.baseColorTexture.texCoord ?? 0, textures[pbr.baseColorTexture.index]) : null
        this.metallicFactor = pbr.metallicFactor ?? 1.0
        this.roughnessFactor = pbr.roughnessFactor ?? 1.0
        this.metallicRoughnessTexture = pbr.metallicRoughnessTexture !== undefined ? new TextureInfo(pbr.metallicRoughnessTexture.texCoord ?? 0, textures[pbr.metallicRoughnessTexture.index]) : null
        this.emissiveFactor = material.emissiveFactor ?? vec3.fromScalar(0)
        this.emissiveTexture = material.emissiveTexture !== undefined ? new TextureInfo(material.emissiveTexture.texCoord ?? 0, textures[material.emissiveTexture.index]) : null
        this.occlusionTexture = material.occlusionTexture !== undefined ? new TextureInfo(material.occlusionTexture.texCoord ?? 0, textures[material.occlusionTexture.index]) : null
        this.normalTexture = material.normalTexture !== undefined ? new TextureInfo(material.normalTexture.texCoord ?? 0, textures[material.normalTexture.index]) : null
        this.alphaMode = material.alphaMode ?? "OPAQUE"
        this.alphaCutoff = material.alphaCutoff ?? 0.5
        this.doubleSided = material.doubleSided ?? false
    }

}

export class TextureInfo {

    constructor(readonly texCoord: number, readonly texture: Texture) {}

}

function centeringMatrix(range: aetherX.Range3D) {
    const [from, to] = range
    const max = Math.max(...vec3.map(vec3.sub(to, from), Math.abs))
    const s = 2 / max
    const center = vec3.mix(0.5, from, to)
    return new Matrix(mat4.affine(mat3.scaling(s, s, s), vec3.scale(center, -s)))
}

function newCamera(
    camera: scm.Camera, 
    pose: PoseDescriptor | PoseMatrix = {
        position: Position.of(2, 2, 2),
        target: Position.of(0, 0, 0),
        upDirection: Direction.of(0, 1, 0),
        scaling: 1,
    }
): StaticCamera {
    return new StaticCamera(
        new StaticPose(pose),
        new StaticLens(camera.type === "perspective" ? {
            focalLength: 1.0 / Math.tan(0.5 * camera.perspective.yfov),
            // aspectRatio: camera.perspective.aspectRatio,
            depthRange: [camera.perspective.zfar ?? Number.POSITIVE_INFINITY, camera.perspective.znear]
        } : {
            focalLength: Math.min(camera.orthographic.xmag, camera.orthographic.ymag),
            // aspectRatio: camera.orthographic.xmag / camera.orthographic.ymag,
            depthRange: [camera.orthographic.zfar, camera.orthographic.znear]
        }),
        new StaticRaster({ x: 0, y: 0, width: 1024, height: 1024 })
    )
}

export function defaultCamera(range: aetherX.Range3D = [[-1, -1, -1], [1, 1, 1]]): StaticCamera {
    const [from, to] = range
    const max = Math.max(...vec3.map(vec3.sub(to, from), Math.abs))
    const target = Position.of(...vec3.mix(0.5, from, to))
    return newCamera({ 
        type: "perspective", 
        perspective: {
            yfov: 2 * Math.atan(0.5),
            znear: max / 2
        }
    }, {
        target,
        position: target.plus(Direction.of(max, max, max)),
        upDirection: Direction.of(0, 1, 0),
        scaling: 1,
    })
}

function sizeOf(accessor: scm.Accessor): number {
    return elementSize(accessor.type) * componentSize(accessor.componentType)
}

function elementSize(type: scm.ElementType): number {
    switch (type) {
        case "SCALAR": return 1
        case "VEC2": return 2
        case "VEC3": return 3
        case "VEC4": return 4
        case "MAT2": return 4
        case "MAT3": return 9
        case "MAT4": return 16
        default: return utils.failure(`Unrecognized element type: ${type}`)
    }
}

function componentSize(componentType: scm.ScalarType): number {
    switch (componentType) {
        case WebGL2RenderingContext.BYTE: 
        case WebGL2RenderingContext.UNSIGNED_BYTE: return 1 
        case WebGL2RenderingContext.SHORT:  
        case WebGL2RenderingContext.UNSIGNED_SHORT: return 2 
        case WebGL2RenderingContext.INT:
        case WebGL2RenderingContext.UNSIGNED_INT: 
        case WebGL2RenderingContext.FLOAT: return 4
        default: return utils.failure(`Unrecognized scalar type: ${componentType}`)
    }
}

function collectSceneCameras(scene: Scene): StaticCamera[] {
    const cameras: StaticCamera[] = []
    for (const node of scene.nodes) {
        collectNodeCameras(node, Matrix.identity(), cameras)
    }
    return cameras
}

function collectNodeCameras(node: Node, parentMatrix: Matrix, cameras: StaticCamera[]) {
    const matrix = node.isIdentityMatrix ? parentMatrix : parentMatrix.mul(node.pose.varMatrix.value)
    for (const camera of node.cameras) {
        cameras.push(StaticCamera.create(matrix.inverse.orthogonal, camera.projection, camera.viewport))
    }
    for (const child of node.children) {
        collectNodeCameras(child, matrix, cameras)
    }
}

function matrixOf(node: scm.Node): PoseMatrix {
    let matrix = node.matrix !== undefined ?
        Matrix.from(node.matrix) :
        Matrix.identity()
    matrix = node.translation !== undefined ?
        matrix.mul(Matrix.translation(...node.translation)) :
        matrix
    matrix = node.rotation !== undefined ?
        matrix.mul(new Matrix(quat.toMat4(node.rotation))) :
        matrix
    matrix = node.scale !== undefined ?
        matrix.mul(Matrix.scaling(...node.scale)) :
        matrix
    return { modelMatrix: matrix, targetDistance: 1 }
}

function enrichBufferViews(model: scm.Model) {
    for (const mesh of model.meshes) {
        for (const primitive of mesh.primitives) {
            if (primitive.indices !== undefined) {
                const accessor = model.accessors[primitive.indices]
                if (accessor.bufferView === undefined) {
                    continue
                }
                const bufferView = model.bufferViews[accessor.bufferView]
                bufferView.target = WebGL2RenderingContext.ELEMENT_ARRAY_BUFFER
                if (bufferView.byteStride === undefined && accessor.componentType == WebGL2RenderingContext.UNSIGNED_BYTE) {
                    bufferView.byteStride = 1
                }
            }
        }
    }
}
