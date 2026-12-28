import { vec2 } from "aether";
import { Matrix } from "../djee/space.js";
export class Dragger {
    constructor(draggingStarter) {
        this.draggingStarter = draggingStarter;
        this.inProgressDragging = null;
    }
    startDragging(pointer) {
        this.inProgressDragging = this.draggingStarter(vec2.scale(pointer.pixelViewPosition, devicePixelRatio));
    }
    keepDragging(pointer) {
        this.inProgressDragging?.dragTo(vec2.scale(pointer.pixelViewPosition, devicePixelRatio));
    }
    stopDragging() {
        this.inProgressDragging?.commit();
        this.inProgressDragging = null;
    }
    abortDragging() {
        this.inProgressDragging?.abort();
        this.inProgressDragging = null;
    }
}
export class PoseDragging {
    constructor(pose, camera, fromPosition, local, draggingFunction) {
        this.pose = pose;
        this.camera = camera;
        this.fromPosition = fromPosition;
        this.local = local;
        this.draggingFunction = draggingFunction;
        this.originalMatrix = pose.varMatrix.value;
    }
    dragTo(position) {
        const draggingMatrix = this.draggingFunction(position);
        this.pose.varMatrix.futureValue = this.local
            ? this.originalMatrix.mul(draggingMatrix)
            : draggingMatrix.mul(this.originalMatrix);
    }
    commit() {
        this.pose.varMatrix.futureValue = this.pose.varMatrix.value.orthogonal;
    }
    abort() {
        this.pose.varMatrix.futureValue = this.originalMatrix;
    }
}
export class ModelRotationDragging extends PoseDragging {
    constructor(modelPose, camera, fromPosition) {
        super(modelPose, camera, fromPosition, true, toPosition => this.to(toPosition));
        this.modelPose = modelPose;
        this.camera = camera;
        this.fromPosition = fromPosition;
        this.cameraSpaceToModelSpaceMatrix = this.camera.pose.varMatrix.value.to(this.modelPose.varMatrix.value);
        this.cameraSpaceModelDirection = camera.inWorldSpace(modelPose.position).toCameraSpace().position.asDirection().normalized;
        this.normalizedSpaceFocalLength = camera.cameraSpacePosition(0, 0, -camera.lens.focalLength).toNormalizedSpace().position.z;
        this.modelSpaceFromDirection = this.direction(...fromPosition);
    }
    static of(pose, camera) {
        return new Dragger(fromPosition => new ModelRotationDragging(pose, camera, fromPosition));
    }
    to(toPosition) {
        const toDirection = this.direction(...toPosition);
        return this.modelSpaceFromDirection.rotationTo(toDirection);
    }
    direction(x, y) {
        return this.camera
            .screenSpacePosition(x, y, this.normalizedSpaceFocalLength)
            .toCameraSpace().position.asDirection()
            .reject(this.cameraSpaceModelDirection)
            .minus(this.cameraSpaceModelDirection)
            .apply(this.cameraSpaceToModelSpaceMatrix);
    }
}
export class CameraRotationDragging extends PoseDragging {
    constructor(pose, camera, fromPosition) {
        super(pose, camera, fromPosition, pose === camera.pose, toPosition => this.rotator.to(...toPosition));
        this.pose = pose;
        this.camera = camera;
        this.fromPosition = fromPosition;
        const rotator = camera.rotateFrom(...fromPosition);
        this.rotator = pose === camera.pose ? rotator : rotator.inWorldSpace();
    }
    static ofCamera(camera) {
        return new Dragger(fromPosition => new CameraRotationDragging(camera.pose, camera, fromPosition));
    }
    static of(pose, camera) {
        return new Dragger(fromPosition => new CameraRotationDragging(pose, camera, fromPosition));
    }
}
export class CameraSlidingDragging extends PoseDragging {
    constructor(camera, fromPosition) {
        super(camera.pose, camera, fromPosition, true, toPosition => this.slider.to(...toPosition));
        this.camera = camera;
        this.fromPosition = fromPosition;
        this.slider = camera.translateFrom(...fromPosition);
    }
    static of(camera) {
        return new Dragger(fromPosition => new CameraSlidingDragging(camera, fromPosition));
    }
}
export class ScaleDragging extends PoseDragging {
    constructor(sensitivity, pose, camera, fromPosition) {
        super(pose, camera, fromPosition, true, toPosition => Matrix.scaling(2 ** (this.power * (this.fromPosition[1] - toPosition[1]))));
        this.pose = pose;
        this.camera = camera;
        this.fromPosition = fromPosition;
        this.power = sensitivity / camera.raster.height;
    }
    static of(pose, camera, sensitivity = 1) {
        return new Dragger(fromPosition => new ScaleDragging(sensitivity, pose, camera, fromPosition));
    }
}
export class ZoomDragging {
    constructor(sensitivity, camera, fromPosition) {
        this.camera = camera;
        this.fromPosition = fromPosition;
        this.zoomer = camera.zoomAround(...fromPosition);
        this.power = sensitivity / camera.raster.height;
    }
    static of(camera, sensitivity = 1) {
        return new Dragger(p => new ZoomDragging(sensitivity, camera, p));
    }
    dragTo(position) {
        const newFocalLength = this.zoomer.originalCamera.focalLength * (2 ** (this.power * (this.fromPosition[1] - position[1])));
        const { pose, projection } = this.zoomer.to(newFocalLength);
        this.camera.pose.varMatrix.futureValue = this.zoomer.originalCamera.view.inverse.mul(pose);
        this.camera.lens.varProjection.futureValue = this.zoomer.originalCamera.lens.projection.mul(projection);
    }
    commit() {
        this.camera.pose.varMatrix.futureValue = this.camera.pose.varMatrix.value.orthogonal;
    }
    abort() {
        this.camera.pose.varMatrix.futureValue = this.zoomer.originalCamera.view.inverse;
        this.camera.lens.varProjection.futureValue = this.zoomer.originalCamera.lens.projection;
    }
}
//# sourceMappingURL=dragging.js.map