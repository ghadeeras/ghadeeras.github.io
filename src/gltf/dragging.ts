import { vec2 } from "aether"
import * as gear from "gear"
import { Camera, CameraRotator, CameraTranslator, Zoomer } from "../djee/camera.js"
import { Pose } from "../djee/pose.js"
import { Direction, Matrix } from "../djee/space.js"

export class Dragger implements gear.loops.DraggingTarget {
    
    private inProgressDragging: InProgressDragging | null = null
    
    constructor(private draggingStarter: (p: gear.loops.PointerPosition) => InProgressDragging) {}
    
    startDragging(pointer: gear.loops.Pointer): void {
        this.inProgressDragging = this.draggingStarter(vec2.scale(pointer.pixelViewPosition, devicePixelRatio))
    }

    keepDragging(pointer: gear.loops.Pointer): void {
        this.inProgressDragging?.dragTo(vec2.scale(pointer.pixelViewPosition, devicePixelRatio))
    }

    stopDragging(): void {
        this.inProgressDragging?.commit()
        this.inProgressDragging = null
    }

    abortDragging(): void {
        this.inProgressDragging?.abort()
        this.inProgressDragging = null
    }

}

export interface InProgressDragging {

    fromPosition: gear.loops.PointerPosition
    
    dragTo(toPosition: gear.loops.PointerPosition): void

    commit(): void

    abort(): void

}

export class PoseDragging implements InProgressDragging {

    private originalMatrix: Matrix
    
    constructor(
        readonly pose: Pose,
        readonly camera: Camera,
        readonly fromPosition: gear.loops.PointerPosition,
        readonly draggingFunction: (toPosition: gear.loops.PointerPosition) => Matrix
    ) {
        this.originalMatrix = pose.matrix.value
    }

    dragTo(position: gear.loops.PointerPosition): void {
        this.pose.matrix.futureValue = this.originalMatrix.mul(this.draggingFunction(position))
    }

    commit(): void {
        this.pose.matrix.futureValue = this.pose.matrix.value.orthogonal
    }

    abort(): void {
        this.pose.matrix.futureValue = this.originalMatrix
    }

}

export class ModelRotationDragging extends PoseDragging {

    private cameraSpaceToModelSpaceMatrix: Matrix
    private cameraSpaceModelDirection: Direction
    private normalizedSpaceFocalLength: number
    private modelSpaceFromDirection: Direction
    
    private constructor(readonly modelPose: Pose, readonly camera: Camera, readonly fromPosition: gear.loops.PointerPosition) {
        super(modelPose, camera, fromPosition, toPosition => this.to(toPosition))
        this.cameraSpaceToModelSpaceMatrix = this.camera.pose.matrix.value.to(this.modelPose.matrix.value)
        this.cameraSpaceModelDirection = camera.asWorldSpacePosition(modelPose.position).toCameraSpace().position.asDirection().normalized
        this.normalizedSpaceFocalLength = camera.cameraSpacePosition(0, 0, -camera.lens.focalLength).toNormalizedSpace().position.z
        this.modelSpaceFromDirection = this.direction(...fromPosition)
    }

    static of(pose: Pose, camera: Camera): Dragger {
        return new Dragger(fromPosition => new ModelRotationDragging(pose, camera, fromPosition))
    }
    
    to(toPosition: gear.loops.PointerPosition): Matrix {
        const toDirection = this.direction(...toPosition)
        return this.modelSpaceFromDirection.rotationTo(toDirection)
    }

    private direction(x: number, y: number): Direction {
        return this.camera
            .screenSpacePosition(x, y, this.normalizedSpaceFocalLength)
            .toCameraSpace().position.asDirection()
            .reject(this.cameraSpaceModelDirection)
            .minus(this.cameraSpaceModelDirection)
            .apply(this.cameraSpaceToModelSpaceMatrix)
    }

}

export class CameraRotationDragging extends PoseDragging {
    
    private rotator: CameraRotator
    
    private constructor(inverse: boolean, readonly pose: Pose, readonly camera: Camera, readonly fromPosition: gear.loops.PointerPosition) {
        super(pose, camera, fromPosition, toPosition => this.rotator.to(...toPosition))
        this.rotator = camera.rotateFrom(...fromPosition, inverse)
    }

    static ofCamera(camera: Camera, inverse: boolean = true): Dragger {
        return new Dragger(fromPosition => new CameraRotationDragging(inverse, camera.pose, camera, fromPosition))
    }

    static of(pose: Pose, camera: Camera, inverse: boolean = false): Dragger {
        return new Dragger(fromPosition => new CameraRotationDragging(inverse, pose, camera, fromPosition))
    }

    to(x: number, y: number): Matrix {
        return this.rotator.to(x, y)
    }

}

export class CameraSlidingDragging extends PoseDragging {
    
    private slider: CameraTranslator
    
    private constructor(readonly camera: Camera, readonly fromPosition: gear.loops.PointerPosition) {
        super(camera.pose, camera, fromPosition, toPosition => this.slider.to(...toPosition))
        this.slider = camera.translateFrom(...fromPosition)
    }

    static of(camera: Camera): Dragger {
        return new Dragger(fromPosition => new CameraSlidingDragging(camera, fromPosition))
    }

}

export class ScaleDragging extends PoseDragging {
    
    private power: number
    
    private constructor(sensitivity: number, readonly pose: Pose, readonly camera: Camera, readonly fromPosition: gear.loops.PointerPosition) {
        super(pose, camera, fromPosition, toPosition => Matrix.scaling(2 ** (this.power * (this.fromPosition[1] - toPosition[1]))))
        this.power = sensitivity / camera.raster.height
    }

    static of(pose: Pose, camera: Camera, sensitivity: number = 1): Dragger {
        return new Dragger(fromPosition => new ScaleDragging(sensitivity, pose, camera, fromPosition))
    }

}

export class ZoomDragging implements InProgressDragging {
    
    private zoomer: Zoomer
    private power: number
    
    private constructor(sensitivity: number, readonly camera: Camera, readonly fromPosition: gear.loops.PointerPosition) {
        this.zoomer = camera.zoomAround(...fromPosition)
        this.power = sensitivity / camera.raster.height
    }

    static of(camera: Camera, sensitivity: number = 1): Dragger {
        return new Dragger(p => new ZoomDragging(sensitivity, camera, p))
    }

    dragTo(position: gear.loops.PointerPosition): void {
        const newFocalLength = this.zoomer.originalCamera.lens.focalLength * (2 ** (this.power * (this.fromPosition[1] - position[1])))
        const { pose, projection } = this.zoomer.to(newFocalLength)
        this.camera.pose.matrix.futureValue = this.zoomer.originalCamera.pose.matrix.value.mul(pose)
        this.camera.projection.futureValue = this.zoomer.originalCamera.projection.value.mul(projection)
    }

    commit(): void {
        this.camera.pose.matrix.futureValue = this.camera.pose.matrix.value.orthogonal
    }

    abort(): void {
        this.camera.pose.matrix.futureValue = this.zoomer.originalCamera.pose.matrix.value
        this.camera.projection.futureValue = this.zoomer.originalCamera.projection.value
    }

}
