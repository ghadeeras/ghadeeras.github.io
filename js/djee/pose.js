import { Direction, Matrix, Position } from "./space.js";
import { time } from "./time.js";
class PoseBase {
    get modelMatrix() {
        return this.matrix.modelMatrix;
    }
    get targetDistance() {
        return this.matrix.targetDistance;
    }
    get rightDirection() {
        return Direction.from(this.modelMatrix.x);
    }
    get upDirection() {
        return Direction.from(this.modelMatrix.y);
    }
    get backDirection() {
        return Direction.from(this.modelMatrix.z);
    }
    get position() {
        return Position.from(this.modelMatrix.origin);
    }
    get target() {
        return this.descriptor.target;
    }
    get scaling() {
        return this.descriptor.scaling;
    }
    toStatic() {
        return new StaticPose(this.matrix);
    }
    toMutable() {
        return new MutablePose(this.matrix);
    }
}
export class StaticPose extends PoseBase {
    constructor(descriptorOrMatrix) {
        super();
        if ("modelMatrix" in descriptorOrMatrix) {
            this._descriptor = null;
            this._matrix = descriptorOrMatrix;
        }
        else {
            this._descriptor = descriptorOrMatrix;
            this._matrix = null;
        }
    }
    get descriptor() {
        return this._descriptor ?? (this._descriptor = asPoseDescriptor(this.matrix));
    }
    get matrix() {
        return this._matrix ?? (this._matrix = asPoseMatrix(this.descriptor));
    }
    toStatic() {
        return this;
    }
}
export class MutablePose extends PoseBase {
    constructor(descriptorOrMatrix) {
        super();
        const matrix = time.latest(() => [
            this._descriptor.map(asPoseMatrix),
            time.structure(() => ({ modelMatrix: this._modelMatrix, targetDistance: this._targetDistance })),
        ]);
        const descriptor = time.from(() => this._matrix).derive(asPoseDescriptor);
        if ("modelMatrix" in descriptorOrMatrix) {
            this._descriptor = descriptor;
            this._matrix = matrix.initially(descriptorOrMatrix);
        }
        else {
            this._descriptor = descriptor.initially(descriptorOrMatrix);
            this._matrix = matrix;
        }
        this._modelMatrix = time.latest(() => [
            this._inverseMatrix.map(m => m.inverse),
            this._matrix.map(m => m.modelMatrix),
        ]);
        this._targetDistance = this._matrix.map(m => m.targetDistance);
        this._inverseMatrix = this._modelMatrix.map(m => m.inverse);
    }
    get descriptor() {
        return this._descriptor.value;
    }
    get matrix() {
        return this._matrix.value;
    }
    get varMatrix() {
        return this._modelMatrix;
    }
    get varInverseMatrix() {
        return this._inverseMatrix;
    }
    get varTargetDistance() {
        return this._targetDistance;
    }
}
function asPoseMatrix(descriptor) {
    const targetToPosition = descriptor.target.directionTo(descriptor.position);
    const targetDistance = targetToPosition.length;
    const backDirection = targetToPosition.scale(1 / targetDistance);
    const rightDirection = descriptor.upDirection.cross(backDirection).normalized;
    const upDirection = backDirection.cross(rightDirection);
    return {
        modelMatrix: new Matrix([
            rightDirection.scale(descriptor.scaling).vec4,
            upDirection.scale(descriptor.scaling).vec4,
            backDirection.scale(descriptor.scaling).vec4,
            descriptor.position.vec4
        ]),
        targetDistance
    };
}
function asPoseDescriptor(poseMatrix) {
    const matrix = poseMatrix.modelMatrix;
    const position = Position.from(matrix.origin);
    return {
        position,
        target: position.minus(Direction.from(matrix.z).normalized.scale(poseMatrix.targetDistance)),
        upDirection: Direction.from(matrix.y).normalized,
        scaling: Math.cbrt(matrix.determinant)
    };
}
//# sourceMappingURL=pose.js.map