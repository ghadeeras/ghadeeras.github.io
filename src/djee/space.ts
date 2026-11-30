import * as math from "aether"

abstract class Vector<V extends Vector<any>> {

    protected constructor(readonly vec4: math.Vec4) {
    }

    protected abstract withVec4(vec4: math.Vec4): V

    protected normalizationFactor(): number {
        return math.vec4.length(this.vec4)
    }

    asPosition(): Position {
        return Position.from(this.vec4)
    }

    asDirection(): Direction {
        return Direction.from(this.vec4)
    }

    asNormal(): Normal {
        return Normal.from(this.vec4)
    }

    asTranslation(): Matrix {
        const t = this.asPosition()
        return new Matrix(
            [x, y, z, t.vec4], 
            [x, y, z, t.scale(-1).vec4]
        )
    }

    apply(matrix: Matrix): V {
        return this.withVec4(math.mat4.apply(matrix.mat4, this.vec4))
    }

    plus(that: V extends Normal ? Normal : Direction): V {
        return this.withVec4(math.vec4.add(this.vec4, that.vec4))
    }

    minus(that: V extends Normal ? Normal : Direction): V {
        return this.withVec4(math.vec4.sub(this.vec4, that.vec4))
    }

    scale(scalar: number, w: number = this.vec4[3]): V {
        const vec4 = math.vec4.scale(this.vec4, scalar); vec4[3] = w
        return this.withVec4(vec4)
    }

    private _normalized: V | null = null
    get normalized(): V {
        return this._normalized ??= this.withVec4(math.vec4.scale(this.vec4, 1 / this.normalizationFactor()))
    }

    get vec3() {
        return math.vec3.from(this.vec4)
    }

    get vec2() {
        return math.vec2.from(this.vec4)
    }

    get x() {
        return this.vec4[0]
    }

    get y() {
        return this.vec4[1]
    }

    get z() {
        return this.vec4[2]
    }

    get w() {
        return this.vec4[3]
    }

}

export class Position extends Vector<Position> {

    private constructor(vec4: math.Vec4) {
        super(vec4)
    }

    static of(x: number, y: number, z: number): Position {
        return new Position([x, y, z, 1])
    }

    static from(vec4: math.Vec4): Position {
        return new Position([vec4[0], vec4[1], vec4[2], vec4[3] === 0 ? 1 : vec4[3]])
    }

    protected withVec4(vec4: math.Vec4): Position {
        return new Position(vec4)
    }

    protected normalizationFactor(): number {
        return this.w
    }

    asPosition(): Position {
        return this
    }

    distanceTo(that: Position): number {
        return math.vec4.distance(this.vec4, that.vec4)
    }

    directionTo(that: Position): Direction {
        return Direction.from(math.vec4.sub(that.vec4, this.vec4))
    }

    translationTo(that: Position): Matrix {
        return this.directionTo(that).asTranslation()
    }

}

export class Direction extends Vector<Direction> {

    private constructor(vec4: math.Vec4) {
        super(vec4)
    }

    static of(x: number, y: number, z: number): Direction {
        return new Direction([x, y, z, 0])
    }

    static from(vec4: math.Vec4): Direction {
        return new Direction([vec4[0], vec4[1], vec4[2], 0])
    }

    private _length: number | null = null
    get length() {
        return this._length ??= math.vec4.length(this.vec4)
    }

    protected withVec4(vec4: math.Vec4): Direction {
        return new Direction(vec4)
    }

    asDirection(): Direction {
        return this
    }

    angleTo(that: Direction): number {
        return math.vec4.angle(this.vec4, that.vec4)
    }

    rotationTo(that: Direction): Matrix {
        return new Matrix(math.mat4.rotationBetween(this.vec3, that.vec3))
    }

    cross(that: Direction): Direction {
        return Direction.of(...math.vec3.cross(this.vec3, that.vec3))
    }

    projectOn(that: Direction): Direction {
        return Direction.of(...math.vec3.project(this.vec3, that.vec3))
    }

    reject(that: Direction): Direction {
        return Direction.of(...math.vec3.reject(this.vec3, that.vec3))
    }

}

export class Normal extends Vector<Normal> {

    private constructor(vec4: math.Vec4) {
        super(vec4)
    }

    protected withVec4(vec4: math.Vec4): Normal {
        return new Normal(vec4)
    }

    static of(x: number, y: number, z: number): Normal {
        return new Normal([x, y, z, 0])
    }

    static from(vec4: math.Vec4): Normal {
        return new Normal([vec4[0], vec4[1], vec4[2], 0])
    }

    private _length: number | null = null
    get length() {
        return this._length ??= math.vec4.length(this.vec4)
    }

    asNormal(): Normal {
        return this
    }

    apply(matrix: Matrix): Normal {
        return new Normal(math.mat4.apply(matrix.comatrix.mat4, this.vec4))
    }

}

const x = math.vec4.of(1, 0, 0, 0)
const y = math.vec4.of(0, 1, 0, 0)
const z = math.vec4.of(0, 0, 1, 0)

export class Matrix {

    constructor(
        readonly mat4: math.Mat4, 
        inverse: Matrix | math.Mat4 | null = null
    ) {
        this._inverse = inverse instanceof Array ? new Matrix(inverse, this) : inverse
    }

    static from(array: math.NumberArray): Matrix {
        return new Matrix(math.mat4.from(array))
    }

    static identity() {
        return new Matrix(math.mat4.identity())
    }

    static scaling(x: number, y: number = x, z: number = x): Matrix {
        return new Matrix(math.mat4.scaling(x, y, z))
    }

    static translation(x: number, y: number, z: number): Matrix {
        return new Matrix(math.mat4.translation([x, y, z]))
    }

    get x(): math.Vec4 {
        return this.mat4[0]
    }

    get y(): math.Vec4 {
        return this.mat4[1]
    }

    get z(): math.Vec4 {
        return this.mat4[2]
    }

    get origin(): math.Vec4 {
        return this.mat4[3]
    }

    private _inverse: Matrix | null
    get inverse(): Matrix {
        return this._inverse ??= new Matrix(math.mat4.scale(math.mat4.transpose(this.comatrix.mat4), 1 / this.determinant), this)
    }

    private _comatrix: Matrix | null = null
    get comatrix(): Matrix {
        return this._comatrix ??= new Matrix(math.mat4.comatrix(this.mat4))
    }

    private _determinant: number | null = null
    get determinant(): number {
        return this._determinant ??= math.vec4.dot(this.mat4[0], this.comatrix.mat4[0])
    }

    get orthogonal(): Matrix {
        return new Matrix(math.mat4.orthogonal(this.mat4, true))
    }

    get withoutTranslation(): Matrix {
        return new Matrix([this.mat4[0], this.mat4[1], this.mat4[2], [0, 0, 0, 1]])
    }

    mul(that: Matrix): Matrix {
        return new Matrix(math.mat4.mul(this.mat4, that.mat4))
    }

    sandwich(that: Matrix): Matrix {
        return this.mul(that).mul(this.inverse)
    }

    scale(factor: number): Matrix {
        return new Matrix(math.mat4.scale(this.mat4, factor))
    }

    to(that: Matrix): Matrix {
        return that.inverse.mul(this)
    }

}
