import { mat4, type Mat4 } from "aether"
import { Pose, type PoseDescriptor } from "./pose.js"
import * as spc from "./space.js"
import { time, Var } from "./time.js"

export class Camera  {

    readonly pose: Pose
    readonly lens: Lens
    readonly raster: Raster

    private _projectionView: Var<spc.Matrix>

    constructor(
        poseDescriptorOrMatrix: PoseDescriptor | spc.Matrix,
        lensDescriptorOrMatrix: LensDescriptor | spc.Matrix,
        rasterSize: RasterSize,
    ) {
        this.pose = new Pose(poseDescriptorOrMatrix)
        this.raster = new Raster(...rasterSize)
        this.lens = new Lens(lensDescriptorOrMatrix, this.raster.aspectRatioAsVar)
        this._projectionView = time
            .structure(() => ({ projection: this.lens.projection, matrix: this.pose.matrix }))
            .mappedTo(({projection, matrix}) => projection.mul(matrix.inverse))
    }

    resetAspectRatio() {
        time.forceAdvance()
        this.raster.sizeAsVar.retain()
    }

    clone(): Camera {
        return new Camera(this.pose.descriptor, this.lens.descriptor, this.raster.size)
    }

    copyFrom(camera: Camera, preserveRaster: boolean = true) {
        if (!preserveRaster) {
            this.raster.futureSize = camera.raster.size
        }
        this.view.futureValue = camera.view.value
        this.projection.futureValue = camera.projection.value
        if (preserveRaster) {
            this.resetAspectRatio()
        }
    }

    screenSpacePosition(x: number, y: number, z: number = 0.5): ScreenSpacePosition {
        return new ScreenSpacePosition(this, spc.Position.of(x, y, z))
    }

    cameraSpacePosition(x: number, y: number, z: number): CameraSpacePosition {
        return new CameraSpacePosition(this, spc.Position.of(x, y, z))
    }

    worldSpacePosition(x: number, y: number, z: number): WorldSpacePosition {
        return new WorldSpacePosition(this, spc.Position.of(x, y, z))
    }

    asWorldSpacePosition(position: spc.Position): WorldSpacePosition {
        return new WorldSpacePosition(this, position)
    }

    rayDirection(x: number, y: number): spc.Direction {
        return this.screenSpacePosition(x, y).toCameraSpace().position.asDirection()
    }

    rotateFrom(fromX: number, fromY: number, inverse: boolean = false): CameraRotator {
        return new CameraRotator(this, fromX, fromY, inverse, null)
    }

    rollFrom(fromX: number, fromY: number): CameraRoller {
        return new CameraRoller(this, fromX, fromY, this.raster.width / 2, this.raster.height / 2)
    }

    zoomAround(x: number, y: number): Zoomer {
        return new Zoomer(this, x, y)
    }

    translateFrom(x: number, y: number, inverse: boolean = false): CameraTranslator {
        return new CameraTranslator(this, x, y, inverse)
    }

    get view() {
        return this.pose.inverseMatrix
    }

    get projection() {
        return this.lens.projection
    }

    get projectionView() {
        return this._projectionView.value
    }

}

export type LensDescriptor = {
    focalLength: number
    depthRange?: [number, number]
}

export class Lens {

    private _descriptor: Var<Required<LensDescriptor>>
    private _projection: Var<spc.Matrix>

    constructor(descriptorOrMatrix: LensDescriptor | spc.Matrix, private _aspectRatio: Var<number>) {
        const descriptor = time
            .from(() => this._projection)
            .mappedTo(lensDescriptor)
        const projection = time
            .structure(() => ({ descriptor: this._descriptor, aspectRatio: this._aspectRatio}))
            .mappedTo(({ descriptor, aspectRatio }) => new spc.Matrix(...this.newMatrices(descriptor, aspectRatio)))
        if (descriptorOrMatrix instanceof spc.Matrix) {
            this._descriptor = descriptor
            this._projection = projection.initially(descriptorOrMatrix)
        } else {
            this._descriptor = descriptor.initially(defaultedLensDescriptor(descriptorOrMatrix))
            this._projection = projection
        }
    }

