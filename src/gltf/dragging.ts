import { vec2 } from "aether"
import * as gear from "gear"
import { CameraRotator, CameraTranslator, MutableCamera, Zoomer } from "../djee/camera.js"
import { MutablePose } from "../djee/pose.js"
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
        readonly pose: MutablePose,
        readonly camera: MutableCamera,
        readonly fromPosition: gear.loops.PointerPosition,
        readonly local: boolean,
        readonly draggingFunction: (toPosition: gear.loops.PointerPosition) => Matrix
    ) {
        this.originalMatrix = pose.varMatrix.value
    }

    dragTo(position: gear.loops.PointerPosition): void {
        const draggingMatrix = this.draggingFunction(position)
        this.pose.varMatrix.futureValue = this.local 
            ? this.originalMatrix.mul(draggingMatrix) 
            : draggingMatrix.mul(this.originalMatrix)
    }

    commit(): void {
        this.pose.varMatrix.futureValue = this.pose.varMatrix.value.orthogonal
    }

    abort(): void {
        this.pose.varMatrix.futureValue = this.originalMatrix
    }

}

export class ModelRotationDragging extends PoseDragging {

    private cameraSpaceToModelSpaceMatrix: Matrix
    private cameraSpaceModelDirection: Direction
    private normalizedSpaceFocalLength: number
    private modelSpaceFromDirection: Direction
    
    private constructor(readonly modelPose: MutablePose, readonly camera: MutableCamera, readonly fromPosition: gear.loops.PointerPosition) {
        super(modelPose, camera, fromPosition, true, toPosition => this.to(toPosition))
        this.cameraSpaceToModelSpaceMatrix = this.camera.pose.varMatrix.value.to(this.modelPose.varMatrix.value)
        this.cameraSpaceModelDirection = camera.inWorldSpace(modelPose.position).toCameraSpace().position.asDirection().normalized
        this.normalizedSpaceFocalLength = camera.cameraSpacePosition(0, 0, -camera.lens.focalLength).toNormalizedSpace().position.z
        this.modelSpaceFromDirection = this.direction(...fromPosition)
    }

    static of(pose: MutablePose, camera: MutableCamera): Dragger {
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
    
    private constructor(readonly pose: MutablePose, readonly camera: MutableCamera, readonly fromPosition: gear.loops.PointerPosition) {
        super(pose, camera, fromPosition, pose === camera.pose, toPosition => this.rotator.to(...toPosition))
        const rotator = camera.rotateFrom(...fromPosition)
        this.rotator = pose === camera.pose ? rotator : rotator.inWorldSpace()
    }

    static ofCamera(camera: MutableCamera): Dragger {
        return new Dragger(fromPosition => new CameraRotationDragging(camera.pose, camera, fromPosition))
    }

    static of(pose: MutablePose, camera: MutableCamera): Dragger {
        return new Dragger(fromPosition => new CameraRotationDragging(pose, camera, fromPosition))
    }

}

export class CameraSlidingDragging extends PoseDragging {
    
    private slider: CameraTranslator
    
    private constructor(readonly camera: MutableCamera, readonly fromPosition: gear.loops.PointerPosition) {
        super(camera.pose, camera, fromPosition, true, toPosition => this.slider.to(...toPosition))
        this.slider = camera.translateFrom(...fromPosition)
    }

    static of(camera: MutableCamera): Dragger {
        return new Dragger(fromPosition => new CameraSlidingDragging(camera, fromPosition))
    }

}

export class ScaleDragging extends PoseDragging {
    
    private power: number
    
    private constructor(sensitivity: number, readonly pose: MutablePose, readonly camera: MutableCamera, readonly fromPosition: gear.loops.PointerPosition) {
        super(pose, camera, fromPosition, true, toPosition => Matrix.scaling(2 ** (this.power * (this.fromPosition[1] - toPosition[1]))))
        this.power = sensitivity / camera.raster.height
    }

    static of(pose: MutablePose, camera: MutableCamera, sensitivity: number = 1): Dragger {
        return new Dragger(fromPosition => new ScaleDragging(sensitivity, pose, camera, fromPosition))
    }

}

export class ZoomDragging implements InProgressDragging {
    
    private zoomer: Zoomer
    private power: number
    
    private constructor(sensitivity: number, readonly camera: MutableCamera, readonly fromPosition: gear.loops.PointerPosition) {
        this.zoomer = camera.zoomAround(...fromPosition)
        this.power = sensitivity / camera.raster.height
    }

    static of(camera: MutableCamera, sensitivity: number = 1): Dragger {
        return new Dragger(p => new ZoomDragging(sensitivity, camera, p))
    }

    dragTo(position: gear.loops.PointerPosition): void {
        const newFocalLength = this.zoomer.originalCamera.focalLength * (2 ** (this.power * (this.fromPosition[1] - position[1])))
        const { pose, projection } = this.zoomer.to(newFocalLength)
        this.camera.pose.varMatrix.futureValue = this.zoomer.originalCamera.view.inverse.mul(pose)
        this.camera.lens.varProjection.futureValue = this.zoomer.originalCamera.lens.projection.mul(projection)
    }

    commit(): void {
        this.camera.pose.varMatrix.futureValue = this.camera.pose.varMatrix.value.orthogonal
    }

    abort(): void {
        this.camera.pose.varMatrix.futureValue = this.zoomer.originalCamera.view.inverse
        this.camera.lens.varProjection.futureValue = this.zoomer.originalCamera.lens.projection
    }

}
