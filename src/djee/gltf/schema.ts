import type { Quat, Vec3, Vec4 } from "aether"

export type Model = {

    asset: {
        version: "2.0"
    }

    scene?: number

    scenes: Scene[]

    nodes: Node[]

    cameras?: Camera[]

    meshes: Mesh[]

    buffers: BufferRef[]

    bufferViews: BufferView[]

    accessors: Accessor[]

    materials?: Material[]

    textures?: Texture[]

    samplers?: Sampler[]

    images?: Image[]

}

export type Scene = {

    nodes: number[]

}

export type Node = {

    camera?: number
    
    mesh?: number

    children?: number[]

    matrix?: number[]

    translation?: Vec3

    rotation?: Quat

    scale?: Vec3

}

export type BufferRef = {

    uri?: string

    byteLength: number

}

export type BufferView = {
    
    buffer: number;

    byteLength: number;

    byteOffset?: number;

    byteStride?: number
    
    target?: WebGL2RenderingContext["ARRAY_BUFFER" | "ELEMENT_ARRAY_BUFFER"]
    
}

export type Accessor = {

    bufferView?: number

    byteOffset?: number

    componentType: ScalarType

    normalized?: boolean

    count: number

    type: ElementType,

    min?: number[],

    max?: number[]

}

export type Texture = {

    sampler?: number

    source: number

}

export type Sampler = {

    magFilter?: number

    minFilter?: number

    wrapS?: number

    wrapT?: number

}

export type Image = 
    | { bufferView: number, mimeType: "image/jpeg" | "image/png"} 
    | { uri: string }

export type Camera = PerspectiveCamera | OrthographicCamera
export type PerspectiveCamera = {
    type: "perspective",
    perspective: {
        aspectRatio?: number,
        yfov: number,
        zfar?: number,
        znear: number,
    }
}
export type OrthographicCamera = {
    type: "orthographic",
    orthographic: {
        xmag: number,
        ymag: number,
        zfar: number,
        znear: number,
    }
}

export type Mesh = {

    primitives: MeshPrimitive[]

}

export type MeshPrimitive = {

    mode?: PrimitiveMode
    
    indices?: number

    material?: number

    attributes: {
        [attributeName: string]: number
    }

}

export type Material = {
        pbrMetallicRoughness?: {
            baseColorFactor?: Vec4,
            baseColorTexture?: TextureInfo,
            metallicFactor?: number,
            roughnessFactor?: number,
            metallicRoughnessTexture?: TextureInfo,
        },
        normalTexture?: TextureInfo,
        occlusionTexture?: TextureInfo,
        emissiveTexture?: TextureInfo,
        emissiveFactor?: Vec3,
        alphaMode?: "OPAQUE" | "MASK" | "BLEND",
        alphaCutoff?: number,
        doubleSided?: boolean
}

export type TextureInfo = {
    index: number,
    texCoord?: number
}

export type PrimitiveMode = WebGL2RenderingContext[
    "POINTS" | 
    "LINES" | 
    "LINE_LOOP" | 
    "LINE_STRIP" | 
    "TRIANGLES" | 
    "TRIANGLE_STRIP" | 
    "TRIANGLE_FAN"
]

export type ScalarType = WebGL2RenderingContext[
    "BYTE" | 
    "UNSIGNED_BYTE" | 
    "SHORT" | 
    "UNSIGNED_SHORT" | 
    "INT" | 
    "UNSIGNED_INT" | 
    "FLOAT"
]

export type ElementType = "SCALAR" | "VEC2" | "VEC3" | "VEC4" | "MAT2" | "MAT3" | "MAT4"
