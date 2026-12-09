import { Direction, Matrix, Position } from "./space.js"
import { time, Var } from "./time.js"

export type PoseDescriptor = {
    position: Position,
    target: Position,
    upDirection: Direction,
    scaling: number,
}

export class Pose {

    private _matrix: Var<Matrix>
    private _inverseMatrix: Var<Matrix>
    private _descriptor: Var<PoseDescriptor>

    constructor(descriptorOrMatrix: PoseDescriptor | Matrix) {
        const matrix = time.latest(() => [matrixFromDescriptor, matrixFromInverse])
        const descriptor = time
            .from(() => this._matrix)
            .mappedTo<PoseDescriptor>((matrix, d) => poseDescriptor(matrix, d !== null ? d.position.distanceTo(d.target) : 1))
        if (descriptorOrMatrix instanceof Matrix) {
            this._matrix = matrix.initially(descriptorOrMatrix)
            this._descriptor = descriptor
        } else {
            this._matrix = matrix
            this._descriptor = descriptor.initially(descriptorOrMatrix)
        }
        this._inverseMatrix = time
            .from(() => this._matrix)
            .mappedTo(m => m.inverse)
        const matrixFromDescriptor = this._descriptor.map(descriptor => this.newMatrix(descriptor))
        const matrixFromInverse = this._inverseMatrix.map(m => m.inverse)
    }

    get descriptor(): PoseDescriptor {
        return { ...this._descriptor.value }
    }

    get matrix(): Var<Matrix> {
        return this._matrix
    }

    get inverseMatrix(): Var<Matrix> {
        return this._inverseMatrix
    }

    get rightDirection(): Direction {
        return Direction.from(this.matrix.value.x)
    }

    get upDirection(): Direction {
        return Direction.from(this.matrix.value.y)
    }

    get backDirection(): Direction {
        return Direction.from(this.matrix.value.z)
    }

    get position(): Position {
        return Position.from(this.matrix.value.origin)
    }

    get futurePosition(): unknown {
        return this._descriptor.futureValue
    }

    set futurePosition(p: Position) {
        this.setPositionAndTarget(p, this.target)
    }

    get target(): Position {
        return this._descriptor.value.target
    }

    get futureTarget(): unknown {
        return this._descriptor.futureValue
    }

    set futureTarget(p: Position) {
        this.setPositionAndTarget(this.position, p)
    }

    get scaling(): number {
        return this._descriptor.value.scaling
    }

    get futureScaling(): unknown {
        return this._descriptor.futureValue
    }

    set futureScaling(s: number) {
        this._descriptor.futureValue = { ...this.descriptor, scaling: s }
    }

    private setPositionAndTarget(position: Position, target: Position) {
        this._descriptor.futureValue = { position, target, upDirection: this.newUpDirection(position, target), scaling: this._descriptor.value.scaling }
    }

    private newUpDirection(newPosition: Position, newTarget: Position): Direction {
        const newBackDirection = newTarget.directionTo(newPosition)
        const rotation         = this.backDirection.rotationTo(newBackDirection)
        return this.upDirection.apply(rotation)
    }

    private newMatrix(descriptor: PoseDescriptor): Matrix {
        const backDirection  = descriptor.target.directionTo(descriptor.position).normalized
        const rightDirection = descriptor.upDirection.cross(backDirection).normalized
        const upDirection    = backDirection.cross(rightDirection)
        return new Matrix([
            rightDirection.scale(descriptor.scaling).vec4, 
            upDirection.scale(descriptor.scaling).vec4, 
            backDirection.scale(descriptor.scaling).vec4, 
            descriptor.position.vec4
        ])
    }

}

function poseDescriptor(matrix: Matrix, distanceToTarget: number = 1): PoseDescriptor {
    const position = Position.from(matrix.origin)
    const newDescriptor = {
        position,
        target: position.minus(Direction.from(matrix.z).normalized.scale(distanceToTarget)),
        upDirection: Direction.from(matrix.y).normalized,
        scaling: Math.cbrt(matrix.determinant)
    }
    return newDescriptor
}

