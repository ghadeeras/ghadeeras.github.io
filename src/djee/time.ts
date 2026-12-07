export class Timeline {

    private _deltaTime = Number.EPSILON
    private _now = 0
    private _mutationRequest: number | null = null
    private _mutations: ((time: number) => void)[] = []
    private _future: Promise<number> | null = null
    private _futureCallback: (time: number) => void = () => {}

    get now(): number {
        return this._now
    }

    get future(): Promise<number> {
        this.requestMutation()
        return this._future ??= new Promise(callback => this._futureCallback = callback)
    }

    advance() {
        if (this._mutationRequest !== null) {
            clearTimeout(this._mutationRequest)
            this.mutate()
        }
    }

    scheduleMutation(mutation: (time: number) => void) {
        this._mutations.push(mutation)
        this.requestMutation()
    }

    private requestMutation() {
        this._mutationRequest ??= setTimeout(() => this.mutate(), 0)
    }

    private mutate() {
        const mutations = this._mutations
        const callback = this._futureCallback
        this._futureCallback = () => {}
        this._future = null
        this._mutationRequest = null
        this._mutations = []
        this.tick()
        for (const mutation of mutations) {
            mutation(this._now)
        }
        callback(this._now)
    }

    private tick() {
        const past = this._now
        while (true) {
            this._now += this._deltaTime
            if (this._now > past) {
                break
            }
            this._deltaTime += this._deltaTime
        }
        if (!Number.isFinite(this._now)) {
            console.error("The sun did not go kaboom yet?!")
            this._deltaTime = Number.EPSILON
            this._now = 0
        }
    }

    structure<C extends Record<string, Var<any>>>(structure: C | (() => C)): Var<InferFromVars<C>, C, InferFromVars<C>> {
        const vars = typeof structure === "function" ? structure : (() => structure)
        return new Var(this, v => Object.values(v), valuesOf, vars, s => s)
    }

    array<C>(array: Var<C>[] | (() => Var<C>[])): Var<C[], Var<C>[], C[]> {
        const vars = typeof array === "function" ? array : (() => array)
        return new Var(this, v => v, v => v.map(c => c.value), vars, a => a)
    }

    variable<T>(initialValue: T): Var<T, null, null> {
        return new Var(this, () => [], () => null, () => null, (_, value) => value ?? initialValue, initialValue)
    }

}

export const timeline = new Timeline()

export class Var<T, S = any, V = any> {

    private _time: number = this._timeline.now
    private _lastTime: number = this._timeline.now
    private _checkTime: number = this._timeline.now
    private _futureValue: T | null = null

    private _variablesStructure: S | null = null
    private _variables: Var<any>[] | null = null
    
    constructor(
        private readonly _timeline: Timeline, 
        private readonly _variablesExtractor: (structure: S) => Var<any>[], 
        private readonly _variablesEvaluator: (structure: S) => V, 
        private readonly _variablesStructureSupplier: () => S, 
        private _derivationFunction: (variables: V, oldValue: T | null) => T, 
        private _value: T | null = null
    ) {}

    get time(): number {
        const now = this._timeline.now
        if (this._checkTime === now) {
            return this._time
        }
        this._checkTime = now
        for (const variable of this.variables) {
            const varTime = variable.time
            if (this._time < varTime) {
                this._time = varTime
            }
        }
        return this._time
    }

    get value(): T {
        if (this._value === null || this.time > this._lastTime) {
            this._lastTime = this._time
            this._value = this._derivationFunction(this._variablesEvaluator(this.variablesStructure), this._value)
        }
        return this._value
    }

    get futureValue(): unknown {
        throw new Error("No one knows what the future holds!")
    }

    set futureValue(value: T) {
        this._futureValue = value
        this._timeline.scheduleMutation(time => {
            this._time = this._lastTime = this._checkTime = time
            this._value = this._futureValue
        })
    }

    get variablesStructure(): S {
        return this._variablesStructure ??= this._variablesStructureSupplier()
    }

    get futureVariablesStructure(): unknown {
        throw new Error("No one knows what the future holds!")
    }

    set futureVariablesStructure(structure: S) {
        this._timeline.scheduleMutation(time => {
            this._time = this._checkTime = time
            this._variablesStructure = structure
            this._variables = null
        })
    }

    get derivationFunction(): (variables: V, oldValue: T | null) => T {
        return this._derivationFunction
    }

    get futureDerivationFunction(): unknown {
        throw new Error("No one knows what the future holds!")
    }

    set futureDerivationFunction(f: (variables: V, oldValue: T | null) => T) {
        this._timeline.scheduleMutation(time => {
            this._time = this._checkTime = time
            this._derivationFunction = f
        })
    }

    private get variables(): Var<any>[] {
        return this._variables ??= this._variablesExtractor(this.variablesStructure)
    }

    effect(consumer: Var<T> | ((value: T) => void)): () => void {
        if (consumer instanceof Var) {
            return () => {
                if (consumer.time <= this.time) {
                    consumer.futureValue = this.value
                }
            }
        } else {
            const loop = this.map(consumer)
            return () => ignore(loop.value)
        }
    }

    retain() {
        this.futureValue = this.value
    }

    map<R>(mapper: (value: T, oldValue: R | null) => R): Var<R, this, T> {
        return new Var(this._timeline, v => [v], v => v.value, () => this, (varValue, oldValue) => mapper(varValue, oldValue))
    }

    mappedTo<R>(mapper: (value: V, oldValue: R | null) => R): Var<R, S, V> {
        return new Var(this._timeline, this._variablesExtractor, this._variablesEvaluator, this._variablesStructureSupplier, mapper)
    }

    initially(value: T): Var<T, S, V> {
        return new Var(this._timeline, this._variablesExtractor, this._variablesEvaluator, this._variablesStructureSupplier, this._derivationFunction, value)
    }

}

export type InferFromVar<S extends Var<any>> = S extends Var<infer T> ? T : never
export type InferFromVars<S extends Record<string, Var<any>>> = {
    [k in keyof S]: InferFromVar<S[k]>
}

function valuesOf<S extends Record<string, Var<any>>>(variables: S): InferFromVars<S> {
    const result: Partial<InferFromVars<S>> = {}
    for (const key in variables) {
        result[key] = variables[key].value
    }
    return result as InferFromVars<S>
}

function ignore<T>(_: T) {}