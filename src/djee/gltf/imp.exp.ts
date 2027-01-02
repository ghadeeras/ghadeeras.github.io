import type { Vec3 } from "aether"
import { vec3 } from "aether"
import { failure } from "../utils.js"
import * as scm from "./schema.js"

/* -------------------------------- IMPORT -------------------------------- */

export async function fetchModel(modelUri: string) {
    const url = new URL(modelUri)
    const response = await fetch(url, { mode: "cors" })
    if (!response.ok) {
        throw new Error("Failed to fetch file: " + url.pathname)
    }
    const [model, binaryData] = await loadModel(response)
    const buffers = await fetchBuffers(model.buffers, modelUri, binaryData)
    const images = await fetchImages(model, model.bufferViews, buffers, modelUri)
    return { model, buffers, images }
}

async function loadModel(response: Response): Promise<[scm.Model, ArrayBuffer | undefined]> {
    const bytes = await response.bytes()
    try {
        return parseModel(bytes)
    } catch (error1) {
        try {
            const textDecoder = new TextDecoder()
            return [JSON.parse(textDecoder.decode(bytes)) as scm.Model, undefined]
        } catch (error2) {
            console.error(error1)
            console.error(error2)
            throw new Error("Invalid or corrupt file!")
        }
    }
}

async function fetchBuffers(bufferRefs: scm.BufferRef[], baseUri: string, binaryData?: ArrayBuffer): Promise<ArrayBuffer[]> {
    const buffers: ArrayBuffer[] = new Array<ArrayBuffer>(bufferRefs.length)
    for (let i = 0; i < buffers.length; i++) {
        buffers[i] = await fetchBuffer(bufferRefs[i], baseUri, binaryData)
    }
    return buffers
}

async function fetchBuffer(bufferRef: scm.BufferRef, baseUri: string, binaryData?: ArrayBuffer): Promise<ArrayBuffer> {
    if (bufferRef.uri === undefined) {
        return binaryData ?? failure("No binary data included in the glTF/GLB file") 
    }
    const url = new URL(bufferRef.uri, baseUri)
    const response = await fetch(url.href)
    const arrayBuffer = await response.arrayBuffer()
    return arrayBuffer.byteLength == bufferRef.byteLength ? 
        arrayBuffer : 
        failure(`Buffer at '${bufferRef.uri}' does not have expected length of ${bufferRef.byteLength} bytes!`)
}

async function fetchImages(model: scm.Model, bufferViews: scm.BufferView[], buffers: ArrayBuffer[], modelUri: string): Promise<ImageBitmap[]> {
    const images = model.images ?? []
    return Promise.all(images.map(i => fetchImageBitmap(i, bufferViews, buffers, modelUri)))
}

async function fetchImageBitmap(image: scm.Image, bufferViews: scm.BufferView[], buffers: ArrayBuffer[], baseUri: string): Promise<ImageBitmap> {
    try {
        if ("uri" in image) {
            const response = await fetch(new URL(image.uri, baseUri))
            return await createImageBitmap(await response.blob())
        } else {
            const view = bufferViews[image.bufferView]
            const buffer = buffers[view.buffer]
            const offset = view.byteOffset ?? 0
            const blob = new Blob([buffer.slice(offset, buffer.byteLength)], { type: image.mimeType })
            return await createImageBitmap(blob)
        }
    } catch (e) {
        console.error(e, image)
        throw e
    }
}

export function parseModel(bytes: Uint8Array<ArrayBuffer>): [scm.Model, ArrayBuffer | undefined] {
    const stream = new InputStream(bytes.buffer, bytes.byteOffset)
    const magic = stream.string(4)
    const [version, length] = stream.u32s(2)
    if (magic !== "glTF" || length !== bytes.length) {
        throw new Error("Invalid or corrupt GLB file!")
    }
    if (version !== 2) {
        throw new Error("Unsupported glTF version: " + version)
    }

    const jsonLength = stream.u32()
    const jsonType = stream.string(4)
    if (jsonType !== "JSON") {
        throw new Error("Invalid or corrupt GLB file!")
    }
    const model = JSON.parse(stream.string(jsonLength)) as scm.Model

    if (stream.availableBytes() <= 0) {
        return [model, undefined]
    }

    const binaryLength = stream.u32()
    const binaryType = stream.string(4)
    if (binaryType !== "BIN\0") {
        throw new Error("Invalid or corrupt GLB file!")
    }
    const binaryData = stream.raw(binaryLength)

    return [model, binaryData]
}

