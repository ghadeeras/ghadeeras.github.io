import { Direction, Matrix, Position } from "./space.js";
import { time } from "./time.js";
export class Pose {
    constructor(descriptorOrMatrix) {
        const matrix = time.latest(() => [matrixFromDescriptor, matrixFromInverse]);
        const descriptor = time
            .from(() => this._matrix)
            .mappedTo((matrix, d) => poseDescriptor(matrix, d !== null ? d.position.distanceTo(d.target) : 1));
        if (descriptorOrMatrix instanceof Matrix) {
            this._matrix = matrix.initially(descriptorOrMatrix);
            this._descriptor = descriptor;
        }
        else {
            this._matrix = matrix;
            this._descriptor = descriptor.initially(descriptorOrMatrix);
        }
        this._inverseMatrix = time
            .from(() => this._matrix)
            .mappedTo(m => m.inverse);
        const matrixFromDescriptor = this._descriptor.map(descriptor => this.newMatrix(descriptor));
        const matrixFromInverse = this._inverseMatrix.map(m => m.inverse);
    }
    get descriptor() {
        return { ...this._descriptor.value };
    }
    get matrix() {
        return this._matrix;
    }
    get inverseMatrix() {
        return this._inverseMatrix;
    }
    get rightDirection() {
        return Direction.from(this.matrix.value.x);
    }
    get upDirection() {
        return Direction.from(this.matrix.value.y);
    }
    get backDirection() {
        return Direction.from(this.matrix.value.z);
    }
    get position() {
        return Position.from(this.matrix.value.origin);
    }
    get futurePosition() {
        return this._descriptor.futureValue;
    }
    set futurePosition(p) {
        this.setPositionAndTarget(p, this.target);
    }
    get target() {
        return this._descriptor.value.target;
    }
    get futureTarget() {
        return this._descriptor.futureValue;
    }
    set futureTarget(p) {
        this.setPositionAndTarget(this.position, p);
    }
    get scaling() {
        return this._descriptor.value.scaling;
    }
    get futureScaling() {
        return this._descriptor.futureValue;
    }
    set futureScaling(s) {
        this._descriptor.futureValue = { ...this.descriptor, scaling: s };
    }
    setPositionAndTarget(position, target) {
        this._descriptor.futureValue = { position, target, upDirection: this.newUpDirection(position, target), scaling: this._descriptor.value.scaling };
    }
    newUpDirection(newPosition, newTarget) {
        const newBackDirection = newTarget.directionTo(newPosition);
        const rotation = this.backDirection.rotationTo(newBackDirection);
        return this.upDirection.apply(rotation);
    }
    newMatrix(descriptor) {
        const backDirection = descriptor.target.directionTo(descriptor.position).normalized;
        const rightDirection = descriptor.upDirection.cross(backDirection).normalized;
        const upDirection = backDirection.cross(rightDirection);
        return new Matrix([
            rightDirection.scale(descriptor.scaling).vec4,
            upDirection.scale(descriptor.scaling).vec4,
            backDirection.scale(descriptor.scaling).vec4,
            descriptor.position.vec4
        ]);
    }
}
function poseDescriptor(matrix, distanceToTarget = 1) {
    const position = Position.from(matrix.origin);
    const newDescriptor = {
        position,
        target: position.minus(Direction.from(matrix.z).normalized.scale(distanceToTarget)),
        upDirection: Direction.from(matrix.y).normalized,
        scaling: Math.cbrt(matrix.determinant)
    };
    return newDescriptor;
}
//# sourceMappingURL=pose.js.map