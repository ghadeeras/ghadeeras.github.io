import { vec2 } from "aether";
import * as gear from "gear";
import { timeline } from "../djee/time.js";
import { failure } from "../djee/utils.js";
import { Dragger } from "../gltf/dragging.js";
export const gitHubRepo = "ghadeeras.github.io/tree/master/src/springs";
export const huds = {
    "monitor": "monitor-button"
};
export async function init(wires = false) {
    const loop = SpringsToy.loop(wires);
    loop.run();
}
class SpringsToy {
    constructor(rows, columns = rows) {
        this.rows = rows;
        this.columns = columns;
        this.particles = [];
        this.springs = [];
        this.deltaTime = timeline.variable(0.01);
        const spacing = 2 / (Math.max(this.rows, this.columns) + 1);
        const mid = vec2.of((this.columns - 1) / 2, (this.rows - 1) / 2);
        for (let i = 0; i < this.columns; i++) {
            const edge1 = i === 0 || i === this.columns - 1;
            const row = [];
            for (let j = 0; j < this.rows; j++) {
                const edge2 = j === 0 || j === this.rows - 1;
                const xy = vec2.scale(vec2.sub([i, j], mid), spacing);
                const pinned = edge1 && edge2;
                const delta = pinned ? vec2.of(0, 0) : vec2.map(vec2.gen(Math.random)(), c => (c - 0.5) * spacing * 0.5);
                const particle = new Particle(this.deltaTime, 1, vec2.add(xy, delta));
                particle.pinned = pinned;
                row.push(particle);
            }
            this.particles.push(row);
        }
        for (let i = 0; i < this.columns; i++) {
            const row = [];
            for (let j = 0; j < this.rows; j++) {
                row.push(new Spring(spacing * 0.5, 1 / 512, 1, this.particles[i][j], [
                    i < this.columns - 1 ? [this.particles[i + 1][j]] : [],
                    i > 0 ? [this.particles[i - 1][j]] : [],
                    j < this.rows - 1 ? [this.particles[i][j + 1]] : [],
                    j > 0 ? [this.particles[i][j - 1]] : []
                ].flat()));
            }
            this.springs.push(row);
        }
        this.simulate();
    }
    static loop(wires) {
        return gear.loops.newLoop(new SpringsToy(48), SpringsToy.descriptor);
    }
    async simulate() {
        await timeline.future;
        for (let i = 0; i < this.columns; i++) {
            for (let j = 0; j < this.rows; j++) {
                const p = this.particles[i][j];
                if (p.pinned) {
                    continue;
                }
                const s = this.springs[i][j];
                if (p.acceleration.time <= s.acceleration.time) {
                    p.acceleration.futureValue = s.acceleration.value;
                }
            }
        }
        this.simulate();
    }
    inputWiring(inputs, outputs, controller) {
        return {
            pointers: {
                canvas: {
                    defaultDraggingTarget: new Dragger(p => new ParticleDragger(p, p => {
                        const canvas = outputs.canvases.scene.element;
                        const c = vec2.of(0.5 * canvas.width, 0.5 * canvas.height);
                        const s = Math.min(...c);
                        return vec2.div(vec2.sub(p, c), [s, -s]);
                    }, this.particles))
                }
            },
            keys: {}
        };
    }
    outputWiring(outputs) {
        return {
            onRender: () => {
                const canvas = outputs.canvases.scene.element;
                const context = canvas.getContext("2d") ?? failure("no 2d context!");
                const c = vec2.of(0.5 * canvas.width, 0.5 * canvas.height);
                const s = Math.min(...c);
                context.fillStyle = "white";
                context.fillRect(0, 0, canvas.width, canvas.height);
                context.fillStyle = "black";
                for (let i = 0; i < this.columns; i++) {
                    for (let j = 0; j < this.rows; j++) {
                        const particle = this.particles[i][j];
                        const p = particle.position.value;
                        const xy = vec2.add(c, vec2.mul(p, [s, -s]));
                        // context.beginPath()
                        // context.ellipse(...xy, 4, 4, 0, 0, 2 * Math.PI)
                        // context.fill()
                        if (i < this.columns - 1) {
                            const neighbor = this.particles[i + 1][j];
                            line(xy, neighbor);
                        }
                        if (j < this.rows - 1) {
                            const neighbor = this.particles[i][j + 1];
                            line(xy, neighbor);
                        }
                    }
                }
                function line(xy, neighbor) {
                    const n = neighbor.position.value;
                    const n_xy = vec2.add(c, vec2.mul(n, [s, -s]));
                    context.beginPath();
                    context.moveTo(...xy);
                    context.lineTo(...n_xy);
                    context.stroke();
                }
            },
            canvases: {
                scene: { onResize: () => { } }
            }
        };
    }
    animate() {
    }
}
SpringsToy.descriptor = {
    input: {
        pointers: {
            canvas: {
                element: "canvas"
            }
        },
    },
    output: {
        canvases: {
            scene: {
                element: "canvas"
            }
        },
        fps: {
            element: "fps-watch"
        },
    },
};
class Particle {
    constructor(deltaTime, mass, position = [0, 0], velocity = [0, 0], acceleration = [0, 0]) {
        this.deltaTime = deltaTime;
        this.mass = mass;
        this.pinned = false;
        this.acceleration = timeline.variable(acceleration);
        this.velocity = timeline
            .structure(() => ({ a: this.acceleration, dt: this.deltaTime }))
            .mappedTo(({ a, dt }, v) => vec2.add(vec2.scale(a, dt), v ?? velocity));
        this.position = timeline
            .structure(() => ({ a: this.acceleration, v: this.velocity, dt: this.deltaTime }))
            .mappedTo(({ a, v, dt }, p) => vec2.add(vec2.scale(vec2.add(vec2.scale(a, 0.5 * dt), v), dt), p ?? position));
    }
    pin() {
        this.pinned = true;
        this.position.retain();
        this.velocity.futureValue = [0, 0];
        this.acceleration.futureValue = [0, 0];
    }
}
class Spring {
    constructor(length, elasticity, friction, particle, neighbors) {
        this.length = length;
        this.elasticity = elasticity;
        this.friction = friction;
        this.particle = particle;
        this.neighbors = neighbors;
        const tensions = this.neighbors.map(neighbor => timeline
            .structure(() => ({ p: this.particle.position, n: neighbor.position }))
            .mappedTo(({ p, n }) => {
            const delta = vec2.sub(n, p);
            const distance = vec2.length(delta);
            const stretch = distance - this.length;
            const force = stretch / this.elasticity;
            return vec2.scale(delta, force / (distance + 0.0001));
        }));
        const frictionForce = particle.velocity.map(v => vec2.scale(v, -this.friction));
        const force = timeline
            .array(() => [frictionForce, ...tensions])
            .mappedTo(forces => forces.reduce((f1, f2) => vec2.add(f1, f2), [0, 0]));
        this.acceleration = force.map(f => vec2.scale(f, 1 / this.particle.mass));
    }
}
class ParticleDragger {
    constructor(fromPosition, xy, particles) {
        this.fromPosition = fromPosition;
        this.xy = xy;
        this.particle = particles[0][0];
        let minDist = Number.POSITIVE_INFINITY;
        for (let i = 0; i < particles.length; i++) {
            const row = particles[i];
            for (let j = 0; j < row.length; j++) {
                const particle = row[j];
                const dist = vec2.distance(xy(fromPosition), particle.position.value);
                if (dist < minDist) {
                    minDist = dist;
                    this.particle = particle;
                }
            }
        }
        this.oldPosition = this.particle.position.value;
        this.wasPinned = this.particle.pinned;
        this.particle.pin();
    }
    dragTo(toPosition) {
        this.particle.position.futureValue = this.xy(toPosition);
    }
    commit() {
        this.particle.pinned = this.wasPinned;
    }
    abort() {
        this.particle.position.futureValue = this.oldPosition;
        this.particle.pinned = this.wasPinned;
    }
}
//# sourceMappingURL=toy.js.map