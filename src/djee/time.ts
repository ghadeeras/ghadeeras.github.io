polyfill()

export class VirtualTime {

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
        return this._future ??= new Promise(callback => this._futureCallback = callback)
    }

    scheduleMutation(mutation: (time: number) => void) {
        this._mutations.push(mutation)
        this.advance()
    }

    advance() {
        this._mutationRequest ??= requestIdleCallback(() => this.mutate(), { timeout: 16 })
    }

    forceAdvance() {
        if (this._mutationRequest !== null) {
            cancelIdleCallback(this._mutationRequest)
            this.mutate()
        }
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
        return new Var({
            varsSupplier: typeof structure === "function" ? structure : (() => structure), 
            varsLister: v => Object.values(v), 
            varsEvaluator: valuesOf, 
            derivation: s => s
        })
    }

    array<C>(array: Var<C>[] | (() => Var<C>[])): Var<C[], Var<C>[], C[]> {
        return new Var({
            varsSupplier: typeof array === "function" ? array : (() => array), 
            varsLister: v => v, 
            varsEvaluator: v => v.map(c => c.value), 
            derivation: a => a
        })
    }

    latest<C>(array: Var<C>[] | (() => Var<C>[])): Var<C, Var<C>[], C> {
        let selectedIndex = 0
        return new Var({
            varsSupplier: typeof array === "function" ? array : (() => array), 
            varsLister: v => v, 
            varsEvaluator: v => {
                let selectedVar = v[selectedIndex]
                let selectedTime = selectedVar.time
                for (let i = selectedIndex + 1; i < v.length; i++) {
                    const nextVar = v[i]
                    const nextTime = nextVar.time
                    if (nextTime > selectedTime) {
                        selectedIndex = i
                        selectedVar = nextVar
                        selectedTime = nextTime
                    }
                }
                selectedIndex++
                try {
                    return selectedVar.value 
                } finally {
                    selectedIndex = 0
                }
            }, 
            derivation: a => a
        })
    }

    from<C>(variable: Var<C> | (() => Var<C>)): Var<C, Var<C>, C> {
        return new Var({
            varsSupplier: typeof variable === "function" ? variable : (() => variable), 
            varsLister: v => [v], 
            varsEvaluator: v => v.value, 
            derivation: a => a
        })
    }

    variable<T>(initialValue: T): Var<T, null, null> {
        return new Var({
            varsSupplier: () => null, 
            varsLister: () => [], 
            varsEvaluator: () => null, 
            derivation: (_, value) => value ?? initialValue
        }, initialValue)
    }

}

export const time = new VirtualTime()

export type VarDescriptor<T, S, V> = {
    varsSupplier: () => S, 
    varsLister: (structure: S) => Var<any>[], 
    varsEvaluator: (structure: S) => V, 
    derivation: (variables: V, oldValue: T | null) => T, 
}

export class Var<T, S = any, V = any> {

    private _time: number = time.now
    private _lastTime: number = time.now
    private _checkTime: number = time.now
    private _futureValue: T | null = null

    private _variablesStructure: S | null = null
    private _variables: Var<any>[] | null = null
    
    constructor(
        private _descriptor: VarDescriptor<T, S, V>, 
        private _value: T | null = null
    ) {
        time.advance()
    }

    get time(): number {
        const now = time.now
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
            this._value = this._descriptor.derivation(this._descriptor.varsEvaluator(this.variablesStructure), this._value)
        }
        return this._value
    }

    get futureValue(): unknown {
        throw new Error("No one knows what the future holds!")
    }

    set futureValue(value: T) {
        this._futureValue = value
        time.scheduleMutation(time => {
            this._time = this._lastTime = this._checkTime = time
            this._value = this._futureValue
        })
    }

    get variablesStructure(): S {
        return this._variablesStructure ??= this._descriptor.varsSupplier()
    }

    get futureVariablesStructure(): unknown {
        throw new Error("No one knows what the future holds!")
    }

    set futureVariablesStructure(structure: S) {
        time.scheduleMutation(time => {
            this._time = this._checkTime = time
            this._variablesStructure = structure
            this._variables = null
        })
    }

    get derivationFunction(): (variables: V, oldValue: T | null) => T {
        return this._descriptor.derivation
    }

    get futureDerivationFunction(): unknown {
        throw new Error("No one knows what the future holds!")
    }

    set futureDerivationFunction(f: (variables: V, oldValue: T | null) => T) {
        time.scheduleMutation(time => {
            this._time = this._checkTime = time
            this._descriptor.derivation = f
        })
    }

    private get variables(): Var<any>[] {
        return this._variables ??= this._descriptor.varsLister(this.variablesStructure)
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

    mutate(mutation: (value: T) => T) {
        this.futureValue = mutation(this.value)
    }

    retain() {
        this.futureValue = this.value
    }

    map<R>(mapper: (value: T, oldValue: R | null) => R): Var<R, this, T> {
        return new Var({
            varsLister: v => [v], 
            varsEvaluator: v => v.value, 
            varsSupplier: () => this, 
            derivation: (varValue, oldValue) => mapper(varValue, oldValue)
        })
    }

    derive<R>(derivation: (variables: V, oldValue: R | null) => R): Var<R, S, V> {
        return new Var({
            ...this._descriptor,
            derivation
        })
    }

    initially(value: T): Var<T, S, V> {
        return new Var(this._descriptor, value)
    }

}

export class Effects {

    private effects: Map<Var<any>, (() => void)> = new Map()

    observe<T>(variable: Var<T>, consumer: Var<T> | ((value: T) => void)): this {
        this.effects.set(variable, variable.effect(consumer))
        return this
    }

    discard<T>(variable: Var<T>) {
        this.effects.delete(variable)
    }

    perform() {
        time.forceAdvance()
        for (const effect of this.effects.values()) {
            effect()
        }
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

/**
 * In case the User AGent has no implementation whatsoever of WebGPU, some symbols need to be available in the global scope. This function makes sure they are.
 */
export function polyfill() {
    
    define("requestIdleCallback", (callback: IdleRequestCallback, options?: IdleRequestOptions) => {
        return setTimeout(callback, options?.timeout)
    })

    define("cancelIdleCallback", (handle: number) => {
        clearTimeout(handle)
    })

}

type GlobalThis = typeof globalThis
type GlobalVariable = keyof GlobalThis

function define<V extends GlobalVariable>(variable: V, value: GlobalThis[V]) {
    if (typeof globalThis[variable] === "undefined") {
        Object.defineProperty(globalThis, variable, {
            value,
            configurable: false,
            enumerable: false,
            writable: false,
        })
    }
}
