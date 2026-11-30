import { mat4 } from "aether";
import { Pose } from "./pose.js";
import * as spc from "./space.js";
export class Camera {
    constructor(poseDescriptorOrMatrix, lensDescriptorOrMatrix, rasterSize, onPoseChange = () => { }, onLensChange = () => { }) {
        this.onPoseChange = onPoseChange;
        this.onLensChange = onLensChange;
        this._projectionView = null;
        this.pose = new Pose(poseDescriptorOrMatrix, _ => this.reset(this.onPoseChange));
        this.lens = new Lens(lensDescriptorOrMatrix, _ => this.reset(this.onLensChange));
        this.raster = new Raster(...rasterSize, () => this.resetAspectRatio());
    }
    resetAspectRatio() {
        this.lens.aspectRatio = this.raster.aspectRatio;
    }
    clone(onPoseChange = () => { }, onLensChange = () => { }) {
        return new Camera(this.pose.descriptor, this.lens.descriptor, this.raster.size, onPoseChange, onLensChange);
    }
    copyFrom(camera, preserveRaster = true) {
        if (!preserveRaster) {
            this.raster.size = camera.raster.size;
        }
        this.view = camera.view;
        this.projection = camera.projection;
        if (preserveRaster) {
            this.resetAspectRatio();
        }
    }
    screenSpacePosition(x, y, z = 0.5) {
        return new ScreenSpacePosition(this, spc.Position.of(x, y, z));
    }
    cameraSpacePosition(x, y, z) {
        return new CameraSpacePosition(this, spc.Position.of(x, y, z));
    }
    worldSpacePosition(x, y, z) {
        return new WorldSpacePosition(this, spc.Position.of(x, y, z));
    }
    asWorldSpacePosition(position) {
        return new WorldSpacePosition(this, position);
    }
    rayDirection(x, y) {
        return this.screenSpacePosition(x, y).toCameraSpace().position.asDirection();
    }
    rotateFrom(fromX, fromY, inverse = false) {
        return new CameraRotator(this, fromX, fromY, inverse, null);
    }
    rollFrom(fromX, fromY) {
        return new CameraRoller(this, fromX, fromY, this.raster.width / 2, this.raster.height / 2);
    }
    zoomAround(x, y) {
        return new Zoomer(this, x, y);
    }
    translateFrom(x, y, inverse = false) {
        return new CameraTranslator(this, x, y, inverse);
    }
    get view() {
        return this.pose.matrix.inverse;
    }
    set view(m) {
        this.pose.matrix = m.inverse;
    }
    get projection() {
        return this.lens.projection;
    }
    set projection(p) {
        this.lens.projection = p;
    }
    get viewProjection() {
        return this._projectionView ?? (this._projectionView = this.lens.projection.mul(this.view));
    }
    reset(onChange) {
        this._projectionView = null;
        onChange(this);
    }
}
export class Lens {
    constructor(descriptorOrMatrix, onChange = () => { }) {
        this.onChange = onChange;
        if (descriptorOrMatrix instanceof spc.Matrix) {
            this._descriptor = lensDescriptor(descriptorOrMatrix);
            this._projection = descriptorOrMatrix;
        }
        else {
            this._descriptor = defaultedLensDescriptor(descriptorOrMatrix);
            this._projection = null;
        }
        setTimeout(() => onChange(this));
    }
    get descriptor() {
        return { ...this._descriptor };
    }
    get projection() {
        return this._projection ?? (this._projection = new spc.Matrix(...this.newMatrices()));
    }
    set projection(m) {
        this.reset(lensDescriptor(m), m);
    }
    get hasReversedDepthRange() {
        return this._descriptor.depthRange[0] > this._descriptor.depthRange[1];
    }
    set hasReversedDepthRange(b) {
        if (this.hasReversedDepthRange !== b) {
            this.depthRange = [this.depthRange[1], this.depthRange[0]];
        }
    }
    get focalLength() {
        return this._descriptor.focalLength;
    }
    set focalLength(l) {
        this._descriptor.focalLength = l;
        this.reset();
    }
    get depthRange() {
        return this._descriptor.depthRange;
    }
    set depthRange(r) {
        this._descriptor.depthRange = r;
        this.reset();
    }
    get aspectRatio() {
        return this._descriptor.aspectRatio;
    }
    set aspectRatio(r) {
        this._descriptor.aspectRatio = r;
        this.reset();
    }
    reset(descriptor = this._descriptor, projection = null) {
        this._descriptor = descriptor;
        this._projection = projection;
        this.onChange(this);
    }
    newMatrices() {
        const d0 = this._descriptor.depthRange[0];
        const d1 = this._descriptor.depthRange[1];
        const EPSILON = 2.0 ** -20;
        const a = d1 < EPSILON * d0 ? 0 - EPSILON
            : d0 < EPSILON * d1 ? EPSILON - 1
                : d1 / (d0 - d1);
        const b = d1 < EPSILON * d0 ? d1 * (1 - EPSILON) : d0 * a;
        const rb = 1 / b;
        const arb = a * rb;
        const [sx, sy] = this._descriptor.aspectRatio > 1
            ? [this._descriptor.focalLength / this._descriptor.aspectRatio, this._descriptor.focalLength]
            : [this._descriptor.focalLength, this._descriptor.focalLength * this._descriptor.aspectRatio];
        return [
            [
                [sx, 0, 0, 0],
                [0, sy, 0, 0],
                [0, 0, a, -1],
                [0, 0, b, 0],
            ], [
                [1 / sx, 0, 0, 0],
                [0, 1 / sy, 0, 0],
                [0, 0, 0, rb],
                [0, 0, -1, arb],
            ]
        ];
    }
}
export class Raster {
    constructor(_width, _height, onChange) {
        this._width = _width;
        this._height = _height;
        this.onChange = onChange;
        setTimeout(() => onChange(this));
    }
    get aspectRatio() {
        return this._width / this._height;
    }
    get width() {
        return this._width;
    }
    get height() {
        return this._height;
    }
    get size() {
        return [this._width, this._height];
    }
    set size(s) {
        [this._width, this._height] = s;
        this.onChange(this);
    }
    screenSpacePosition(normalizedPosition) {
        return spc.Position.of(0.5 * (normalizedPosition.x + 1) * this.width, -0.5 * (normalizedPosition.y - 1) * this.height, normalizedPosition.z);
    }
    normalizedSpacePosition(screenPosition) {
        return spc.Position.of(2 * screenPosition.x / this.width - 1, -2 * screenPosition.y / this.height + 1, screenPosition.z);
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
        return new ClipSpacePosition(this.camera, this.position.apply(this.camera.viewProjection));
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
        return new ScreenSpacePosition(this.camera, this.camera.raster.screenSpacePosition(this.position));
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
        return new NormalizedSpacePosition(this.camera, this.camera.raster.normalizedSpacePosition(this.position));
    }
}
class BaseCameraRotator {
    constructor(camera, fromX, fromY, inverse, rotationCenter, cameraSpaceDirection) {
        this.fromX = fromX;
        this.fromY = fromY;
        this.inverse = inverse;
        this.rotationCenter = rotationCenter;
        this.cameraSpaceDirection = cameraSpaceDirection;
        this.originalCamera = camera.clone();
        this.fromDirection = cameraSpaceDirection(camera, fromX, fromY);
        this.centeringMatrix = this.rotationCenter !== null ? this.rotationCenter.position.asTranslation() : null;
    }
    to(toX, toY) {
        const toDirection = this.cameraSpaceDirection(this.originalCamera, toX, toY);
        const rotation = this.inverse ? toDirection.rotationTo(this.fromDirection) : this.fromDirection.rotationTo(toDirection);
        return this.centeringMatrix !== null ? this.centeringMatrix.sandwich(rotation) : rotation;
    }
}
export class CameraRotator extends BaseCameraRotator {
    constructor(camera, fromX, fromY, inverse, rotationCenter) {
        super(camera, fromX, fromY, inverse, rotationCenter, (camera, x, y) => camera.rayDirection(x, y));
    }
    aroundCameraTarget() {
        return this.around(this.originalCamera.asWorldSpacePosition(this.originalCamera.pose.target).toCameraSpace());
    }
    around(rotationCenter) {
        return new CameraRotator(this.originalCamera, this.fromX, this.fromY, this.inverse, rotationCenter);
    }
}
export class CameraRoller extends BaseCameraRotator {
    constructor(camera, fromX, fromY, centerX, centerY) {
        super(camera, fromX, fromY, false, null, CameraRoller.directionFunction(camera, centerX, centerY));
        this.fromX = fromX;
        this.fromY = fromY;
    }
    static directionFunction(camera, centerX, centerY) {
        const spinAxis = camera.rayDirection(centerX, centerY);
        return (camera, x, y) => camera.rayDirection(x, y).reject(spinAxis);
    }
    around(centerX, centerY) {
        return new CameraRoller(this.originalCamera, this.fromX, this.fromY, centerX, centerY);
    }
}
export class Zoomer {
    constructor(camera, x, y) {
        this.originalCamera = camera.clone();
        this.zoomDirection = camera.rayDirection(x, y);
        this.oldFocalLengthReciprocal = 1 / this.originalCamera.lens.focalLength;
    }
    to(focalLength) {
        const zoom = focalLength * this.oldFocalLengthReciprocal;
        const zoomReciprocal = 1 / zoom;
        const direction = spc.Direction.of(this.zoomDirection.vec4[0] * zoomReciprocal, this.zoomDirection.vec4[1] * zoomReciprocal, this.zoomDirection.vec4[2]);
        return {
            pose: direction.rotationTo(this.zoomDirection),
            projection: new spc.Matrix(mat4.scaling(zoom, zoom, 1))
        };
    }
}
export class CameraTranslator {
    constructor(camera, fromX, fromY, inverse) {
        this.inverse = inverse;
        this.originalCamera = camera.clone();
        this.start = this.position(fromX, fromY);
    }
    to(x, y) {
        const end = this.position(x, y);
        return this.inverse ? end.translationTo(this.start) : this.start.translationTo(end);
    }
    position(fromX, fromY) {
        const csp = this.originalCamera.screenSpacePosition(fromX, fromY).toCameraSpace().position;
        return csp.scale(this.originalCamera.lens.focalLength / csp.z);
    }
}
function defaultedLensDescriptor(descriptor) {
    return {
        focalLength: descriptor.focalLength,
        depthRange: descriptor.depthRange ?? [8192, 0.0625],
        aspectRatio: descriptor.aspectRatio ?? 1
    };
}
function lensDescriptor(projectionMatrix) {
    const p000 = spc.Position.of(0, 0, 0).apply(projectionMatrix.inverse);
    const p111 = spc.Position.of(1, 1, 1).apply(projectionMatrix.inverse);
    const aspectRatio = p111.x / p111.y;
    const [z0, z1] = [-p000.normalized.z, -p111.normalized.z];
    return {
        aspectRatio: aspectRatio,
        depthRange: [z0 < 0 ? Number.POSITIVE_INFINITY : z0, z1 < 0 ? Number.POSITIVE_INFINITY : z1],
        focalLength: aspectRatio > 1 ? 1 / p111.y : 1 / p111.x,
    };
}
//# sourceMappingURL=camera.js.map