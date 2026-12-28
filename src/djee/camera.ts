import { mat4, vec2, Vec2 } from "aether"
import { MutablePose, Pose, StaticPose } from "./pose.js"
import { Direction, Matrix, Position } from "./space.js"
import { time, Var } from "./time.js"

export interface Camera {

    readonly pose: Pose
    readonly lens: Lens
    readonly raster: Raster

    readonly view: Matrix
    readonly projection: Matrix
    readonly projectionView: Matrix
    readonly viewport: Viewport

    readonly centerOfFocus: Position
    readonly inFocusDistance: number
    readonly focalLength: number

    toStatic(): StaticCamera
    toMutable(): MutableCamera

    screenSpacePosition(x: number, y: number, z?: number): ScreenSpacePosition
    inScreenSpace(position: Position): ScreenSpacePosition
    cameraSpacePosition(x: number, y: number, z: number): CameraSpacePosition
    inCameraSpace(position: Position): CameraSpacePosition
    worldSpacePosition(x: number, y: number, z: number): WorldSpacePosition
    inWorldSpace(position: Position): WorldSpacePosition
    cameraSpaceRayDirection(x: number, y: number): Direction
    worldSpaceRayDirection(x: number, y: number): Direction

}

export interface Lens extends Readonly<LensDescriptor> {

    readonly descriptor: Required<LensDescriptor>
    readonly projection: Matrix

    readonly focalLength: number
    readonly aspectRatio: number
    readonly depthRange: [number, number]
    readonly hasReversedDepthRange: boolean

    toStatic(): StaticLens
    toMutable(): MutableLens

}

export interface Raster extends Readonly<Viewport> {

    readonly viewport: Viewport

    readonly origin: Vec2
    readonly size: Vec2

    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number

    readonly aspectRatio: number

    toStatic(): StaticRaster
    toMutable(): MutableRaster

}

export interface LensDescriptor {
    focalLength: number
    aspectRatio?: number
    depthRange?: [number, number]
}

export interface Viewport {
    x: number
    y: number
    width: number
    height: number
}

abstract class CameraBase implements Camera {

    abstract pose: Pose
    abstract lens: Lens
    abstract raster: Raster

    abstract projection: Matrix
    abstract projectionView: Matrix
    
    get view(): Matrix {
        return this.pose.modelMatrix.inverse
    }

    get viewport(): Viewport {
        return this.raster.viewport
    }

    get centerOfFocus(): Position {
        return this.pose.target
    }

    get inFocusDistance(): number {
        return this.pose.targetDistance
    }

    get focalLength(): number {
        return this.lens.focalLength
    }

    toStatic(): StaticCamera {
        return new StaticCamera(this.pose.toStatic(), this.lens.toStatic(), this.raster.toStatic())
    }

    toMutable(): MutableCamera {
        return new MutableCamera(this.pose.toMutable(), this.lens.toMutable(), this.raster.toMutable())
    }

    screenSpacePosition(x: number, y: number, z: number = 0.5): ScreenSpacePosition {
        return this.inScreenSpace(Position.of(x, y, z))
    }

    inScreenSpace(position: Position): ScreenSpacePosition {
        return new ScreenSpacePosition(this, position)
    }

    cameraSpacePosition(x: number, y: number, z: number): CameraSpacePosition {
        return this.inCameraSpace(Position.of(x, y, z))
    }

    inCameraSpace(position: Position): CameraSpacePosition {
        return new CameraSpacePosition(this, position)
    }

    worldSpacePosition(x: number, y: number, z: number): WorldSpacePosition {
        return this.inWorldSpace(Position.of(x, y, z))
    }

    inWorldSpace(position: Position): WorldSpacePosition {
        return new WorldSpacePosition(this, position)
    }

    cameraSpaceRayDirection(x: number, y: number): Direction {
        return this.screenSpacePosition(x, y).toCameraSpace().position.asDirection()
    }

    worldSpaceRayDirection(x: number, y: number): Direction {
        return this.cameraSpaceRayDirection(x, y).apply(this.pose.modelMatrix)
    }

    rotateFrom(fromX: number, fromY: number, inverse: boolean = false): CameraRotator {
        return new CameraRotator(this, fromX, fromY, inverse)
    }

