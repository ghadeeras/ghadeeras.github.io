export class Timeline {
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
        this.requestMutation();
        return this._future ?? (this._future = new Promise(callback => this._futureCallback = callback));
    }
    advance() {
        if (this._mutationRequest !== null) {
            clearTimeout(this._mutationRequest);
            this.mutate();
        }
    }
    scheduleMutation(mutation) {
        this._mutations.push(mutation);
        this.requestMutation();
    }
    requestMutation() {
        this._mutationRequest ?? (this._mutationRequest = setTimeout(() => this.mutate(), 0));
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
        const vars = typeof structure === "function" ? structure : (() => structure);
        return new Var(this, v => Object.values(v), valuesOf, vars, s => s);
    }
    array(array) {
        const vars = typeof array === "function" ? array : (() => array);
        return new Var(this, v => v, v => v.map(c => c.value), vars, a => a);
    }
    variable(initialValue) {
        return new Var(this, () => [], () => null, () => null, (_, value) => value ?? initialValue, initialValue);
    }
}
export const timeline = new Timeline();
export class Var {
    constructor(_timeline, _variablesExtractor, _variablesEvaluator, _variablesStructureSupplier, _derivationFunction, _value = null) {
        this._timeline = _timeline;
        this._variablesExtractor = _variablesExtractor;
        this._variablesEvaluator = _variablesEvaluator;
        this._variablesStructureSupplier = _variablesStructureSupplier;
        this._derivationFunction = _derivationFunction;
        this._value = _value;
        this._time = this._timeline.now;
        this._lastTime = this._timeline.now;
        this._checkTime = this._timeline.now;
        this._futureValue = null;
        this._variablesStructure = null;
        this._variables = null;
    }
    get time() {
        const now = this._timeline.now;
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
            this._value = this._derivationFunction(this._variablesEvaluator(this.variablesStructure), this._value);
        }
        return this._value;
    }
    get futureValue() {
        throw new Error("No one knows what the future holds!");
    }
    set futureValue(value) {
        this._futureValue = value;
        this._timeline.scheduleMutation(time => {
            this._time = this._lastTime = this._checkTime = time;
            this._value = this._futureValue;
        });
    }
    get variablesStructure() {
        return this._variablesStructure ?? (this._variablesStructure = this._variablesStructureSupplier());
    }
    get futureVariablesStructure() {
        throw new Error("No one knows what the future holds!");
    }
    set futureVariablesStructure(structure) {
        this._timeline.scheduleMutation(time => {
            this._time = this._checkTime = time;
            this._variablesStructure = structure;
            this._variables = null;
        });
    }
    get derivationFunction() {
        return this._derivationFunction;
    }
    get futureDerivationFunction() {
        throw new Error("No one knows what the future holds!");
    }
    set futureDerivationFunction(f) {
        this._timeline.scheduleMutation(time => {
            this._time = this._checkTime = time;
            this._derivationFunction = f;
        });
    }
    get variables() {
        return this._variables ?? (this._variables = this._variablesExtractor(this.variablesStructure));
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
    retain() {
        this.futureValue = this.value;
    }
    map(mapper) {
        return new Var(this._timeline, v => [v], v => v.value, () => this, (varValue, oldValue) => mapper(varValue, oldValue));
    }
    mappedTo(mapper) {
        return new Var(this._timeline, this._variablesExtractor, this._variablesEvaluator, this._variablesStructureSupplier, mapper);
    }
    initially(value) {
        return new Var(this._timeline, this._variablesExtractor, this._variablesEvaluator, this._variablesStructureSupplier, this._derivationFunction, value);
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
//# sourceMappingURL=time.js.map