    get descriptor(): Required<LensDescriptor> {
        return this._descriptor.value
    }

    get projection(): Var<spc.Matrix> {
        return this._projection
    }

    get hasReversedDepthRange() {
        return this.descriptor.depthRange[0] > this.descriptor.depthRange[1]
    }

    get futureHasReversedDepthRange(): unknown {
        return this._descriptor.futureValue
    }

    set futureHasReversedDepthRange(b: boolean) {
        if (this.hasReversedDepthRange !== b) {
            this.futureDepthRange = [this.depthRange[1], this.depthRange[0]]
        }
    }

    get focalLength() {
        return this.descriptor.focalLength
    }

    get futureFocalLength(): unknown {
        return this._descriptor.futureValue
    }

    set futureFocalLength(l: number) {
        this._descriptor.futureValue = { ...this.descriptor, focalLength: l };
    }

    get depthRange() {
        return this.descriptor.depthRange
    }

    get futureDepthRange(): unknown {
        return this._descriptor.futureValue
    }

    set futureDepthRange(r: [number, number]) {
        this._descriptor.futureValue = { ...this.descriptor, depthRange: r };
    }

    get aspectRatio() {
        return this._aspectRatio.value
    }

    get futureAspectRatio(): unknown {
        return this._aspectRatio.futureValue
    }

    private newMatrices(descriptor: Required<LensDescriptor>, aspectRatio: number): [Mat4, Mat4] {
        const d0 = descriptor.depthRange[0]
        const d1 = descriptor.depthRange[1]

        const EPSILON = 2.0 ** -20
        const a = 
              d1 < EPSILON * d0 ? 0 - EPSILON
            : d0 < EPSILON * d1 ? EPSILON - 1
            : d1 / (d0 - d1)
        const b = d1 < EPSILON * d0 ? d1 * (1 - EPSILON) : d0 * a
        const rb = 1 / b
        const arb = a * rb

        const [sx, sy] = aspectRatio > 1 
            ? [descriptor.focalLength / aspectRatio, descriptor.focalLength              ] 
            : [descriptor.focalLength              , descriptor.focalLength * aspectRatio]
        return [
            [
                [   sx,    0,    0,    0],
                [    0,   sy,    0,    0],
                [    0,    0,    a,   -1],
                [    0,    0,    b,    0],
            ], [
                [ 1/sx,    0,    0,    0],
                [    0, 1/sy,    0,    0],
                [    0,    0,    0,   rb],
                [    0,    0,   -1,  arb],
            ]
        ]
    }

}

export type RasterSize = [number, number]
export class Raster {

    private _size: Var<RasterSize>
    private _aspectRatio: Var<number>

    constructor(_width: number, _height: number) {
        this._size = time.variable([_width, _height])
        this._aspectRatio = this._size.map(([w, h]) => w / h)
    }

    get aspectRatioAsVar() {
        return this._aspectRatio
    }

    get aspectRatio() {
        return this._aspectRatio.value
    }

    get width() {
        return this._size.value[0]
    }

    get height() {
        return this._size.value[1]
    }

    get sizeAsVar() {
        return this._size
    }

    get size(): RasterSize {
        return this._size.value
    }

    get futureSize(): unknown {
        return this._size.futureValue
    }

    set futureSize(s: RasterSize) {
        this._size.futureValue = s
    }

    screenSpacePosition(normalizedPosition: spc.Position): spc.Position {
        return spc.Position.of(
             0.5 * (normalizedPosition.x + 1) * this.width,
            -0.5 * (normalizedPosition.y - 1) * this.height,
             normalizedPosition.z
        )
    }
 
    normalizedSpacePosition(screenPosition: spc.Position): spc.Position {
        return spc.Position.of(
             2 * screenPosition.x / this.width  - 1, 
            -2 * screenPosition.y / this.height + 1, 
             screenPosition.z
        )
    }

}

export class WorldSpacePosition {

    constructor(readonly camera: Camera, readonly position: spc.Position) {}

    toCameraSpace(): CameraSpacePosition {
        return new CameraSpacePosition(this.camera, this.position.apply(this.camera.view.value))
    }