    rollFrom(fromX: number, fromY: number): CameraRoller {
        return new CameraRoller(this, fromX, fromY, this.viewport.width / 2, this.viewport.height / 2)
    }

    zoomAround(x: number, y: number): Zoomer {
        return new Zoomer(this, x, y)
    }

    translateFrom(x: number, y: number, inverse: boolean = false): CameraTranslator {
        return new CameraTranslator(this, x, y, inverse)
    }

}

export class StaticCamera extends CameraBase {

    private _projection: Matrix | null = null
    private _projectionView: Matrix | null = null
    
    constructor(
        readonly pose: StaticPose,
        readonly lens: StaticLens,
        readonly raster: StaticRaster,
    ) {
        super()
    }

    static create(
        viewMatrix: Matrix,
        projectionMatrix: Matrix,
        viewport: Viewport,
        inFocusDistance: number = 1
    ): StaticCamera {
        return new StaticCamera(
            new StaticPose({ modelMatrix: viewMatrix.inverse, targetDistance: inFocusDistance }), 
            new StaticLens(projectionMatrix), 
            new StaticRaster(viewport)
        )
    }

    get projection(): Matrix {
        return this._projection ??= cameraProjection(this.lens.projection, this.raster.size)
    }

    get projectionView(): Matrix {
        return this._projectionView ??= this.projection.mul(this.view)
    }

    toStatic(): StaticCamera {
        return this
    }

}

export class MutableCamera extends CameraBase {

    private _projection: Var<Matrix>
    private _projectionView: Var<Matrix>

    constructor(
        readonly pose: MutablePose,
        readonly lens: MutableLens,
        readonly raster: MutableRaster,
    ) {
        super()
        this._projection = time
            .structure({ lensProjection: lens.varProjection, rasterSize: raster.varSize })
            .derive(({lensProjection, rasterSize}) => cameraProjection(lensProjection, rasterSize))
        this._projectionView = time
            .structure(() => ({ projection: this._projection, view: this.pose.varInverseMatrix }))
            .derive(({projection, view}) => projection.mul(view))
    }

    copyFrom(camera: Camera, preserveRaster: boolean = true) {
        this.pose.varMatrix.futureValue = camera.pose.modelMatrix
        this.pose.varTargetDistance.futureValue = camera.pose.targetDistance
        this.lens.varProjection.futureValue = camera.lens.projection
        if (!preserveRaster) {
            this.raster.varSize.futureValue = camera.raster.size
        }
    }

    get projection() {
        return this._projection.value
    }

    get projectionView() {
        return this._projectionView.value
    }

    get varView() {
        return this.pose.varInverseMatrix
    }

}

abstract class LensBase implements Lens {
    
    abstract descriptor: Required<LensDescriptor>
    abstract projection: Matrix

    get focalLength(): number {
        return this.descriptor.focalLength
    }

    get aspectRatio(): number {
        return this.descriptor.aspectRatio
    }

    get depthRange(): [number, number] {
        return this.descriptor.depthRange
    }

    get hasReversedDepthRange(): boolean {
        return this.descriptor.depthRange[0] > this.descriptor.depthRange[1]
    }
    
    toStatic(): StaticLens {
        return new StaticLens(this.projection)
    }

    toMutable(): MutableLens {
        return new MutableLens(this.projection)
    }

}

export class StaticLens extends LensBase {

    private _descriptor: Required<LensDescriptor> | null
    private _projection: Matrix | null 

    constructor(descriptorOrMatrix: LensDescriptor | Matrix) {
        super()
        if (descriptorOrMatrix instanceof Matrix) {
            this._descriptor = null
            this._projection = descriptorOrMatrix
        } else {
            this._descriptor = defaultedLensDescriptor(descriptorOrMatrix)
            this._projection = null
        }
    }

    get descriptor(): Required<LensDescriptor> {
        return this._descriptor ??= asLensDescriptor(this.projection)
    }

    get projection(): Matrix {
        return this._projection ??= asMatrix(this.descriptor)
    }

    toStatic(): StaticLens {
        return this
    }

}

