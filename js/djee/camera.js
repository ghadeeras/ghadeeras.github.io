import { mat4, vec2 } from "aether";
import { StaticPose } from "./pose.js";
import { Direction, Matrix, Position } from "./space.js";
import { time } from "./time.js";
class CameraBase {
    get view() {
        return this.pose.modelMatrix.inverse;
    }
    get viewport() {
        return this.raster.viewport;
    }
    get centerOfFocus() {
        return this.pose.target;
    }
    get inFocusDistance() {
        return this.pose.targetDistance;
    }
    get focalLength() {
        return this.lens.focalLength;
    }
    toStatic() {
        return new StaticCamera(this.pose.toStatic(), this.lens.toStatic(), this.raster.toStatic());
    }
    toMutable() {
        return new MutableCamera(this.pose.toMutable(), this.lens.toMutable(), this.raster.toMutable());
    }
    screenSpacePosition(x, y, z = 0.5) {
        return this.inScreenSpace(Position.of(x, y, z));
    }
    inScreenSpace(position) {
        return new ScreenSpacePosition(this, position);
    }
    cameraSpacePosition(x, y, z) {
        return this.inCameraSpace(Position.of(x, y, z));
    }
    inCameraSpace(position) {
        return new CameraSpacePosition(this, position);
    }
    worldSpacePosition(x, y, z) {
        return this.inWorldSpace(Position.of(x, y, z));
    }
    inWorldSpace(position) {
        return new WorldSpacePosition(this, position);
    }
    cameraSpaceRayDirection(x, y) {
        return this.screenSpacePosition(x, y).toCameraSpace().position.asDirection();
    }
    worldSpaceRayDirection(x, y) {
        return this.cameraSpaceRayDirection(x, y).apply(this.pose.modelMatrix);
    }
    rotateFrom(fromX, fromY, inverse = false) {
        return new CameraRotator(this, fromX, fromY, inverse);
    }
    rollFrom(fromX, fromY) {
        return new CameraRoller(this, fromX, fromY, this.viewport.width / 2, this.viewport.height / 2);
    }
    zoomAround(x, y) {
        return new Zoomer(this, x, y);
    }
    translateFrom(x, y, inverse = false) {
        return new CameraTranslator(this, x, y, inverse);
    }
}
export class StaticCamera extends CameraBase {
    constructor(pose, lens, raster) {
        super();
        this.pose = pose;
        this.lens = lens;
        this.raster = raster;
        this._projection = null;
        this._projectionView = null;
    }
    static create(viewMatrix, projectionMatrix, viewport, inFocusDistance = 1) {
        return new StaticCamera(new StaticPose({ modelMatrix: viewMatrix.inverse, targetDistance: inFocusDistance }), new StaticLens(projectionMatrix), new StaticRaster(viewport));
    }
    get projection() {
        return this._projection ?? (this._projection = cameraProjection(this.lens.projection, this.raster.size));
    }
    get projectionView() {
        return this._projectionView ?? (this._projectionView = this.projection.mul(this.view));
    }
    toStatic() {
        return this;
    }
}
export class MutableCamera extends CameraBase {
    constructor(pose, lens, raster) {
        super();
        this.pose = pose;
        this.lens = lens;
        this.raster = raster;
        this._projection = time
            .structure({ lensProjection: lens.varProjection, rasterSize: raster.varSize })
            .derive(({ lensProjection, rasterSize }) => cameraProjection(lensProjection, rasterSize));
        this._projectionView = time
            .structure(() => ({ projection: this._projection, view: this.pose.varInverseMatrix }))
            .derive(({ projection, view }) => projection.mul(view));
    }
    copyFrom(camera, preserveRaster = true) {
        this.pose.varMatrix.futureValue = camera.pose.modelMatrix;
        this.pose.varTargetDistance.futureValue = camera.pose.targetDistance;
        this.lens.varProjection.futureValue = camera.lens.projection;
        if (!preserveRaster) {
            this.raster.varSize.futureValue = camera.raster.size;
        }
    }
    get projection() {
        return this._projection.value;
    }
    get projectionView() {
        return this._projectionView.value;
    }
    get varView() {
        return this.pose.varInverseMatrix;
    }
}
class LensBase {
    get focalLength() {
        return this.descriptor.focalLength;
    }
    get aspectRatio() {
        return this.descriptor.aspectRatio;
    }
    get depthRange() {
        return this.descriptor.depthRange;
    }
    get hasReversedDepthRange() {
        return this.descriptor.depthRange[0] > this.descriptor.depthRange[1];
    }
    toStatic() {
        return new StaticLens(this.projection);
    }
    toMutable() {
        return new MutableLens(this.projection);
    }
}
export class StaticLens extends LensBase {
    constructor(descriptorOrMatrix) {
        super();
        if (descriptorOrMatrix instanceof Matrix) {
            this._descriptor = null;
            this._projection = descriptorOrMatrix;
        }
        else {
            this._descriptor = defaultedLensDescriptor(descriptorOrMatrix);
            this._projection = null;
        }
    }
    get descriptor() {
        return this._descriptor ?? (this._descriptor = asLensDescriptor(this.projection));
    }
    get projection() {
        return this._projection ?? (this._projection = asMatrix(this.descriptor));
    }
    toStatic() {
        return this;
    }
}
export class MutableLens extends LensBase {
    constructor(descriptorOrMatrix) {
        super();
        const descriptor = time.latest(() => [
            this._projection.map(asLensDescriptor),
            time.structure({ focalLength: this._focalLength, aspectRatio: this._aspectRatio, depthRange: this._depthRange }),
        ]);
        const projection = time.from(() => this._descriptor.map(asMatrix));
        if (descriptorOrMatrix instanceof Matrix) {
            this._descriptor = descriptor;
            this._projection = projection.initially(descriptorOrMatrix);
        }
        else {
            this._descriptor = descriptor.initially(defaultedLensDescriptor(descriptorOrMatrix));
            this._projection = projection;
        }
        this._focalLength = this._descriptor.map(d => d.focalLength);
        this._aspectRatio = this._descriptor.map(d => d.aspectRatio);
        this._depthRange = this._descriptor.map(d => d.depthRange);
    }
    get descriptor() {
        return this._descriptor.value;
    }
    get projection() {
        return this._projection.value;
    }
    get varDescriptor() {
        return this._descriptor;
    }
    get varProjection() {
        return this._projection;
    }
    get varFocalLength() {
        return this._focalLength;
    }
    get varAspectRatio() {
        return this._aspectRatio;
    }
    get varDepthRange() {
        return this._depthRange;
    }
}
export class StaticRaster {
    constructor(viewport) {
        this.viewport = viewport;
        this._origin = null;
        this._size = null;
        this._aspectRatio = null;
    }
    get origin() {
        return this._origin ?? (this._origin = [this.viewport.x, this.viewport.y]);
    }
    get size() {
        return this._size ?? (this._size = [this.viewport.width, this.viewport.height]);
    }
    get aspectRatio() {
        return this._aspectRatio ?? (this._aspectRatio = this.width / this.height);
    }
    get x() {
        return this.viewport.x;
    }
    get y() {
        return this.viewport.y;
    }
    get width() {
        return this.viewport.width;
    }
    get height() {
        return this.viewport.height;
    }
    toStatic() {
        return this;
    }
    toMutable() {
        return new MutableRaster(this.viewport);
    }
}
export class MutableRaster {
    constructor(viewport) {
        this._origin = time.variable([viewport.x, viewport.y]);
        this._size = time.variable([viewport.width, viewport.height]);
        this._aspectRatio = this._size.map(([w, h]) => w / h);
        this._viewport = time
            .array([this._origin, this._size])
            .derive(([[x, y], [width, height]]) => ({ x, y, width, height }));
    }
    get viewport() {
        return this._viewport.value;
    }
    get origin() {
        return this._origin.value;
    }
    get size() {
        return this._size.value;
    }
    get aspectRatio() {
        return this._aspectRatio.value;
    }
    get x() {
        return this.origin[0];
    }
    get y() {
        return this.origin[1];
    }
    get width() {
        return this.size[0];
    }
    get height() {
        return this.size[1];
    }
    get varOrigin() {
        return this._origin;
    }
    get varSize() {
        return this._size;
    }
    toStatic() {
        return new StaticRaster(this.viewport);
    }
    toMutable() {
        return new MutableRaster(this.viewport);
    }
}
export class WorldSpacePosition {
    constructor(camera, position) {
        this.camera = camera;
        this.position = position;
    }
    toCameraSpace() {
        return new CameraSpacePosition(this.camera, this.position.apply(this.camera.view));
    }
    toClipSpace() {
        return new ClipSpacePosition(this.camera, this.position.apply(this.camera.projectionView));
    }
    toNormalizedSpace() {
        return this.toClipSpace().toNormalizedSpace();
    }
    toScreenSpace() {
        return this.toNormalizedSpace().toScreenSpace();
    }
}
export class CameraSpacePosition {
    constructor(camera, position) {
        this.camera = camera;
        this.position = position;
    }
    toWorldSpace() {
        return new WorldSpacePosition(this.camera, this.position.apply(this.camera.view.inverse));
    }
    toClipSpace() {
        return new ClipSpacePosition(this.camera, this.position.apply(this.camera.projection));
    }
    toNormalizedSpace() {
        return this.toClipSpace().toNormalizedSpace();
    }
    toScreenSpace() {
        return this.toNormalizedSpace().toScreenSpace();
    }
}
export class ClipSpacePosition {
    constructor(camera, position) {
        this.camera = camera;
        this.position = position;
    }
    toWorldSpace() {
        return this.toCameraSpace().toWorldSpace();
    }
    toCameraSpace() {
        return new CameraSpacePosition(this.camera, this.position.apply(this.camera.projection.inverse).normalized);
    }
    toNormalizedSpace() {
        return new NormalizedSpacePosition(this.camera, this.position.normalized);
    }
    toScreenSpace() {
        return this.toNormalizedSpace().toScreenSpace();
    }
}
export class NormalizedSpacePosition {
    constructor(camera, position) {
        this.camera = camera;
        this.position = position;
    }
    toWorldSpace() {
        return this.toCameraSpace().toWorldSpace();
    }
    toCameraSpace() {
        return this.toClipSpace().toCameraSpace();
    }
    toClipSpace(clipW = 1) {
        return new ClipSpacePosition(this.camera, this.position.scale(clipW, clipW));
    }
    toScreenSpace() {
        const viewport = this.camera.viewport;
        return new ScreenSpacePosition(this.camera, Position.of(0.5 * (this.position.x + 1) * viewport.width, -0.5 * (this.position.y - 1) * viewport.height, this.position.z));
    }
}
export class ScreenSpacePosition {
    constructor(camera, position) {
        this.camera = camera;
        this.position = position;
    }
    toWorldSpace() {
        return this.toCameraSpace().toWorldSpace();
    }
    toCameraSpace() {
        return this.toClipSpace().toCameraSpace();
    }
    toClipSpace() {
        return this.toNormalizedSpace().toClipSpace();
    }
    toNormalizedSpace() {
        const viewport = this.camera.viewport;
        return new NormalizedSpacePosition(this.camera, Position.of(2 * this.position.x / viewport.width - 1, -2 * this.position.y / viewport.height + 1, this.position.z));
    }
}
class BaseCameraRotator {
    constructor(camera, fromX, fromY, inverse, rotationCenter, direction) {
        this.fromX = fromX;
        this.fromY = fromY;
        this.inverse = inverse;
        this.rotationCenter = rotationCenter;
        this.direction = direction;
        this.originalCamera = camera.toStatic();
        this.fromDirection = direction(camera, fromX, fromY);
        this.centeringMatrix = this.rotationCenter !== null ? this.rotationCenter.position.asTranslation() : null;
    }
    to(toX, toY) {
        const toDirection = this.direction(this.originalCamera, toX, toY);
        const rotation = this.inverse ? toDirection.rotationTo(this.fromDirection) : this.fromDirection.rotationTo(toDirection);
        return this.centeringMatrix !== null ? this.centeringMatrix.sandwich(rotation) : rotation;
    }
}
export class CameraRotator extends BaseCameraRotator {
    constructor(camera, fromX, fromY, inverse, rotationCenter = null, inCameraSpace = true) {
        super(camera, fromX, fromY, inverse, rotationCenter, inCameraSpace
            ? (camera, x, y) => camera.cameraSpaceRayDirection(x, y)
            : (camera, x, y) => camera.worldSpaceRayDirection(x, y));
    }
    aroundCameraTarget() {
        return this.around(this.originalCamera.inWorldSpace(this.originalCamera.centerOfFocus).toCameraSpace());
    }
    around(rotationCenter) {
        return new CameraRotator(this.originalCamera, this.fromX, this.fromY, this.inverse, rotationCenter);
    }
    inWorldSpace() {
        return new CameraRotator(this.originalCamera, this.fromX, this.fromY, this.inverse, this.rotationCenter, false);
    }
}
export class CameraRoller extends BaseCameraRotator {
    constructor(camera, fromX, fromY, centerX, centerY) {
        super(camera, fromX, fromY, false, null, CameraRoller.directionFunction(camera, centerX, centerY));
        this.fromX = fromX;
        this.fromY = fromY;
    }
    static directionFunction(camera, centerX, centerY) {
        const spinAxis = camera.cameraSpaceRayDirection(centerX, centerY);
        return (camera, x, y) => camera.cameraSpaceRayDirection(x, y).reject(spinAxis);
    }
    around(centerX, centerY) {
        return new CameraRoller(this.originalCamera, this.fromX, this.fromY, centerX, centerY);
    }
}
export class Zoomer {
    constructor(camera, x, y) {
        this.originalCamera = camera.toStatic();
        this.zoomDirection = camera.cameraSpaceRayDirection(x, y);
        this.oldFocalLengthReciprocal = 1 / this.originalCamera.focalLength;
    }
    to(focalLength) {
        const zoom = focalLength * this.oldFocalLengthReciprocal;
        const zoomReciprocal = 1 / zoom;
        const direction = Direction.of(this.zoomDirection.vec4[0] * zoomReciprocal, this.zoomDirection.vec4[1] * zoomReciprocal, this.zoomDirection.vec4[2]);
        return {
            pose: direction.rotationTo(this.zoomDirection),
            projection: new Matrix(mat4.scaling(zoom, zoom, 1))
        };
    }
}
export class CameraTranslator {
    constructor(camera, fromX, fromY, inverse) {
        this.inverse = inverse;
        this.originalCamera = camera.toStatic();
        this.start = this.position(fromX, fromY);
    }
    to(x, y) {
        const end = this.position(x, y);
        return this.inverse ? end.translationTo(this.start) : this.start.translationTo(end);
    }
    position(fromX, fromY) {
        const csp = this.originalCamera.screenSpacePosition(fromX, fromY).toCameraSpace().position;
        return csp.scale(this.originalCamera.focalLength / csp.z);
    }
}
function cameraProjection(lensProjection, rasterSize) {
    const lensAspectRatio = aspectRatio(lensProjection);
    const rasterAspectRatio = rasterSize[0] / rasterSize[1];
    const diff = Math.abs(lensAspectRatio - rasterAspectRatio) * rasterSize[1];
    const acceptableError = 0.5 * (rasterAspectRatio + 1);
    return diff <= acceptableError
        ? lensProjection
        : lensProjection.mul(Matrix.scaling(...vec2.mul(lensAspectRatio >= 1 ? [lensAspectRatio, 1] : [1, 1 / lensAspectRatio], rasterAspectRatio > 1 ? [1 / rasterAspectRatio, 1] : [1, rasterAspectRatio]), 1));
}
function defaultedLensDescriptor(descriptor) {
    return {
        focalLength: descriptor.focalLength,
        depthRange: descriptor.depthRange ?? [8192, 0.0625],
        aspectRatio: descriptor.aspectRatio ?? 1
    };
}
function asMatrix(descriptor) {
    const [d0, d1] = descriptor.depthRange;
    const EPSILON = 2.0 ** -20;
    const a = d1 < EPSILON * d0 ? 0 - EPSILON
        : d0 < EPSILON * d1 ? EPSILON - 1
            : d1 / (d0 - d1);
    const b = d1 < EPSILON * d0 ? d1 * (1 - EPSILON) : d0 * a;
    const rb = 1 / b;
    const arb = a * rb;
    const [sx, sy] = descriptor.aspectRatio > 1
        ? [descriptor.focalLength / descriptor.aspectRatio, descriptor.focalLength]
        : [descriptor.focalLength, descriptor.focalLength * descriptor.aspectRatio];
    return new Matrix([
        [sx, 0, 0, 0],
        [0, sy, 0, 0],
        [0, 0, a, -1],
        [0, 0, b, 0],
    ], [
        [1 / sx, 0, 0, 0],
        [0, 1 / sy, 0, 0],
        [0, 0, 0, rb],
        [0, 0, -1, arb],
    ]);
}
function asLensDescriptor(projectionMatrix) {
    return {
        focalLength: focalLength(projectionMatrix),
        depthRange: depthRange(projectionMatrix),
        aspectRatio: aspectRatio(projectionMatrix)
    };
}
function focalLength(projectionMatrix) {
    const inverse = projectionMatrix.inverse.mat4;
    return 1 / Math.min(inverse[0][0], inverse[1][1]);
}
function aspectRatio(projectionMatrix) {
    const mat = projectionMatrix.mat4;
    return mat[1][1] / mat[0][0];
}
function depthRange(projectionMatrix) {
    const p000 = Position.of(0, 0, 0).apply(projectionMatrix.inverse);
    const p111 = Position.of(0, 0, 1).apply(projectionMatrix.inverse);
    const [z0, z1] = [-p000.normalized.z, -p111.normalized.z];
    return [z0 < 0 ? Number.POSITIVE_INFINITY : z0, z1 < 0 ? Number.POSITIVE_INFINITY : z1];
}
//# sourceMappingURL=camera.js.map