class InputStream {

    private textDecoder = new TextDecoder()

    constructor(readonly buffer: ArrayBuffer, private pointer = 0) {}

    availableBytes(): number {
        return this.buffer.byteLength - this.pointer
    }

    raw(size: number): ArrayBuffer {
        const result = this.buffer.slice(this.pointer, this.pointer + size)
        this.pointer += size
        return result
    }

    u8s(count: number): Uint8Array {
        const result = new Uint8Array(this.buffer, this.pointer, count)
        this.pointer += result.byteLength
        return result
    }

    u32s(count: number): Uint32Array {
        const result = new Uint32Array(this.buffer, this.pointer, count)
        this.pointer += result.byteLength
        return result
    }

    u32(): number {
        return this.u32s(1)[0]
    }

    string(bytesCount: number) {
        return this.textDecoder.decode(this.u8s(bytesCount))
    }

}

/* -------------------------------- EXPORT -------------------------------- */

type VerticesMap = {
    [component: number]: VerticesMap | undefined
    index?: number
}

type IndexedVertices = {
    indices: number[],
    vertices: number[],
    minPos: Vec3,
    maxPos: Vec3
}

export type ModelAndBinary = {
    model: scm.Model,
    binary: ArrayBuffer
}

export function createGlb(name: string, vertices: Float32Array): ArrayBuffer {
    return glbBundle(createModel(name, vertices))
}

export function createModel(name: string, vertices: Float32Array): ModelAndBinary {
    const indexedVertices: IndexedVertices = indexVertices(vertices)
    return {
        model: createModelJson(name, indexedVertices),
        binary: createBinaryBuffer(indexedVertices)
    }
}

export function glbBundle(modelAndBinary: ModelAndBinary): ArrayBuffer {
    const model = { ...modelAndBinary.model }
    model.buffers = model.buffers.map(b => ({ ...b })) 
    model.buffers.forEach(b => delete b.uri)

    let jsonBegin = 0
    let jsonEnd = 0
    let binBegin = 0
    let binEnd = 0
    const stream = new OutputStream()
    return stream
        .string("glTF")
        .u32(2)
        .u32(() => binEnd)
        .u32(() => jsonEnd - jsonBegin)
        .string("JSON")
        .peek(p => jsonBegin = p)
        .json(model)
        .padding("    ")
        .peek(p => jsonEnd = p)
        .u32(() => binEnd - binBegin)
        .string("BIN\0")
        .peek(p => binBegin = p)
        .raw(modelAndBinary.binary)
        .padding("\0\0\0\0")
        .peek(p => binEnd = p)
        .buffer()
}

function createModelJson(name: string, indexedVertices: IndexedVertices): scm.Model {
    const verticesCount = indexedVertices.indices.length
    const uniqueVerticesCount = indexedVertices.vertices.length / 6
    const intScalarSize = uniqueVerticesCount > 0xFFFF ? 4 : 2
    const totalIndicesSize = verticesCount * intScalarSize
    const byteStride = 6 * 4
    const totalVerticesSize = uniqueVerticesCount * byteStride
    return {
        asset: {
            version: "2.0"
        },
        scenes: [{
            nodes: [0]
        }],
        nodes: [{
            mesh: 0
        }],
        meshes: [{
            primitives: [{
                indices: 0,
                attributes: {
                    "POSITION": 1,
                    "NORMAL": 2
                }
            }]
        }],
        materials: [{
            pbrMetallicRoughness: { 
                metallicFactor: 0.5, 
                roughnessFactor: 0.5 
            },
            doubleSided: true
        }],
        accessors: [{
            type: "SCALAR",
            componentType: intScalarSize == 2 ? 
                WebGL2RenderingContext.UNSIGNED_SHORT : 
                WebGL2RenderingContext.UNSIGNED_INT,
            bufferView: 0,
            count: verticesCount
        }, {
            type: "VEC3",
            componentType: WebGL2RenderingContext.FLOAT,
            bufferView: 1,
            count: uniqueVerticesCount,
            byteOffset: 0,
            min: indexedVertices.minPos,
            max: indexedVertices.maxPos
        }, {
            type: "VEC3",
            componentType: WebGL2RenderingContext.FLOAT,
            bufferView: 1,
            count: uniqueVerticesCount,
            byteOffset: byteStride / 2
        }],
        bufferViews: [{            
            buffer: 0,
            byteOffset: 0,
            byteLength: totalIndicesSize,
        }, {
            buffer: 0,
            byteOffset: totalIndicesSize,
            byteLength: totalVerticesSize,
            byteStride: byteStride
        }],
        buffers: [{
            uri: `./${name}.bin`,
            byteLength: totalIndicesSize + totalVerticesSize
        }]
    }
}