    toClipSpace(): ClipSpacePosition {
        return new ClipSpacePosition(this.camera, this.position.apply(this.camera.projectionView))
    }

    toNormalizedSpace(): NormalizedSpacePosition {
        return this.toClipSpace().toNormalizedSpace()
    }

    toScreenSpace(): ScreenSpacePosition {
        return this.toNormalizedSpace().toScreenSpace()
    }

}

export class CameraSpacePosition {

    constructor(readonly camera: Camera, readonly position: spc.Position) {}

    toWorldSpace(): WorldSpacePosition {
        return new WorldSpacePosition(this.camera, this.position.apply(this.camera.pose.matrix.value))
    }

    toClipSpace(): ClipSpacePosition {
        return new ClipSpacePosition(this.camera, this.position.apply(this.camera.projection.value))
    }

    toNormalizedSpace(): NormalizedSpacePosition {
        return this.toClipSpace().toNormalizedSpace()
    }

    toScreenSpace(): ScreenSpacePosition {
        return this.toNormalizedSpace().toScreenSpace()
    }

}

export class ClipSpacePosition {

    constructor(readonly camera: Camera, readonly position: spc.Position) {}

    toWorldSpace(): WorldSpacePosition {
        return this.toCameraSpace().toWorldSpace()
    }

    toCameraSpace(): CameraSpacePosition {
        return new CameraSpacePosition(this.camera, this.position.apply(this.camera.projection.value.inverse).normalized)
    }

    toNormalizedSpace(): NormalizedSpacePosition {
        return new NormalizedSpacePosition(this.camera, this.position.normalized)
    }

    toScreenSpace(): ScreenSpacePosition {
        return this.toNormalizedSpace().toScreenSpace()
    }

}

export class NormalizedSpacePosition {

    constructor(readonly camera: Camera, readonly position: spc.Position) {}

    toWorldSpace(): WorldSpacePosition {
        return this.toCameraSpace().toWorldSpace()
    }

    toCameraSpace(): CameraSpacePosition {
        return this.toClipSpace().toCameraSpace()
    }

    toClipSpace(clipW: number = 1): ClipSpacePosition {
        return new ClipSpacePosition(this.camera, this.position.scale(clipW, clipW))
    }

    toScreenSpace(): ScreenSpacePosition {
        return new ScreenSpacePosition(this.camera, this.camera.raster.screenSpacePosition(this.position))
    }

}

export class ScreenSpacePosition {

    constructor(readonly camera: Camera, readonly position: spc.Position) {}

    toWorldSpace(): WorldSpacePosition {
        return this.toCameraSpace().toWorldSpace()
    }

    toCameraSpace(): CameraSpacePosition {
        return this.toClipSpace().toCameraSpace()
    }

    toClipSpace(): ClipSpacePosition {
        return this.toNormalizedSpace().toClipSpace()
    }

    toNormalizedSpace(): NormalizedSpacePosition {
        return new NormalizedSpacePosition(this.camera, this.camera.raster.normalizedSpacePosition(this.position))
    }

}

class BaseCameraRotator {

    readonly originalCamera: Camera

    private fromDirection: spc.Direction
    private centeringMatrix: spc.Matrix | null
    
    constructor(
        camera: Camera, 
        protected fromX: number, protected fromY: number, 
        protected inverse: boolean,
        private rotationCenter: CameraSpacePosition | null, 
        private cameraSpaceDirection: (camera: Camera, x: number, y: number) => spc.Direction, 
    ) {
        this.originalCamera = camera.clone()
        this.fromDirection = cameraSpaceDirection(camera, fromX, fromY)
        this.centeringMatrix = this.rotationCenter !== null ? this.rotationCenter.position.asTranslation() : null
    }

    to(toX: number, toY: number): spc.Matrix {
        const toDirection = this.cameraSpaceDirection(this.originalCamera, toX, toY)
        const rotation = this.inverse ? toDirection.rotationTo(this.fromDirection) : this.fromDirection.rotationTo(toDirection)
        return this.centeringMatrix !== null ? this.centeringMatrix.sandwich(rotation) : rotation
    }

}

