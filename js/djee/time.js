polyfill();
export class VirtualTime {
    constructor() {
        this._deltaTime = Number.EPSILON;
        this._now = 0;
        this._mutationRequest = null;
        this._mutations = [];
        this._future = null;
        this._futureCallback = () => { };
    }
    get now() {
        return this._now;
    }
    get future() {
        return this._future ?? (this._future = new Promise(callback => this._futureCallback = callback));
    }
    scheduleMutation(mutation) {
        this._mutations.push(mutation);
        this.advance();
    }
    advance() {
        this._mutationRequest ?? (this._mutationRequest = requestIdleCallback(() => this.mutate(), { timeout: 16 }));
    }
    forceAdvance() {
        if (this._mutationRequest !== null) {
            cancelIdleCallback(this._mutationRequest);
            this.mutate();
        }
    }
    mutate() {
        const mutations = this._mutations;
        const callback = this._futureCallback;
        this._futureCallback = () => { };
        this._future = null;
        this._mutationRequest = null;
        this._mutations = [];
        this.tick();
        for (const mutation of mutations) {
            mutation(this._now);
        }
        callback(this._now);
    }
    tick() {
        const past = this._now;
        while (true) {
            this._now += this._deltaTime;
            if (this._now > past) {
                break;
            }
            this._deltaTime += this._deltaTime;
        }
        if (!Number.isFinite(this._now)) {
            console.error("The sun did not go kaboom yet?!");
            this._deltaTime = Number.EPSILON;
            this._now = 0;
        }
    }
    structure(structure) {
        return new Var({
            varsSupplier: typeof structure === "function" ? structure : (() => structure),
            varsLister: v => Object.values(v),
            varsEvaluator: valuesOf,
            derivation: s => s
        });
    }
    array(array) {
        return new Var({
            varsSupplier: typeof array === "function" ? array : (() => array),
            varsLister: v => v,
            varsEvaluator: v => v.map(c => c.value),
            derivation: a => a
        });
    }
    latest(array) {
        let selectedIndex = 0;
        return new Var({
            varsSupplier: typeof array === "function" ? array : (() => array),
            varsLister: v => v,
            varsEvaluator: v => {
                let selectedVar = v[selectedIndex];
                let selectedTime = selectedVar.time;
                for (let i = selectedIndex + 1; i < v.length; i++) {
                    const nextVar = v[i];
                    const nextTime = nextVar.time;
                    if (nextTime > selectedTime) {
                        selectedIndex = i;
                        selectedVar = nextVar;
                        selectedTime = nextTime;
                    }
                }
                selectedIndex++;
                try {
                    return selectedVar.value;
                }
                finally {
                    selectedIndex = 0;
                }
            },
            derivation: a => a
        });
    }
    from(variable) {
        return new Var({
            varsSupplier: typeof variable === "function" ? variable : (() => variable),
            varsLister: v => [v],
            varsEvaluator: v => v.value,
            derivation: a => a
        });
    }
    variable(initialValue) {
        return new Var({
            varsSupplier: () => null,
            varsLister: () => [],
            varsEvaluator: () => null,
            derivation: (_, value) => value ?? initialValue
        }, initialValue);
    }
}
export const time = new VirtualTime();
export class Var {
    constructor(_descriptor, _value = null) {
        this._descriptor = _descriptor;
        this._value = _value;
        this._time = time.now;
        this._lastTime = time.now;
        this._checkTime = time.now;
        this._futureValue = null;
        this._variablesStructure = null;
        this._variables = null;
        time.advance();
    }
    get time() {
        const now = time.now;
        if (this._checkTime === now) {
            return this._time;
        }
        this._checkTime = now;
        for (const variable of this.variables) {
            const varTime = variable.time;
            if (this._time < varTime) {
                this._time = varTime;
            }
        }
        return this._time;
    }
    get value() {
        if (this._value === null || this.time > this._lastTime) {
            this._lastTime = this._time;
            this._value = this._descriptor.derivation(this._descriptor.varsEvaluator(this.variablesStructure), this._value);
        }
        return this._value;
    }
    get futureValue() {
        throw new Error("No one knows what the future holds!");
    }
    set futureValue(value) {
        this._futureValue = value;
        time.scheduleMutation(time => {
            this._time = this._lastTime = this._checkTime = time;
            this._value = this._futureValue;
        });
    }
    get variablesStructure() {
        return this._variablesStructure ?? (this._variablesStructure = this._descriptor.varsSupplier());
    }
    get futureVariablesStructure() {
        throw new Error("No one knows what the future holds!");
    }
    set futureVariablesStructure(structure) {
        time.scheduleMutation(time => {
            this._time = this._checkTime = time;
            this._variablesStructure = structure;
            this._variables = null;
        });
    }
    get derivationFunction() {
        return this._descriptor.derivation;
    }
    get futureDerivationFunction() {
        throw new Error("No one knows what the future holds!");
    }
    set futureDerivationFunction(f) {
        time.scheduleMutation(time => {
            this._time = this._checkTime = time;
            this._descriptor.derivation = f;
        });
    }
    get variables() {
        return this._variables ?? (this._variables = this._descriptor.varsLister(this.variablesStructure));
    }
    effect(consumer) {
        if (consumer instanceof Var) {
            return () => {
                if (consumer.time <= this.time) {
                    consumer.futureValue = this.value;
                }
            };
        }
        else {
            const loop = this.map(consumer);
            return () => ignore(loop.value);
        }
    }
    mutate(mutation) {
        this.futureValue = mutation(this.value);
    }
    retain() {
        this.futureValue = this.value;
    }
    map(mapper) {
        return new Var({
            varsLister: v => [v],
            varsEvaluator: v => v.value,
            varsSupplier: () => this,
            derivation: (varValue, oldValue) => mapper(varValue, oldValue)
        });
    }
    derive(derivation) {
        return new Var({
            ...this._descriptor,
            derivation
        });
    }
    initially(value) {
        return new Var(this._descriptor, value);
    }
}
export class Effects {
    constructor() {
        this.effects = new Map();
    }
    observe(variable, consumer) {
        this.effects.set(variable, variable.effect(consumer));
        return this;
    }
    discard(variable) {
        this.effects.delete(variable);
    }
    perform() {
        time.forceAdvance();
        for (const effect of this.effects.values()) {
            effect();
        }
    }
}
function valuesOf(variables) {
    const result = {};
    for (const key in variables) {
        result[key] = variables[key].value;
    }
    return result;
}
function ignore(_) { }
/**
 * In case the User AGent has no implementation whatsoever of WebGPU, some symbols need to be available in the global scope. This function makes sure they are.
 */
export function polyfill() {
    define("requestIdleCallback", (callback, options) => {
        return setTimeout(callback, options?.timeout);
    });
    define("cancelIdleCallback", (handle) => {
        clearTimeout(handle);
    });
}
function define(variable, value) {
    if (typeof globalThis[variable] === "undefined") {
        Object.defineProperty(globalThis, variable, {
            value,
            configurable: false,
            enumerable: false,
            writable: false,
        });
    }
}
//# sourceMappingURL=time.js.map