import { Direction, Matrix, Position } from "./space.js"

export type PoseDescriptor = {
    position: Position,
    target: Position,
    upDirection: Direction,
}

export class Pose {

    private _matrix: Matrix | null
    private _descriptor: PoseDescriptor

    constructor(descriptorOrMatrix: PoseDescriptor | Matrix, private onChange: (pose: Pose) => void = () => {}) {
        if (descriptorOrMatrix instanceof Matrix) {
            this._matrix = descriptorOrMatrix
            this._descriptor = { ...poseDescriptor(descriptorOrMatrix) }
        } else {
            this._matrix = null
            this._descriptor = { ...descriptorOrMatrix }
        }
        setTimeout(() => onChange(this))
    }

    get descriptor(): PoseDescriptor {
        return { ...this._descriptor }
    }

    get matrix(): Matrix {
        return this._matrix ??= this.newMatrix()
    }

    set matrix(m) {
        const distanceToTarget = this.position.distanceTo(this.target)
        const newDescriptor = poseDescriptor(m, distanceToTarget)
        this.reset(newDescriptor, m)
    }

    get rightDirection(): Direction {
        return Direction.from(this.matrix.x)
    }

    get upDirection(): Direction {
        return Direction.from(this.matrix.y)
    }

    get backDirection(): Direction {
        return Direction.from(this.matrix.z)
    }

    get position(): Position {
        return Position.from(this.matrix.origin)
    }

    set position(p) {
        this.setPositionAndTarget(p, this.target)
    }

    get target(): Position {
        return this._descriptor.target
    }

    set target(p) {
        this.setPositionAndTarget(this.position, p)
    }

    private setPositionAndTarget(position: Position, target: Position) {
        this.reset({ position, target, upDirection: this.newUpDirection(position, target) })
    }

    private reset(newDescriptor: PoseDescriptor, newMatrix: Matrix | null = null) {
        this._descriptor = { ...newDescriptor }
        this._matrix = newMatrix
        this.onChange(this)
    }

    private newUpDirection(newPosition: Position, newTarget: Position): Direction {
        const newBackDirection = newTarget.directionTo(newPosition)
        const rotation         = this.backDirection.rotationTo(newBackDirection)
        return this.upDirection.apply(rotation)
    }

    private newMatrix(): Matrix {
        const backDirection  = this._descriptor.target.directionTo(this._descriptor.position).normalized
        const rightDirection = this._descriptor.upDirection.cross(backDirection).normalized
        const upDirection    = backDirection.cross(rightDirection)
        return new Matrix([rightDirection.vec4, upDirection.vec4, backDirection.vec4, this._descriptor.position.vec4])
    }

}
function poseDescriptor(matrix: Matrix, distanceToTarget: number = 1): PoseDescriptor {
    const position = Position.from(matrix.origin)
    const newDescriptor = {
        position,
        target: position.minus(Direction.from(matrix.z).normalized.scale(distanceToTarget)),
        upDirection: Direction.from(matrix.y).normalized
    }
    return newDescriptor
}

