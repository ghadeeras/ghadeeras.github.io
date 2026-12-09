import { mat4 } from "aether";
import { Pose } from "./pose.js";
import * as spc from "./space.js";
import { time } from "./time.js";
export class Camera {
    constructor(poseDescriptorOrMatrix, lensDescriptorOrMatrix, rasterSize) {
        this.pose = new Pose(poseDescriptorOrMatrix);
        this.raster = new Raster(...rasterSize);
        this.lens = new Lens(lensDescriptorOrMatrix, this.raster.aspectRatioAsVar);
        this._projectionView = time
            .structure(() => ({ projection: this.lens.projection, matrix: this.pose.matrix }))
            .mappedTo(({ projection, matrix }) => projection.mul(matrix.inverse));
    }
    resetAspectRatio() {
        time.forceAdvance();
        this.raster.sizeAsVar.retain();
    }
    clone() {
        return new Camera(this.pose.descriptor, this.lens.descriptor, this.raster.size);
    }
    copyFrom(camera, preserveRaster = true) {
        if (!preserveRaster) {
            this.raster.futureSize = camera.raster.size;
        }
        this.view.futureValue = camera.view.value;
        this.projection.futureValue = camera.projection.value;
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
        return this.pose.inverseMatrix;
    }
    get projection() {
        return this.lens.projection;
    }
    get projectionView() {
        return this._projectionView.value;
    }
}
export class Lens {
    constructor(descriptorOrMatrix, _aspectRatio) {
        this._aspectRatio = _aspectRatio;
        const descriptor = time
            .from(() => this._projection)
            .mappedTo(lensDescriptor);
        const projection = time
            .structure(() => ({ descriptor: this._descriptor, aspectRatio: this._aspectRatio }))
            .mappedTo(({ descriptor, aspectRatio }) => new spc.Matrix(...this.newMatrices(descriptor, aspectRatio)));
        if (descriptorOrMatrix instanceof spc.Matrix) {
            this._descriptor = descriptor;
            this._projection = projection.initially(descriptorOrMatrix);
        }
        else {
            this._descriptor = descriptor.initially(defaultedLensDescriptor(descriptorOrMatrix));
            this._projection = projection;
        }
    }
    get descriptor() {
        return this._descriptor.value;
    }
    get projection() {
        return this._projection;
    }
    get hasReversedDepthRange() {
        return this.descriptor.depthRange[0] > this.descriptor.depthRange[1];
    }
    get futureHasReversedDepthRange() {
        return this._descriptor.futureValue;
    }
    set futureHasReversedDepthRange(b) {
        if (this.hasReversedDepthRange !== b) {
            this.futureDepthRange = [this.depthRange[1], this.depthRange[0]];
        }
    }
    get focalLength() {
        return this.descriptor.focalLength;
    }
    get futureFocalLength() {
        return this._descriptor.futureValue;
    }
    set futureFocalLength(l) {
        this._descriptor.futureValue = { ...this.descriptor, focalLength: l };
    }
    get depthRange() {
        return this.descriptor.depthRange;
    }
    get futureDepthRange() {
        return this._descriptor.futureValue;
    }
    set futureDepthRange(r) {
        this._descriptor.futureValue = { ...this.descriptor, depthRange: r };
    }
    get aspectRatio() {
        return this._aspectRatio.value;
    }
    get futureAspectRatio() {
        return this._aspectRatio.futureValue;
    }
    newMatrices(descriptor, aspectRatio) {
        const d0 = descriptor.depthRange[0];
        const d1 = descriptor.depthRange[1];
        const EPSILON = 2.0 ** -20;
        const a = d1 < EPSILON * d0 ? 0 - EPSILON
            : d0 < EPSILON * d1 ? EPSILON - 1
                : d1 / (d0 - d1);
        const b = d1 < EPSILON * d0 ? d1 * (1 - EPSILON) : d0 * a;
        const rb = 1 / b;
        const arb = a * rb;
        const [sx, sy] = aspectRatio > 1
            ? [descriptor.focalLength / aspectRatio, descriptor.focalLength]
            : [descriptor.focalLength, descriptor.focalLength * aspectRatio];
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
    constructor(_width, _height) {
        this._size = time.variable([_width, _height]);
        this._aspectRatio = this._size.map(([w, h]) => w / h);
    }
    get aspectRatioAsVar() {
        return this._aspectRatio;
    }
    get aspectRatio() {
        return this._aspectRatio.value;
    }
    get width() {
        return this._size.value[0];
    }
    get height() {
        return this._size.value[1];
    }
    get sizeAsVar() {
        return this._size;
    }
    get size() {
        return this._size.value;
    }
    get futureSize() {
        return this._size.futureValue;
    }
    set futureSize(s) {
        this._size.futureValue = s;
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
        return new CameraSpacePosition(this.camera, this.position.apply(this.camera.view.value));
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
        return new WorldSpacePosition(this.camera, this.position.apply(this.camera.pose.matrix.value));
    }
    toClipSpace() {
        return new ClipSpacePosition(this.camera, this.position.apply(this.camera.projection.value));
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
        return new CameraSpacePosition(this.camera, this.position.apply(this.camera.projection.value.inverse).normalized);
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
    };
}
function lensDescriptor(projectionMatrix) {
    const p000 = spc.Position.of(0, 0, 0).apply(projectionMatrix.inverse);
    const p111 = spc.Position.of(1, 1, 1).apply(projectionMatrix.inverse);
    const aspectRatio = p111.x / p111.y;
    const [z0, z1] = [-p000.normalized.z, -p111.normalized.z];
    return {
        depthRange: [z0 < 0 ? Number.POSITIVE_INFINITY : z0, z1 < 0 ? Number.POSITIVE_INFINITY : z1],
        focalLength: aspectRatio > 1 ? 1 / p111.y : 1 / p111.x,
    };
}
//# sourceMappingURL=camera.js.map