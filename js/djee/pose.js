import { Direction, Matrix, Position } from "./space.js";
export class Pose {
    constructor(descriptorOrMatrix, onChange = () => { }) {
        this.onChange = onChange;
        if (descriptorOrMatrix instanceof Matrix) {
            this._matrix = descriptorOrMatrix;
            this._descriptor = { ...poseDescriptor(descriptorOrMatrix) };
        }
        else {
            this._matrix = null;
            this._descriptor = { ...descriptorOrMatrix };
        }
        setTimeout(() => onChange(this));
    }
    get descriptor() {
        return { ...this._descriptor };
    }
    get matrix() {
        return this._matrix ?? (this._matrix = this.newMatrix());
    }
    set matrix(m) {
        const distanceToTarget = this.position.distanceTo(this.target);
        const newDescriptor = poseDescriptor(m, distanceToTarget);
        this.reset(newDescriptor, m);
    }
    get rightDirection() {
        return Direction.from(this.matrix.x);
    }
    get upDirection() {
        return Direction.from(this.matrix.y);
    }
    get backDirection() {
        return Direction.from(this.matrix.z);
    }
    get position() {
        return Position.from(this.matrix.origin);
    }
    set position(p) {
        this.setPositionAndTarget(p, this.target);
    }
    get target() {
        return this._descriptor.target;
    }
    set target(p) {
        this.setPositionAndTarget(this.position, p);
    }
    setPositionAndTarget(position, target) {
        this.reset({ position, target, upDirection: this.newUpDirection(position, target) });
    }
    reset(newDescriptor, newMatrix = null) {
        this._descriptor = { ...newDescriptor };
        this._matrix = newMatrix;
        this.onChange(this);
    }
    newUpDirection(newPosition, newTarget) {
        const newBackDirection = newTarget.directionTo(newPosition);
        const rotation = this.backDirection.rotationTo(newBackDirection);
        return this.upDirection.apply(rotation);
    }
    newMatrix() {
        const backDirection = this._descriptor.target.directionTo(this._descriptor.position).normalized;
        const rightDirection = this._descriptor.upDirection.cross(backDirection).normalized;
        const upDirection = backDirection.cross(rightDirection);
        return new Matrix([rightDirection.vec4, upDirection.vec4, backDirection.vec4, this._descriptor.position.vec4]);
    }
}
function poseDescriptor(matrix, distanceToTarget = 1) {
    const position = Position.from(matrix.origin);
    const newDescriptor = {
        position,
        target: position.minus(Direction.from(matrix.z).normalized.scale(distanceToTarget)),
        upDirection: Direction.from(matrix.y).normalized
    };
    return newDescriptor;
}
//# sourceMappingURL=pose.js.map