import * as math from "aether";
class Vector {
    constructor(vec4) {
        this.vec4 = vec4;
        this._normalized = null;
    }
    normalizationFactor() {
        return math.vec4.length(this.vec4);
    }
    asPosition() {
        return Position.from(this.vec4);
    }
    asDirection() {
        return Direction.from(this.vec4);
    }
    asNormal() {
        return Normal.from(this.vec4);
    }
    asTranslation() {
        const t = this.asPosition();
        return new Matrix([x, y, z, t.vec4], [x, y, z, t.scale(-1).vec4]);
    }
    apply(matrix) {
        return this.withVec4(math.mat4.apply(matrix.mat4, this.vec4));
    }
    plus(that) {
        return this.withVec4(math.vec4.add(this.vec4, that.vec4));
    }
    minus(that) {
        return this.withVec4(math.vec4.sub(this.vec4, that.vec4));
    }
    scale(scalar, w = this.vec4[3]) {
        const vec4 = math.vec4.scale(this.vec4, scalar);
        vec4[3] = w;
        return this.withVec4(vec4);
    }
    get normalized() {
        return this._normalized ?? (this._normalized = this.withVec4(math.vec4.scale(this.vec4, 1 / this.normalizationFactor())));
    }
    get vec3() {
        return math.vec3.from(this.vec4);
    }
    get vec2() {
        return math.vec2.from(this.vec4);
    }
    get x() {
        return this.vec4[0];
    }
    get y() {
        return this.vec4[1];
    }
    get z() {
        return this.vec4[2];
    }
    get w() {
        return this.vec4[3];
    }
}
export class Position extends Vector {
    constructor(vec4) {
        super(vec4);
    }
    static of(x, y, z) {
        return new Position([x, y, z, 1]);
    }
    static from(vec4) {
        return new Position([vec4[0], vec4[1], vec4[2], vec4[3] === 0 ? 1 : vec4[3]]);
    }
    withVec4(vec4) {
        return new Position(vec4);
    }
    normalizationFactor() {
        return this.w;
    }
    asPosition() {
        return this;
    }
    distanceTo(that) {
        return math.vec4.distance(this.vec4, that.vec4);
    }
    directionTo(that) {
        return Direction.from(math.vec4.sub(that.vec4, this.vec4));
    }
    translationTo(that) {
        return this.directionTo(that).asTranslation();
    }
}
export class Direction extends Vector {
    constructor(vec4) {
        super(vec4);
        this._length = null;
    }
    static of(x, y, z) {
        return new Direction([x, y, z, 0]);
    }
    static from(vec4) {
        return new Direction([vec4[0], vec4[1], vec4[2], 0]);
    }
    get length() {
        return this._length ?? (this._length = math.vec4.length(this.vec4));
    }
    withVec4(vec4) {
        return new Direction(vec4);
    }
    asDirection() {
        return this;
    }
    angleTo(that) {
        return math.vec4.angle(this.vec4, that.vec4);
    }
    rotationTo(that) {
        return new Matrix(math.mat4.rotationBetween(this.vec3, that.vec3));
    }
    cross(that) {
        return Direction.of(...math.vec3.cross(this.vec3, that.vec3));
    }
    projectOn(that) {
        return Direction.of(...math.vec3.project(this.vec3, that.vec3));
    }
    reject(that) {
        return Direction.of(...math.vec3.reject(this.vec3, that.vec3));
    }
}
export class Normal extends Vector {
    constructor(vec4) {
        super(vec4);
        this._length = null;
    }
    withVec4(vec4) {
        return new Normal(vec4);
    }
    static of(x, y, z) {
        return new Normal([x, y, z, 0]);
    }
    static from(vec4) {
        return new Normal([vec4[0], vec4[1], vec4[2], 0]);
    }
    get length() {
        return this._length ?? (this._length = math.vec4.length(this.vec4));
    }
    asNormal() {
        return this;
    }
    apply(matrix) {
        return new Normal(math.mat4.apply(matrix.comatrix.mat4, this.vec4));
    }
}
const x = math.vec4.of(1, 0, 0, 0);
const y = math.vec4.of(0, 1, 0, 0);
const z = math.vec4.of(0, 0, 1, 0);
export class Matrix {
    constructor(mat4, inverse = null) {
        this.mat4 = mat4;
        this._comatrix = null;
        this._determinant = null;
        this._inverse = inverse instanceof Array ? new Matrix(inverse, this) : inverse;
    }
    static from(array) {
        return new Matrix(math.mat4.from(array));
    }
    static identity() {
        return new Matrix(math.mat4.identity());
    }
    static scaling(x, y = x, z = x) {
        return new Matrix(math.mat4.scaling(x, y, z));
    }
    static translation(x, y, z) {
        return new Matrix(math.mat4.translation([x, y, z]));
    }
    get x() {
        return this.mat4[0];
    }
    get y() {
        return this.mat4[1];
    }
    get z() {
        return this.mat4[2];
    }
    get origin() {
        return this.mat4[3];
    }
    get inverse() {
        return this._inverse ?? (this._inverse = new Matrix(math.mat4.scale(math.mat4.transpose(this.comatrix.mat4), 1 / this.determinant), this));
    }
    get comatrix() {
        return this._comatrix ?? (this._comatrix = new Matrix(math.mat4.comatrix(this.mat4)));
    }
    get determinant() {
        return this._determinant ?? (this._determinant = math.vec4.dot(this.mat4[0], this.comatrix.mat4[0]));
    }
    get orthogonal() {
        return new Matrix(math.mat4.orthogonal(this.mat4, true));
    }
    get withoutTranslation() {
        return new Matrix([this.mat4[0], this.mat4[1], this.mat4[2], [0, 0, 0, 1]]);
    }
    mul(that) {
        return new Matrix(math.mat4.mul(this.mat4, that.mat4));
    }
    sandwich(that) {
        return this.mul(that).mul(this.inverse);
    }
    scale(factor) {
        return new Matrix(math.mat4.scale(this.mat4, factor));
    }
    to(that) {
        return that.inverse.mul(this);
    }
}
//# sourceMappingURL=space.js.map