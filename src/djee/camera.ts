import { mat4, type Mat4 } from "aether"
import { Pose, type PoseDescriptor } from "./pose.js"
import * as spc from "./space.js"

export class Camera  {

    readonly pose: Pose
    readonly lens: Lens
    readonly raster: Raster

    private _projectionView: spc.Matrix | null = null

    constructor(
        poseDescriptorOrMatrix: PoseDescriptor | spc.Matrix,
        lensDescriptorOrMatrix: LensDescriptor | spc.Matrix,
        rasterSize: RasterSize,
        private onPoseChange: (camera: Camera) => void = () => {},
        private onLensChange: (camera: Camera) => void = () => {},
    ) {
        this.pose = new Pose(poseDescriptorOrMatrix, _ => this.reset(this.onPoseChange))
        this.lens = new Lens(lensDescriptorOrMatrix, _ => this.reset(this.onLensChange))
        this.raster = new Raster(...rasterSize, () => this.resetAspectRatio())
    }

    resetAspectRatio(): void {
        this.lens.aspectRatio = this.raster.aspectRatio
    }

    clone(
        onPoseChange: (camera: Camera) => void = () => {},
        onLensChange: (camera: Camera) => void = () => {},
    ): Camera {
        return new Camera(this.pose.descriptor, this.lens.descriptor, this.raster.size, onPoseChange, onLensChange)
    }

    copyFrom(camera: Camera, preserveRaster: boolean = true) {
        if (!preserveRaster) {
            this.raster.size = camera.raster.size
        }
        this.view = camera.view
        this.projection = camera.projection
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
        return this.pose.matrix.inverse
    }

    set view(m: spc.Matrix) {
        this.pose.matrix = m.inverse
    }

    get projection() {
        return this.lens.projection
    }

    set projection(p: spc.Matrix) {
        this.lens.projection = p
    }

    get viewProjection() {
        return this._projectionView ??= this.lens.projection.mul(this.view)
    }

    private reset(onChange: (camera: Camera) => void) {
        this._projectionView = null
        onChange(this)
    }

}

export type LensDescriptor = {
    focalLength: number
    depthRange?: [number, number]
    aspectRatio?: number
}

export class Lens {

    private _descriptor: Required<LensDescriptor>
    private _projection: spc.Matrix | null

    constructor(descriptorOrMatrix: LensDescriptor | spc.Matrix, private onChange: (lens: Lens) => void = () => {}) {
        if (descriptorOrMatrix instanceof spc.Matrix) {
            this._descriptor = lensDescriptor(descriptorOrMatrix)
            this._projection = descriptorOrMatrix
        } else {
            this._descriptor = defaultedLensDescriptor(descriptorOrMatrix)
            this._projection = null
        }
        setTimeout(() => onChange(this))
    }

    get descriptor(): Required<LensDescriptor> {
        return { ...this._descriptor }
    }

    get projection(): spc.Matrix {
        return this._projection ??= new spc.Matrix(...this.newMatrices())
    }

    set projection(m: spc.Matrix) {
        this.reset(lensDescriptor(m), m)
    }

    get hasReversedDepthRange() {
        return this._descriptor.depthRange[0] > this._descriptor.depthRange[1]
    }

    set hasReversedDepthRange(b: boolean) {
        if (this.hasReversedDepthRange !== b) {
            this.depthRange = [this.depthRange[1], this.depthRange[0]]
        }
    }

    get focalLength() {
        return this._descriptor.focalLength
    }

    set focalLength(l) {
        this._descriptor.focalLength = l;
        this.reset()
    }

    get depthRange() {
        return this._descriptor.depthRange
    }

    set depthRange(r) {
        this._descriptor.depthRange = r;
        this.reset()
    }

    get aspectRatio() {
        return this._descriptor.aspectRatio
    }

    set aspectRatio(r) {
        this._descriptor.aspectRatio = r;
        this.reset()
    }

    private reset(descriptor: Required<LensDescriptor> = this._descriptor, projection: spc.Matrix | null = null) {
        this._descriptor = descriptor
        this._projection = projection
        this.onChange(this)
    }

    private newMatrices(): [Mat4, Mat4] {
        const d0 = this._descriptor.depthRange[0]
        const d1 = this._descriptor.depthRange[1]

        const EPSILON = 2.0 ** -20
        const a = 
              d1 < EPSILON * d0 ? 0 - EPSILON
            : d0 < EPSILON * d1 ? EPSILON - 1
            : d1 / (d0 - d1)
        const b = d1 < EPSILON * d0 ? d1 * (1 - EPSILON) : d0 * a
        const rb = 1 / b
        const arb = a * rb

        const [sx, sy] = this._descriptor.aspectRatio > 1 
            ? [this._descriptor.focalLength / this._descriptor.aspectRatio, this._descriptor.focalLength                               ] 
            : [this._descriptor.focalLength                               , this._descriptor.focalLength * this._descriptor.aspectRatio]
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

    constructor(
        private _width: number,
        private _height: number,
        private onChange: (raster: Raster) => void,
    ) {
        setTimeout(() => onChange(this))
    }

    get aspectRatio() {
        return this._width / this._height
    }

    get width() {
        return this._width
    }

    get height() {
        return this._height
    }

    get size(): RasterSize {
        return [this._width, this._height]
    }

    set size(s: RasterSize) {
        [this._width, this._height] = s
        this.onChange(this)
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
        return new CameraSpacePosition(this.camera, this.position.apply(this.camera.view))
    }

    toClipSpace(): ClipSpacePosition {
        return new ClipSpacePosition(this.camera, this.position.apply(this.camera.viewProjection))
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
        return new WorldSpacePosition(this.camera, this.position.apply(this.camera.view.inverse))
    }

    toClipSpace(): ClipSpacePosition {
        return new ClipSpacePosition(this.camera, this.position.apply(this.camera.projection))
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
        return new CameraSpacePosition(this.camera, this.position.apply(this.camera.projection.inverse).normalized)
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
        aspectRatio: descriptor.aspectRatio ?? 1
    }
}

function lensDescriptor(projectionMatrix: spc.Matrix): Required<LensDescriptor> {
    const p000 = spc.Position.of(0, 0, 0).apply(projectionMatrix.inverse)
    const p111 = spc.Position.of(1, 1, 1).apply(projectionMatrix.inverse)
    const aspectRatio = p111.x / p111.y
    const [z0, z1] = [-p000.normalized.z, -p111.normalized.z]
    return {
        aspectRatio: aspectRatio,
        depthRange: [z0 < 0 ? Number.POSITIVE_INFINITY : z0, z1 < 0 ? Number.POSITIVE_INFINITY : z1],
        focalLength: aspectRatio > 1 ? 1 / p111.y : 1 / p111.x,
    }
}