export class MutableLens extends LensBase {

    private _descriptor: Var<Required<LensDescriptor>>
    private _projection: Var<Matrix>

    private _focalLength: Var<number>
    private _aspectRatio: Var<number>
    private _depthRange : Var<[number, number]>

    constructor(descriptorOrMatrix: LensDescriptor | Matrix) {
        super()
        const descriptor = time.latest(() => [
            this._projection.map(asLensDescriptor), 
            time.structure({ focalLength: this._focalLength, aspectRatio: this._aspectRatio, depthRange: this._depthRange }),
        ])
        const projection = time.from(() => this._descriptor.map(asMatrix))
        if (descriptorOrMatrix instanceof Matrix) {
            this._descriptor = descriptor
            this._projection = projection.initially(descriptorOrMatrix)
        } else {
            this._descriptor = descriptor.initially(defaultedLensDescriptor(descriptorOrMatrix))
            this._projection = projection
        }
        this._focalLength = this._descriptor.map(d => d.focalLength)
        this._aspectRatio = this._descriptor.map(d => d.aspectRatio)
        this._depthRange  = this._descriptor.map(d => d.depthRange )
    }

    get descriptor(): Required<LensDescriptor> {
        return this._descriptor.value
    }

    get projection(): Matrix {
        return this._projection.value
    }

    get varDescriptor(): Var<Required<LensDescriptor>> {
        return this._descriptor
    }

    get varProjection(): Var<Matrix> {
        return this._projection
    }

    get varFocalLength(): Var<number> {
        return this._focalLength
    }

    get varAspectRatio(): Var<number> {
        return this._aspectRatio
    }

    get varDepthRange(): Var<[number, number]> {
        return this._depthRange
    }

}

export class StaticRaster implements Raster {

    private _origin: Vec2 | null = null
    private _size: Vec2 | null = null
    private _aspectRatio: number | null = null

    constructor(readonly viewport: Viewport) {
    }

    get origin(): Vec2 {
        return this._origin ??= [this.viewport.x, this.viewport.y]
    }

    get size(): Vec2 {
        return this._size ??= [this.viewport.width, this.viewport.height]
    }

    get aspectRatio(): number {
        return this._aspectRatio ??= this.width / this.height
    }

    get x(): number {
        return this.viewport.x
    }

    get y(): number {
        return this.viewport.y
    }

    get width(): number {
        return this.viewport.width
    }

    get height(): number {
        return this.viewport.height
    }

    toStatic(): StaticRaster {
        return this
    }

    toMutable(): MutableRaster {
        return new MutableRaster(this.viewport)
    }

}

export class MutableRaster implements Raster {

    private _viewport: Var<Viewport>
    private _origin: Var<Vec2>
    private _size: Var<Vec2>
    private _aspectRatio: Var<number>

    constructor(viewport: Viewport) {
        this._origin = time.variable([viewport.x, viewport.y])
        this._size = time.variable([viewport.width, viewport.height])
        this._aspectRatio = this._size.map(([w, h]) => w / h)
        this._viewport = time
            .array([this._origin, this._size])
            .derive(([[x, y], [width, height]]) => ({ x, y, width, height }))
    }

    get viewport() {
        return this._viewport.value
    }

    get origin(): Vec2 {
        return this._origin.value
    }

    get size(): Vec2 {
        return this._size.value
    }

    get aspectRatio(): number {
        return this._aspectRatio.value
    }

    get x(): number {
        return this.origin[0]
    }

    get y(): number {
        return this.origin[1]
    }

    get width(): number {
        return this.size[0]
    }

    get height(): number {
        return this.size[1]
    }

    get varOrigin(): Var<Vec2> {
        return this._origin
    }

    get varSize(): Var<Vec2> {
        return this._size
    }

    toStatic(): StaticRaster {
        return new StaticRaster(this.viewport)
    }

    toMutable(): MutableRaster {
        return new MutableRaster(this.viewport)
    }

}

export class WorldSpacePosition {

    constructor(readonly camera: Camera, readonly position: Position) {}