export class CameraRotator extends BaseCameraRotator {

    constructor(camera: Camera, fromX: number, fromY: number, inverse: boolean, rotationCenter: CameraSpacePosition | null) {
        super(camera, fromX, fromY, inverse, rotationCenter, (camera, x, y) => camera.rayDirection(x, y))
    }

    aroundCameraTarget(): CameraRotator {
        return this.around(this.originalCamera.asWorldSpacePosition(this.originalCamera.pose.target).toCameraSpace())
    }

    around(rotationCenter: CameraSpacePosition): CameraRotator {
        return new CameraRotator(this.originalCamera, this.fromX, this.fromY, this.inverse, rotationCenter)
    }

}

export class CameraRoller extends BaseCameraRotator {

    constructor(camera: Camera, protected fromX: number, protected fromY: number, centerX: number, centerY: number) {
        super(camera, fromX, fromY, false, null, CameraRoller.directionFunction(camera, centerX, centerY))
    }

    private static directionFunction(camera: Camera, centerX: number, centerY: number): (camera: Camera, x: number, y: number) => spc.Direction {
        const spinAxis = camera.rayDirection(centerX, centerY)
        return (camera, x, y) => camera.rayDirection(x, y).reject(spinAxis)
    }

    around(centerX: number, centerY: number): CameraRoller {
        return new CameraRoller(this.originalCamera, this.fromX, this.fromY, centerX, centerY)
    }

}

export class Zoomer {

    readonly originalCamera: Camera

    private zoomDirection: spc.Direction
    private oldFocalLengthReciprocal: number

    constructor(camera: Camera, x: number, y: number) {
        this.originalCamera = camera.clone()
        this.zoomDirection = camera.rayDirection(x, y)
        this.oldFocalLengthReciprocal = 1 / this.originalCamera.lens.focalLength
    }

    to(focalLength: number): { pose: spc.Matrix, projection: spc.Matrix } {
        const zoom = focalLength * this.oldFocalLengthReciprocal
        const zoomReciprocal = 1 / zoom
        const direction = spc.Direction.of(this.zoomDirection.vec4[0] * zoomReciprocal, this.zoomDirection.vec4[1] * zoomReciprocal, this.zoomDirection.vec4[2])
        return {
            pose: direction.rotationTo(this.zoomDirection),
            projection: new spc.Matrix(mat4.scaling(zoom, zoom, 1))
        }
    }

}

export class CameraTranslator {

    readonly originalCamera: Camera
    readonly start: spc.Position

    constructor(camera: Camera, fromX: number, fromY: number, private inverse: boolean) {
        this.originalCamera = camera.clone()
        this.start = this.position(fromX, fromY)
    }

    to(x: number, y: number): spc.Matrix {
        const end = this.position(x, y)
        return this.inverse ? end.translationTo(this.start) : this.start.translationTo(end)
    }

    private position(fromX: number, fromY: number) {
        const csp = this.originalCamera.screenSpacePosition(fromX, fromY).toCameraSpace().position
        return csp.scale(this.originalCamera.lens.focalLength / csp.z)
    }

}

function defaultedLensDescriptor(descriptor: LensDescriptor): Required<LensDescriptor> {
    return {
        focalLength: descriptor.focalLength,
        depthRange: descriptor.depthRange ?? [8192, 0.0625],
    }
}

function lensDescriptor(projectionMatrix: spc.Matrix): Required<LensDescriptor> {
    const p000 = spc.Position.of(0, 0, 0).apply(projectionMatrix.inverse)
    const p111 = spc.Position.of(1, 1, 1).apply(projectionMatrix.inverse)
    const aspectRatio = p111.x / p111.y
    const [z0, z1] = [-p000.normalized.z, -p111.normalized.z]
    return {
        depthRange: [z0 < 0 ? Number.POSITIVE_INFINITY : z0, z1 < 0 ? Number.POSITIVE_INFINITY : z1],
        focalLength: aspectRatio > 1 ? 1 / p111.y : 1 / p111.x,
    }
}

