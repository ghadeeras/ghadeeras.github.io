import { isIdentity, mat3, mat4, quat, vec3, vec4 } from "aether";
import * as aetherX from '../../utils/aether.js';
import { StaticCamera, StaticLens, StaticRaster } from "../camera.js";
import { MutablePose, StaticPose } from "../pose.js";
import { Direction, Matrix, Position } from "../space.js";
import * as utils from '../utils.js';
import { fetchModel } from "./imp.exp.js";
export class Model {
    constructor(model, buffers, images) {
        this.buffers = buffers;
        enrichBufferViews(model);
        this.bufferViews = model.bufferViews.map((bufferView, i) => new BufferView(bufferView, i, buffers, model.accessors));
        this.accessors = model.accessors.map((accessor, i) => new Accessor(accessor, i, this.bufferViews));
        this.images = images.map(i => ({ image: i, linear: false }));
        this.samplers = [...(model.samplers ?? []), {}].map((s, i) => new Sampler(s, i));
        this.textures = (model.textures ?? []).map((t, i) => new Texture(t, i, this.samplers, this.images));
        const materials = model.materials === undefined || model.materials.length === 0 ? [{}] : model.materials;
        this.materials = materials.map((material, i) => new Material(material, i, this.textures));
        for (const m of this.materials) {
            if (m.metallicRoughnessTexture !== null) {
                m.metallicRoughnessTexture.texture.source.linear = true;
            }
            if (m.occlusionTexture !== null) {
                m.occlusionTexture.texture.source.linear = true;
            }
            if (m.normalTexture !== null) {
                m.normalTexture.texture.source.linear = true;
            }
        }
        this.meshes = model.meshes.map((mesh, i) => new Mesh(mesh, i, this.accessors, this.materials));
        this.cameras = (model.cameras ?? []).map(camera => newCamera(camera));
        const nodes = model.nodes.map((node, i) => utils.lazily(() => new Node(node, i, this.meshes, this.cameras, nodes)));
        this.nodes = nodes.map(node => node());
        this.scenes = model.scenes.map((scene, i) => new Scene(scene, i, this.nodes));
        this.scene = this.scenes[model.scene ?? 0];
    }
    static async fetch(modelUri) {
        const { model, buffers, images } = await fetchModel(modelUri);
        return new Model(model, buffers, images);
    }
}
class IdentifiableObject {
    constructor(key) {
        this.key = key;
    }
}
export class Scene extends IdentifiableObject {
    constructor(scene, i, nodes) {
        super(`scene#${i}`);
        this.nodes = [];
        for (const node of scene.nodes) {
            this.nodes.push(nodes[node]);
        }
        const ranges = this.nodes.map(node => node.range);
        const range = aetherX.union(ranges);
        this.range = aetherX.isOpen(range) ? [[-1, -1, -1], [1, 1, 1]] : range;
        this.cameras = collectSceneCameras(this);
        this.cameras.push(defaultCamera(this.range));
        this.centeringMatrix = centeringMatrix(range);
    }
}
export class Node extends IdentifiableObject {
    constructor(node, i, meshes, cameras, nodes) {
        super(`node#${i}`);
        this.pose = new MutablePose(matrixOf(node));
        this.isIdentityMatrix = isIdentity(this.pose.varMatrix.value.mat4);
        this.cameras = node.camera !== undefined ? [cameras[node.camera]] : [];
        this.meshes = node.mesh !== undefined ? [meshes[node.mesh]] : [];
        this.children = node.children !== undefined ? node.children.map(child => nodes[child]()) : [];
        this.range = aetherX.applyMatrixToRange(this.pose.varMatrix.value.mat4, aetherX.union([
            aetherX.union(this.meshes.map(mesh => mesh.range)),
            aetherX.union(this.children.map(child => child.range))
        ]));
    }
}
export class Texture extends IdentifiableObject {
    constructor(texture, i, samplers, images) {
        super(`texture#${i}`);
        this.sampler = samplers[texture.sampler ?? samplers.length - 1];
        this.source = images[texture.source];
    }
}
export class Sampler extends IdentifiableObject {
    constructor(sampler, i) {
        super(`sampler#${i}`);
        this.magFilter = sampler.magFilter ?? WebGL2RenderingContext.LINEAR;
        this.minFilter = sampler.minFilter ?? WebGL2RenderingContext.LINEAR;
        this.wrapS = sampler.wrapS ?? WebGL2RenderingContext.REPEAT;
        this.wrapT = sampler.wrapT ?? WebGL2RenderingContext.REPEAT;
    }
}
export class Mesh extends IdentifiableObject {
    constructor(mesh, i, accessors, materials) {
        super(`mesh#${i}`);
        this.primitives = mesh.primitives.map((primitive, p) => new Primitive(primitive, i, p, accessors, materials));
        this.range = aetherX.union(this.primitives.map(p => p.range));
    }
}
export class Primitive extends IdentifiableObject {
    constructor(primitive, meshIndex, index, accessors, materials) {
        super(`primitive#${meshIndex}_${index}`);
        this.meshIndex = meshIndex;
        this.index = index;
        this.mode = primitive.mode ?? WebGL2RenderingContext.TRIANGLES;
        this.indices = primitive.indices !== undefined ? accessors[primitive.indices] : null;
        this.count = this.indices !== null ? this.indices.count : Number.MAX_SAFE_INTEGER;
        this.attributes = {};
        for (const key of Object.keys(primitive.attributes)) {
            const accessor = accessors[primitive.attributes[key]];
            this.attributes[key] = accessor;
            if (this.indices === null && accessor.count < this.count) {
                this.count = accessor.count;
            }
        }
        const position = this.attributes["POSITION"];
        this.material = materials[primitive.material !== undefined ? primitive.material : 0];
        this.range = position.range;
    }
}
export class Accessor extends IdentifiableObject {
    constructor(accessor, i, bufferViews) {
        super(`accessor#${i}`);
        this.bufferView = bufferViews[accessor.bufferView ?? utils.failure("Using zero buffers not supported yet!")];
        this.byteOffset = accessor.byteOffset ?? 0;
        this.componentType = accessor.componentType;
        this.normalized = accessor.normalized ?? false;
        this.count = accessor.count;
        this.type = accessor.type;
        this.range = [
            accessor.min !== undefined ? vec3.from(accessor.min) : aetherX.maxVecEver(),
            accessor.max !== undefined ? vec3.from(accessor.max) : aetherX.minVecEver()
        ];
    }
}
export class BufferView extends IdentifiableObject {
    constructor(bufferView, i, buffers, accessors) {
        super(`bufferView#${i}`);
        const references = accessors.filter(accessor => accessor.bufferView === i);
        const offsets = references.map(r => r.byteOffset ?? 0);
        this.index = bufferView.target == WebGL2RenderingContext.ELEMENT_ARRAY_BUFFER;
        this.interleaved = offsets.length === 0 || !this.index && offsets.every(o => o === offsets[0]);
        this.buffer = buffers[bufferView.buffer];
        this.byteLength = bufferView.byteLength;
        this.byteOffset = bufferView.byteOffset ?? 0;
        this.byteStride = bufferView.byteStride ?? (this.interleaved ?
            references
                .map(accessor => sizeOf(accessor))
                .reduce((s1, s2) => s1 + s2, 0) :
            sizeOf(references[0]));
    }
}
export class Material extends IdentifiableObject {
    constructor(material, index, textures) {
        super(`material${index}`);
        this.index = index;
        const pbr = material.pbrMetallicRoughness ?? {};
        this.baseColorFactor = pbr.baseColorFactor ?? vec4.fromScalar(1);
        this.baseColorTexture = pbr.baseColorTexture !== undefined ? new TextureInfo(pbr.baseColorTexture.texCoord ?? 0, textures[pbr.baseColorTexture.index]) : null;
        this.metallicFactor = pbr.metallicFactor ?? 1.0;
        this.roughnessFactor = pbr.roughnessFactor ?? 1.0;
        this.metallicRoughnessTexture = pbr.metallicRoughnessTexture !== undefined ? new TextureInfo(pbr.metallicRoughnessTexture.texCoord ?? 0, textures[pbr.metallicRoughnessTexture.index]) : null;
        this.emissiveFactor = material.emissiveFactor ?? vec3.fromScalar(0);
        this.emissiveTexture = material.emissiveTexture !== undefined ? new TextureInfo(material.emissiveTexture.texCoord ?? 0, textures[material.emissiveTexture.index]) : null;
        this.occlusionTexture = material.occlusionTexture !== undefined ? new TextureInfo(material.occlusionTexture.texCoord ?? 0, textures[material.occlusionTexture.index]) : null;
        this.normalTexture = material.normalTexture !== undefined ? new TextureInfo(material.normalTexture.texCoord ?? 0, textures[material.normalTexture.index]) : null;
        this.alphaMode = material.alphaMode ?? "OPAQUE";
        this.alphaCutoff = material.alphaCutoff ?? 0.5;
        this.doubleSided = material.doubleSided ?? false;
    }
}
export class TextureInfo {
    constructor(texCoord, texture) {
        this.texCoord = texCoord;
        this.texture = texture;
    }
}
function centeringMatrix(range) {
    const [from, to] = range;
    const max = Math.max(...vec3.map(vec3.sub(to, from), Math.abs));
    const s = 2 / max;
    const center = vec3.mix(0.5, from, to);
    return new Matrix(mat4.affine(mat3.scaling(s, s, s), vec3.scale(center, -s)));
}
function newCamera(camera, pose = {
    position: Position.of(2, 2, 2),
    target: Position.of(0, 0, 0),
    upDirection: Direction.of(0, 1, 0),
    scaling: 1,
}) {
    return new StaticCamera(new StaticPose(pose), new StaticLens(camera.type === "perspective" ? {
        focalLength: 1.0 / Math.tan(0.5 * camera.perspective.yfov),
        // aspectRatio: camera.perspective.aspectRatio,
        depthRange: [camera.perspective.zfar ?? Number.POSITIVE_INFINITY, camera.perspective.znear]
    } : {
        focalLength: Math.min(camera.orthographic.xmag, camera.orthographic.ymag),
        // aspectRatio: camera.orthographic.xmag / camera.orthographic.ymag,
        depthRange: [camera.orthographic.zfar, camera.orthographic.znear]
    }), new StaticRaster({ x: 0, y: 0, width: 1024, height: 1024 }));
}
export function defaultCamera(range = [[-1, -1, -1], [1, 1, 1]]) {
    const [from, to] = range;
    const max = Math.max(...vec3.map(vec3.sub(to, from), Math.abs));
    const target = Position.of(...vec3.mix(0.5, from, to));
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
    });
}
function sizeOf(accessor) {
    return elementSize(accessor.type) * componentSize(accessor.componentType);
}
function elementSize(type) {
    switch (type) {
        case "SCALAR": return 1;
        case "VEC2": return 2;
        case "VEC3": return 3;
        case "VEC4": return 4;
        case "MAT2": return 4;
        case "MAT3": return 9;
        case "MAT4": return 16;
        default: return utils.failure(`Unrecognized element type: ${type}`);
    }
}
function componentSize(componentType) {
    switch (componentType) {
        case WebGL2RenderingContext.BYTE:
        case WebGL2RenderingContext.UNSIGNED_BYTE: return 1;
        case WebGL2RenderingContext.SHORT:
        case WebGL2RenderingContext.UNSIGNED_SHORT: return 2;
        case WebGL2RenderingContext.INT:
        case WebGL2RenderingContext.UNSIGNED_INT:
        case WebGL2RenderingContext.FLOAT: return 4;
        default: return utils.failure(`Unrecognized scalar type: ${componentType}`);
    }
}
function collectSceneCameras(scene) {
    const cameras = [];
    for (const node of scene.nodes) {
        collectNodeCameras(node, Matrix.identity(), cameras);
    }
    return cameras;
}
function collectNodeCameras(node, parentMatrix, cameras) {
    const matrix = node.isIdentityMatrix ? parentMatrix : parentMatrix.mul(node.pose.varMatrix.value);
    for (const camera of node.cameras) {
        cameras.push(StaticCamera.create(matrix.inverse.orthogonal, camera.projection, camera.viewport));
    }
    for (const child of node.children) {
        collectNodeCameras(child, matrix, cameras);
    }
}
function matrixOf(node) {
    let matrix = node.matrix !== undefined ?
        Matrix.from(node.matrix) :
        Matrix.identity();
    matrix = node.translation !== undefined ?
        matrix.mul(Matrix.translation(...node.translation)) :
        matrix;
    matrix = node.rotation !== undefined ?
        matrix.mul(new Matrix(quat.toMat4(node.rotation))) :
        matrix;
    matrix = node.scale !== undefined ?
        matrix.mul(Matrix.scaling(...node.scale)) :
        matrix;
    return { modelMatrix: matrix, targetDistance: 1 };
}
function enrichBufferViews(model) {
    for (const mesh of model.meshes) {
        for (const primitive of mesh.primitives) {
            if (primitive.indices !== undefined) {
                const accessor = model.accessors[primitive.indices];
                if (accessor.bufferView === undefined) {
                    continue;
                }
                const bufferView = model.bufferViews[accessor.bufferView];
                bufferView.target = WebGL2RenderingContext.ELEMENT_ARRAY_BUFFER;
                if (bufferView.byteStride === undefined && accessor.componentType == WebGL2RenderingContext.UNSIGNED_BYTE) {
                    bufferView.byteStride = 1;
                }
            }
        }
    }
}
//# sourceMappingURL=model.js.map