    toCameraSpace(): CameraSpacePosition {
        return new CameraSpacePosition(this.camera, this.position.apply(this.camera.view))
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

    constructor(readonly camera: Camera, readonly position: Position) {}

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

    constructor(readonly camera: Camera, readonly position: Position) {}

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

    constructor(readonly camera: Camera, readonly position: Position) {}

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
        const viewport = this.camera.viewport
        return new ScreenSpacePosition(this.camera, Position.of(
             0.5 * (this.position.x + 1) * viewport.width,
            -0.5 * (this.position.y - 1) * viewport.height,
             this.position.z
        ))
    }

}

export class ScreenSpacePosition {

    constructor(readonly camera: Camera, readonly position: Position) {}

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
        const viewport = this.camera.viewport
        return new NormalizedSpacePosition(this.camera, Position.of(
             2 * this.position.x / viewport.width  - 1, 
            -2 * this.position.y / viewport.height + 1, 
             this.position.z
        ))
    }

}

class BaseCameraRotator {

    readonly originalCamera: Camera

    private fromDirection: Direction
    private centeringMatrix: Matrix | null
    
    constructor(
        camera: Camera, 
        protected fromX: number, protected fromY: number, 
        protected inverse: boolean,
        protected rotationCenter: CameraSpacePosition | null, 
        private direction: (camera: Camera, x: number, y: number) => Direction, 
    ) {
        this.originalCamera = camera.toStatic()
        this.fromDirection = direction(camera, fromX, fromY)
        this.centeringMatrix = this.rotationCenter !== null ? this.rotationCenter.position.asTranslation() : null
    }

    to(toX: number, toY: number): Matrix {
        const toDirection = this.direction(this.originalCamera, toX, toY)
        const rotation = this.inverse ? toDirection.rotationTo(this.fromDirection) : this.fromDirection.rotationTo(toDirection)
        return this.centeringMatrix !== null ? this.centeringMatrix.sandwich(rotation) : rotation
    }

}

export class CameraRotator extends BaseCameraRotator {

    constructor(camera: Camera, fromX: number, fromY: number, inverse: boolean, rotationCenter: CameraSpacePosition | null = null, inCameraSpace: boolean = true) {
        super(camera, fromX, fromY, inverse, rotationCenter, inCameraSpace 
            ? (camera, x, y) => camera.cameraSpaceRayDirection(x, y)
            : (camera, x, y) => camera.worldSpaceRayDirection(x, y)
        )
    }

    aroundCameraTarget(): CameraRotator {
        return this.around(this.originalCamera.inWorldSpace(this.originalCamera.centerOfFocus).toCameraSpace())
    }

    around(rotationCenter: CameraSpacePosition): CameraRotator {
        return new CameraRotator(this.originalCamera, this.fromX, this.fromY, this.inverse, rotationCenter)
    }

    inWorldSpace(): CameraRotator {
        return new CameraRotator(this.originalCamera, this.fromX, this.fromY, this.inverse, this.rotationCenter, false)
    }

}

export class CameraRoller extends BaseCameraRotator {

    constructor(camera: Camera, protected fromX: number, protected fromY: number, centerX: number, centerY: number) {
        super(camera, fromX, fromY, false, null, CameraRoller.directionFunction(camera, centerX, centerY))
    }

    private static directionFunction(camera: Camera, centerX: number, centerY: number): (camera: Camera, x: number, y: number) => Direction {
        const spinAxis = camera.cameraSpaceRayDirection(centerX, centerY)
        return (camera, x, y) => camera.cameraSpaceRayDirection(x, y).reject(spinAxis)
    }

    around(centerX: number, centerY: number): CameraRoller {
        return new CameraRoller(this.originalCamera, this.fromX, this.fromY, centerX, centerY)
    }

}

export class Zoomer {

    readonly originalCamera: Camera

    private zoomDirection: Direction
    private oldFocalLengthReciprocal: number

    constructor(camera: Camera, x: number, y: number) {
        this.originalCamera = camera.toStatic()
        this.zoomDirection = camera.cameraSpaceRayDirection(x, y)
        this.oldFocalLengthReciprocal = 1 / this.originalCamera.focalLength
    }