function createBinaryBuffer(indexedVertices: IndexedVertices) {
    const uniqueVerticesCount = indexedVertices.vertices.length / 6
    const intScalarSize = uniqueVerticesCount > 0xFFFF ? 4 : 2
    const binaryBuffer = new ArrayBuffer(indexedVertices.indices.length * intScalarSize + indexedVertices.vertices.length * 4)
    const indicesView = intScalarSize == 2 
        ? new Uint16Array(binaryBuffer, 0, indexedVertices.indices.length)
        : new Uint32Array(binaryBuffer, 0, indexedVertices.indices.length)
    const verticesView = new Float32Array(binaryBuffer, indicesView.byteLength)
    indicesView.set(indexedVertices.indices)
    verticesView.set(indexedVertices.vertices)
    return binaryBuffer
}

function indexVertices(vertices: Float32Array) {
    const indexedVertices: IndexedVertices = {
        indices: [],
        vertices: [],
        minPos: [2, 2, 2],
        maxPos: [-2, -2, -2]
    }
    const map: VerticesMap = {}
    const stride = 6
    for (let i = 0; i < vertices.length; i += stride) {
        const position = vec3.from(vertices, i)
        const normal = vec3.from(vertices, i + 3)
        const nextIndex = indexedVertices.vertices.length / stride
        const index = lookUp(map, position, nextIndex)
        if (index == nextIndex) {
            const unitNormal = vec3.unit(normal)
            indexedVertices.vertices.push(...position, ...unitNormal)
            indexedVertices.minPos = vec3.min(position, indexedVertices.minPos)
            indexedVertices.maxPos = vec3.max(position, indexedVertices.maxPos)
        }
        indexedVertices.indices.push(index)
    }
    return indexedVertices
}

function lookUp(map: VerticesMap, position: Vec3, defaultIndex: number) {
    let subMap: VerticesMap = map
    for (const component of position) {
        let subSubMap = subMap[component]
        if (subSubMap === undefined) {
            subSubMap = {}
            subMap[component] = subSubMap
        }
        subMap = subSubMap
    }
    if (subMap.index === undefined) {
        subMap.index = defaultIndex
    }
    return subMap.index
}

class OutputStream {

    private textEncoder = new TextEncoder()

    private pointer = 0
    private setters: ((buffer: ArrayBuffer) => void)[] = []

    constructor() {}

    get position(): number {
        return this.pointer
    }

    placeholder(length: number, setter: (dest: Uint8Array) => void = () => {}): this {
        const pointer = this.pointer
        this.setters.push(buffer => setter(new Uint8Array(buffer, pointer, length)))
        this.pointer += length
        return this
    }

    raw(buffer: ArrayBuffer, offset = 0, length = buffer.byteLength - offset): this {
        return this.u8Array(new Uint8Array(buffer, offset, length))
    }

    u8Array(array: Uint8Array<ArrayBuffer>): this {
        return this.placeholder(array.byteLength, dest => dest.set(array))
    }

    u32Array(array: Uint32Array<ArrayBuffer>): this {
        return this.u8Array(new Uint8Array(array.buffer, array.byteOffset, array.byteLength))
    }

    u32(value: number | (() => number)): this {
        return this.placeholder(Uint32Array.BYTES_PER_ELEMENT, dest => {
            const array = new Uint32Array(dest.buffer, dest.byteOffset, 1)
            array[0] = typeof value !== "number" ? value() : value
        })
    }

    string(value: string): this {
        return this.u8Array(this.textEncoder.encode(value))
    }

    json<T>(object: T): this {
        return this.string(JSON.stringify(object))
    }

    padding(filler: string, alignment: number = Uint32Array.BYTES_PER_ELEMENT): this {
        const mod = this.pointer % alignment
        return mod !== 0 ? this.string(filler.substring(mod)) : this
    }

    peek(consumer: (position: number) => void): this {
        consumer(this.pointer)
        return this
    }

    buffer(): ArrayBuffer {
        const result = new ArrayBuffer(this.pointer)
        for (const setter of this.setters) {
            setter(result)
        }
        return result
    }

}
