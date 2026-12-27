import { Direction, Matrix, Position } from "./space.js"
import { time, Var } from "./time.js"

export interface Pose extends Readonly<PoseDescriptor>, Readonly<PoseMatrix> {

    readonly descriptor: PoseDescriptor
    readonly matrix: PoseMatrix

    readonly rightDirection: Direction 
    readonly backDirection: Direction

    toStatic(): StaticPose
    toMutable(): MutablePose

}

export interface PoseDescriptor {
    position: Position
    target: Position
    upDirection: Direction
    scaling: number
}

export interface PoseMatrix {
    modelMatrix: Matrix
    targetDistance: number
}

abstract class PoseBase implements Pose {

    abstract readonly descriptor: PoseDescriptor
    abstract readonly matrix: PoseMatrix

    get modelMatrix(): Matrix {
        return this.matrix.modelMatrix
    }

    get targetDistance(): number {
        return this.matrix.targetDistance
    }

    get rightDirection(): Direction {
        return Direction.from(this.modelMatrix.x)
    }

    get upDirection(): Direction {
        return Direction.from(this.modelMatrix.y)
    }

    get backDirection(): Direction {
        return Direction.from(this.modelMatrix.z)
    }

    get position(): Position {
        return Position.from(this.modelMatrix.origin)
    }

    get target(): Position {
        return this.descriptor.target
    }

    get scaling(): number {
        return this.descriptor.scaling
    }

    toStatic(): StaticPose {
        return new StaticPose(this.matrix)
    }

    toMutable(): MutablePose {
        return new MutablePose(this.matrix)
    }
    
}

export class StaticPose extends PoseBase {

    private _descriptor: PoseDescriptor | null
    private _matrix: PoseMatrix | null

    constructor(descriptorOrMatrix: PoseDescriptor | PoseMatrix) {
        super()
        if ("modelMatrix" in descriptorOrMatrix) {
            this._descriptor = null
            this._matrix = descriptorOrMatrix
        } else {
            this._descriptor = descriptorOrMatrix
            this._matrix = null
        }
    }

    get descriptor(): PoseDescriptor {
        return this._descriptor ??= asPoseDescriptor(this.matrix)
    }

    get matrix(): PoseMatrix {
        return this._matrix ??= asPoseMatrix(this.descriptor)
    }

    toStatic(): StaticPose {
        return this
    }

}

export class MutablePose extends PoseBase {

    private _descriptor: Var<PoseDescriptor>
    private _matrix: Var<PoseMatrix>

    private _modelMatrix: Var<Matrix>
    private _inverseMatrix: Var<Matrix>
    private _targetDistance: Var<number>

    constructor(descriptorOrMatrix: PoseDescriptor | PoseMatrix) {
        super()
        const matrix = time.latest(() => [
            this._descriptor.map(asPoseMatrix),
            time.structure(() => ({ modelMatrix: this._modelMatrix, targetDistance: this._targetDistance })),
        ])
        const descriptor = time.from(() => this._matrix).derive(asPoseDescriptor)
        if ("modelMatrix" in descriptorOrMatrix) {
            this._descriptor = descriptor
            this._matrix = matrix.initially(descriptorOrMatrix)
        } else {
            this._descriptor = descriptor.initially(descriptorOrMatrix)
            this._matrix = matrix
        }
        this._modelMatrix = time.latest(() => [
            this._inverseMatrix.map(m => m.inverse), 
            this._matrix.map(m => m.modelMatrix),
        ])
        this._targetDistance = this._matrix.map(m => m.targetDistance)
        this._inverseMatrix = this._modelMatrix.map(m => m.inverse)
    }

    get descriptor(): PoseDescriptor {
        return this._descriptor.value
    }

    get matrix(): PoseMatrix {
        return this._matrix.value
    }

    get varMatrix(): Var<Matrix> {
        return this._modelMatrix
    }

    get varInverseMatrix(): Var<Matrix> {
        return this._inverseMatrix
    }

    get varTargetDistance(): Var<number> {
        return this._targetDistance
    }

}

function asPoseMatrix(descriptor: PoseDescriptor): PoseMatrix {
    const targetToPosition = descriptor.target.directionTo(descriptor.position)
    const targetDistance   = targetToPosition.length
    const backDirection    = targetToPosition.scale(1 / targetDistance)
    const rightDirection   = descriptor.upDirection.cross(backDirection).normalized
    const upDirection      = backDirection.cross(rightDirection)
    return {
        modelMatrix: new Matrix([
            rightDirection.scale(descriptor.scaling).vec4, 
            upDirection.scale(descriptor.scaling).vec4, 
            backDirection.scale(descriptor.scaling).vec4, 
            descriptor.position.vec4
        ]),
        targetDistance
    }
}

function asPoseDescriptor(poseMatrix: PoseMatrix): PoseDescriptor {
    const matrix = poseMatrix.modelMatrix
    const position = Position.from(matrix.origin)
    return {
        position,
        target: position.minus(Direction.from(matrix.z).normalized.scale(poseMatrix.targetDistance)),
        upDirection: Direction.from(matrix.y).normalized,
        scaling: Math.cbrt(matrix.determinant)
    }
}