    to(focalLength: number): { pose: Matrix, projection: Matrix } {
        const zoom = focalLength * this.oldFocalLengthReciprocal
        const zoomReciprocal = 1 / zoom
        const direction = Direction.of(this.zoomDirection.vec4[0] * zoomReciprocal, this.zoomDirection.vec4[1] * zoomReciprocal, this.zoomDirection.vec4[2])
        return {
            pose: direction.rotationTo(this.zoomDirection),
            projection: new Matrix(mat4.scaling(zoom, zoom, 1))
        }
    }

}

export class CameraTranslator {

    readonly originalCamera: Camera
    readonly start: Position

    constructor(camera: Camera, fromX: number, fromY: number, private inverse: boolean) {
        this.originalCamera = camera.toStatic()
        this.start = this.position(fromX, fromY)
    }

    to(x: number, y: number): Matrix {
        const end = this.position(x, y)
        return this.inverse ? end.translationTo(this.start) : this.start.translationTo(end)
    }

    private position(fromX: number, fromY: number) {
        const csp = this.originalCamera.screenSpacePosition(fromX, fromY).toCameraSpace().position
        return csp.scale(this.originalCamera.focalLength / csp.z)
    }

}

function cameraProjection(lensProjection: Matrix, rasterSize: Vec2): Matrix {
    const lensAspectRatio  = aspectRatio(lensProjection)
    const rasterAspectRatio = rasterSize[0] / rasterSize[1]
    const diff = Math.abs(lensAspectRatio - rasterAspectRatio) * rasterSize[1]
    const acceptableError = 0.5 * (rasterAspectRatio + 1)
    return diff <= acceptableError 
        ? lensProjection
        : lensProjection.mul(Matrix.scaling(
            ...vec2.mul(
                lensAspectRatio   >= 1 ? [    lensAspectRatio  , 1] : [1, 1 / lensAspectRatio  ], 
                rasterAspectRatio >  1 ? [1 / rasterAspectRatio, 1] : [1,     rasterAspectRatio]
            ), 
            1
        ))
}

function defaultedLensDescriptor(descriptor: LensDescriptor): Required<LensDescriptor> {
    return {
        focalLength: descriptor.focalLength,
        depthRange: descriptor.depthRange ?? [8192, 0.0625],
        aspectRatio: descriptor.aspectRatio ?? 1
    }
}

function asMatrix(descriptor: Required<LensDescriptor>): Matrix {
    const [d0, d1] = descriptor.depthRange

    const EPSILON = 2.0 ** -20
    const a = 
            d1 < EPSILON * d0 ? 0 - EPSILON
        : d0 < EPSILON * d1 ? EPSILON - 1
        : d1 / (d0 - d1)
    const b = d1 < EPSILON * d0 ? d1 * (1 - EPSILON) : d0 * a
    const rb = 1 / b
    const arb = a * rb

    const [sx, sy] = descriptor.aspectRatio > 1 
        ? [descriptor.focalLength / descriptor.aspectRatio, descriptor.focalLength                         ] 
        : [descriptor.focalLength                         , descriptor.focalLength * descriptor.aspectRatio]
    return new Matrix(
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
    )
}

function asLensDescriptor(projectionMatrix: Matrix): Required<LensDescriptor> {
    return {
        focalLength: focalLength(projectionMatrix),
        depthRange: depthRange(projectionMatrix),
        aspectRatio: aspectRatio(projectionMatrix)
    }
}

function focalLength(projectionMatrix: Matrix): number {
    const inverse = projectionMatrix.inverse.mat4
    return 1 / Math.min(inverse[0][0], inverse[1][1])
}

function aspectRatio(projectionMatrix: Matrix): number {
    const mat = projectionMatrix.mat4
    return mat[1][1] / mat[0][0]
}

function depthRange(projectionMatrix: Matrix): [number, number] {
    const p000 = Position.of(0, 0, 0).apply(projectionMatrix.inverse)
    const p111 = Position.of(0, 0, 1).apply(projectionMatrix.inverse)
    const [z0, z1] = [-p000.normalized.z, -p111.normalized.z]
    return [z0 < 0 ? Number.POSITIVE_INFINITY : z0, z1 < 0 ? Number.POSITIVE_INFINITY : z1]
}
