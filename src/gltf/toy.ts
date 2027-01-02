import * as aether from "aether";
import * as gear from "gear";
import { xrCompatible } from "webgxx";
import { gltf, Matrix, StaticCamera } from "../djee/index.js";
import { Toy } from "../initializer.js";
import * as dragging from "../utils/dragging.js";
import { Palette2D } from "../utils/palette.js";
import * as xr from "../utils/xr.js";
import { CameraRotationDragging, CameraSlidingDragging as CameraSlideDragging, ModelRotationDragging, ScaleDragging, ZoomDragging } from "./dragging.js";
import { newViewFactory, Scene, View } from "./view.js";

type ModelIndexEntry = {
    name: string,
    screenshot: string,
    variants: {
      glTF: string,
      "glTF-Binary"?: string,
      "glTF-Draco"?: string,
      "glTF-Embedded"?: string
    }
}

export const gitHubRepo = "ghadeeras.github.io/tree/master/src/gltf"
export const huds = {
    "monitor": "monitor-button"
}

export function wires(): Toy {
    return {
        gitHubRepo,
        huds,
        video: null,
        init: () => init(true)
    }
}

export async function init(wires: boolean = false) {
    const loop = await GLTFToy.loop(wires)
    loop.run()
}

type ToyDescriptor = typeof GLTFToy.descriptor

type Snapshot = {
    modelMat: Matrix
    lightMat: Matrix
    cameraIndex: number;
    animationPaused: boolean;
};

class GLTFToy implements gear.loops.LoopLogic<ToyDescriptor> {

    static readonly descriptor = {
        input: {
            pointers: {
                canvas: {
                    element: "canvas"
                }
            },
            keys: {
                move: {
                    physicalKeys: [["KeyM"]],
                    virtualKeys: "#control-m",
                },
                rotate: {
                    physicalKeys: [["KeyR"]],
                    virtualKeys: "#control-r",
                },
                scale: {
                    physicalKeys: [["KeyS"]],
                    virtualKeys: "#control-s",
                },
                zoom: {
                    physicalKeys: [["KeyZ"]],
                    virtualKeys: "#control-z",
                },
                color: {
                    physicalKeys: [["KeyC"]],
                    virtualKeys: "#control-c",
                },
                roughnessFactor: {
                    physicalKeys: [["KeyH"]],
                    virtualKeys: "#control-h",
                },
                metallicFactor: {
                    physicalKeys: [["KeyT"]],
                    virtualKeys: "#control-t",
                },
                skyRotation: {
                    physicalKeys: [["KeyK"]],
                    virtualKeys: "#control-k",
                },
                load: {
                    physicalKeys: [["KeyL"]],
                    virtualKeys: "#control-l",
                },
                nextModel: {
                    physicalKeys: [["ArrowLeft"]],
                    virtualKeys: "#control-left",
                },
                previousModel: {
                    physicalKeys: [["ArrowRight"]],
                    virtualKeys: "#control-right",
                },
                nextCamera: {
                    physicalKeys: [["ArrowUp"]],
                    virtualKeys: "#control-up",
                },
                previousCamera: {
                    physicalKeys: [["ArrowDown"]],
                    virtualKeys: "#control-down",
                },
                xr: {
                    physicalKeys: [["KeyX"]],
                    virtualKeys: "#control-xr",
                },
            }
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
            styling: {
                pressedButton: "pressed"
            },
        },
    } satisfies gear.loops.LoopDescriptor
    
    private readonly modelNameElement = gear.required(document.getElementById("model-name"))
    private readonly statusElement = gear.required(document.getElementById("status"))
    private readonly cameraElement = gear.required(document.getElementById("camera"))
    private readonly modelSelectorElement = gear.required(document.getElementById("model-selector")) as HTMLSelectElement

    readonly rotationDragging = ModelRotationDragging.of(this.view.modelPose, this.view.camera)
    readonly translationDragging = CameraSlideDragging.of(this.view.camera)
    readonly scaleDragging = ScaleDragging.of(this.view.modelPose, this.view.camera)
    readonly zoomDragging = ZoomDragging.of(this.view.camera, 2)
    readonly colorDragging = gear.loops.draggingTarget(mapped(gear.property(this.view, "modelColor"), positionToColor), dragging.positionDragging)
    readonly lightPositionDragging = CameraRotationDragging.of(this.view.lightPose, this.view.camera)
    readonly roughnessFactorDragging = gear.loops.draggingTarget(mapped(gear.property(this.view, "roughnessFactor"), ([_, y]) => (y + 1) / 2), dragging.positionDragging)
    readonly metallicFactorDragging = gear.loops.draggingTarget(mapped(gear.property(this.view, "metallicFactor"), ([_, y]) => (y + 1) / 2), dragging.positionDragging)

    private _modelIndex = 0
    private _cameraIndex = 0
    private _model: gltf.compiler.CompiledModel | null = null

    private xrSession: xr.XRealitySession | null = null

    private glbFileSelector = gear.FileSelector.create().disallowMultipleFiles().ofType("model/gltf-binary")

    private constructor(private models: [string, string, string][], private view: View, private xrSwitch: xr.XRSwitch | null) {
        const modelIndex = Math.abs(models.findIndex(([n, _]) => n === "DamagedHelmet"));
        models.forEach(([modelName, _], i) => {
            const option = new Option(modelName, modelName, i === modelIndex, i === modelIndex);
            this.modelSelectorElement.appendChild(option)
        })
        this.modelIndex = modelIndex
        this.modelSelectorElement.onchange = () => {
            const modelIndex = models.findIndex(([modelName, _]) => modelName === this.modelSelectorElement.value)
            if (modelIndex >= 0) {
                this.modelIndex = modelIndex
            }
        }
        this.view.modelColor = [1, 1, 1, 1]
        this.view.roughnessFactor = 1.0
        this.view.metallicFactor = 1.0
        if (xrSwitch && xrCompatible(this.view.device.wrapped)) {
            gear.required(document.getElementById("xr")).style.removeProperty("visibility")
        }
        this.view.canvas.addEventListener("dragover", e => e.preventDefault())
        this.view.canvas.addEventListener("drop", e => this.importDraggedFile(e))
    }

    static async loop(wires: boolean): Promise<gear.loops.Loop> {
        const modelIndexResponse = await fetch("https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Models/master/2.0/model-index.json")
        const models: [string, string, string][] = (await modelIndexResponse.json() as ModelIndexEntry[])
            .map(entry => gltfSampleUrls(entry))
        models.unshift(
            localUrls("ScalarFieldIn"),
            localUrls("ScalarField"),
            localUrls("ScalarFieldOut"),
            localUrls("SculptTorso"),
        )

        const viewFactory = await newViewFactory("canvas", wires)
        const view = viewFactory()
        const xrSwitch = await xr.XRSwitch.create()
    
        return gear.loops.newLoop(new GLTFToy(models, view, xrSwitch), GLTFToy.descriptor)
    }

    inputWiring(inputs: gear.loops.LoopInputs<ToyDescriptor>, outputs: gear.loops.LoopOutputs<ToyDescriptor>, controller: gear.loops.LoopController): gear.loops.LoopInputWiring<ToyDescriptor> {
        return {
            pointers: {
                canvas: { defaultDraggingTarget: this.rotationDragging }
            },
            keys: {
                move: { onPressed: () => inputs.pointers.canvas.draggingTarget = this.translationDragging }, 
                rotate: { onPressed: () => inputs.pointers.canvas.draggingTarget = this.rotationDragging }, 
                scale: { onPressed: () => inputs.pointers.canvas.draggingTarget = this.scaleDragging }, 
                zoom: { onPressed: () => inputs.pointers.canvas.draggingTarget = this.zoomDragging }, 
                color: { onPressed: () => inputs.pointers.canvas.draggingTarget = this.colorDragging }, 
                roughnessFactor: { onPressed: () => inputs.pointers.canvas.draggingTarget = this.roughnessFactorDragging }, 
                metallicFactor: { onPressed: () => inputs.pointers.canvas.draggingTarget = this.metallicFactorDragging }, 
                skyRotation: { onPressed: () => inputs.pointers.canvas.draggingTarget = this.lightPositionDragging }, 
                nextModel: { onPressed: () => this.modelIndex-- }, 
                previousModel: { onPressed: () => this.modelIndex++ },
                nextCamera: { onPressed: () => this.cameraIndex++ }, 
                previousCamera: { onPressed: () => this.cameraIndex-- },
                xr: { onReleased: () => this.toggleXR(controller) },
                load: { onReleased: () => this.importModelFromFile() }
            }
        }
    }

    outputWiring(): gear.loops.LoopOutputWiring<ToyDescriptor> {
        return {
            onRender: () => {
                if (this.xrSession === null && this._model !== null) {
                    this.view.draw(this._model)
                }
            },
            canvases: {
                scene: { onResize: () => this.view.resize() }
            }
        }
        
    }

    animate(): void {
    }

    get modelIndex() {
        return this._modelIndex
    }

    set modelIndex(i: number) {
        this._modelIndex = (i + this.models.length) % this.models.length
        const [name, uri, fallbackUri] = this.models[this._modelIndex]
        this.modelNameElement.innerText = name + (uri !== fallbackUri ? " (GLB)" : " (GLTF)")
        this.modelSelectorElement.value = name
        this.statusElement.innerText = "Loading Model ..."
        const modelPromise = fallbackUri === uri ? this.loadModel(uri) : this.loadModel(uri)
            .catch(reason => {
                console.error(reason)
                console.log("Falling from: " + uri)
                console.log("... back to: " + fallbackUri)
                this.modelNameElement.innerText = name + " (GLTF)"
                return this.loadModel(fallbackUri)
            })
        modelPromise.then(model => {
                this.statusElement.innerText = "Rendering Model ..."
                this.cameraElement.innerText = `1 / ${model.scene.cameras.length}`
                this._cameraIndex = 0
            })
            .catch(reason => {
                console.error(reason)
                this.statusElement.innerText = "Failed to load model!"
            })
    }
    
    get cameraIndex() {
        return this._cameraIndex
    }

    set cameraIndex(i: number) {
        if (this._model === null) {
            return
        }
        const cameras = this._model.model.scene.cameras;
        this._cameraIndex = (i + cameras.length) % cameras.length
        this.view.camera.copyFrom(cameras[this._cameraIndex])
        this.cameraElement.innerText = `${this._cameraIndex + 1} / ${cameras.length}`
    }
    
    private importDraggedFile(e: DragEvent) {
        if (e.dataTransfer) {
            e.preventDefault()
            const item = e.dataTransfer.items[0]
            const file = item.kind === "file" ? item.getAsFile() : null
            if (file !== null) {
                this.importModel(URL.createObjectURL(file))
            } else {
                item.getAsString(url => this.importModel(url))   
            }
        }
    }

    private async importModelFromFile() {
        const [file] = await this.glbFileSelector.select()
        if (file !== undefined) {
            this.importModel(URL.createObjectURL(file));
        }
    }

    private importModel(uri: string) {
        this.modelNameElement.innerText = "Imported"
        this.statusElement.innerText = "Loading Model ..."
        this.loadModel(uri)
            .then(model => {
                this.statusElement.innerText = "Rendering Model ..."
                this.cameraElement.innerText = `1 / ${model.scene.cameras.length}`
            })
            .catch(reason => {
                console.error(reason)
                this.statusElement.innerText = "Failed to load model!"
            })
    }
    
    private async loadModel(modelUri: string): Promise<gltf.model.Model> {
        const model = await gltf.model.Model.fetch(modelUri);
        if (this._model !== null) {
            this._model.destroy();
            this._model = null;
        }
        this._model = await this.view.gltfCompiler.compile(model);
        this.view.camera.copyFrom(model.scene.cameras[0])
        this.view.modelPose.varMatrix.futureValue = Matrix.identity()
        this.view.lightPose.varMatrix.futureValue = model.scene.cameras[0].pose.modelMatrix.withoutTranslation
        return model
    }

    private async toggleXR(controller: gear.loops.LoopController) {
        if (this.xrSwitch !== null) {
            if (this.xrSession !== null) {
                this.xrSession.end()
                this.xrSession = null
            } else {
                this.xrSession = await this.xrTurnOn(this.xrSwitch, controller, this.view.device.wrapped);
                this.xrStartAnimation(this.xrSession, controller);
            }
        }
    }

    private async xrTurnOn(xrSwitch: xr.XRSwitch, controller: gear.loops.LoopController, device: GPUDevice) {
        const snapshot = this.snapshot(controller);
        const listeners: xr.XRealitySessionListeners = {
            end: () => this.restore(snapshot, controller),
            select: e => this.modelIndex += e.inputSource.handedness == "left" ? +1 : -1,
            squeeze: e => this.modelIndex += e.inputSource.handedness == "right" ? +1 : -1,
        };
        controller.animationPaused = true
        return await xrSwitch.turnOn(["local", "viewer"], device, listeners);
    }

    private xrTarget: Scene["target"]

    private xrStartAnimation(xrSession: xr.XRealitySession, controller: gear.loops.LoopController) {
        controller.animationPaused = true;
        this.cameraIndex = -1;
        const device = this.view.device;
        const format = device.webgpu.gpu.getPreferredCanvasFormat();
        xrSession.context.configure({ device: device.wrapped, format: format })
        const colorTexture = xrSession.context.getCurrentTexture()
        const xrTarget = {
            colorTexture,
            multiSampledTexture: device.wrapped.createTexture({ 
                format, 
                size: [colorTexture.width, colorTexture.height ], 
                usage: GPUTextureUsage.RENDER_ATTACHMENT,
                sampleCount: 4,
            }),
            depthTexture: device.wrapped.createTexture({ 
                format: "depth24plus", 
                size: [colorTexture.width, colorTexture.height ], 
                usage: GPUTextureUsage.RENDER_ATTACHMENT,
                sampleCount: 4,
            }),
        }
        this.xrTarget = xrTarget
        xrSession.startAnimation(frames => {
            xrTarget.colorTexture = xrSession.context.getCurrentTexture()
            this.xrRender(frames)
        });
    }

    private xrMatrix = Matrix.from([
        1, 0,  0.0, 0,
        0, 1,  0.0, 0,
        0, 0, -0.5, 0,
        0, 0,  0.5, 1
    ])

    private xrRender(frames: xr.XRealityFrame[]) {
        if (this._model === null) {
            return
        }
        const modelCenteringMatrix = this._model.model.scene.centeringMatrix
        const scenes = frames.map(frame => {
            const camera = StaticCamera.create(
                Matrix.from(frame.view.transform.inverse.matrix), 
                this.xrMatrix.mul(Matrix.from(frame.view.projectionMatrix)), 
                frame.viewport
            )

            const matrices = [...frame.wrapped.session.inputSources]
                .sort((s1, s2) => s1.handedness < s2.handedness ? 1 : s1.handedness == s2.handedness ? 0 : -1)
                .map(s => frame.wrapped.getPose(s.targetRaySpace, frame.space))
                .map((p, i) => p !== undefined 
                    ? Matrix.from(p.transform.matrix) 
                    : Matrix.translation(0, 0, i === 0 ? -2 : 100)
                )
            const modelMat = matrices[0] !== undefined 
                ? matrices[0].mul(Matrix.scaling(0.125)).mul(modelCenteringMatrix) 
                : Matrix.translation(0, 0, -2)
            const lightMat = matrices[1] !== undefined 
                ? camera.view.mul(matrices[1]) 
                : Matrix.translation(0, 0, 100)

            return {
                target: this.xrTarget,
                state: { camera, modelMat, lightMat },
                viewport: [frame.viewport.x, frame.viewport.y, frame.viewport.width, frame.viewport.height]
            } satisfies Scene
        })
        this.view.draw(this._model, scenes);
    }

    private snapshot(controller: gear.loops.LoopController): Snapshot {
        return {
            cameraIndex: this.cameraIndex,
            modelMat: this.view.modelPose.varMatrix.value,
            lightMat: this.view.lightPose.varMatrix.value,
            animationPaused: controller.animationPaused
        };
    }

    private restore(snapshot: Snapshot, controller: gear.loops.LoopController) {
        this.cameraIndex = snapshot.cameraIndex;
        this.view.modelPose.varMatrix.futureValue = snapshot.modelMat;
        this.view.lightPose.varMatrix.futureValue = snapshot.lightMat;
        controller.animationPaused = snapshot.animationPaused;
        this.view.resize()
        if (this.xrTarget !== undefined) {
            this.xrTarget.multiSampledTexture.destroy()
            this.xrTarget.colorTexture.destroy()
            this.xrTarget.depthTexture.destroy()
            this.xrTarget = undefined
        }
    }

}

function localUrls(name: string): [string, string, string] {
    const url = new URL(`/models/${name}.gltf`, window.location.href).href;
    return [name, url, url];
}

function gltfSampleUrls(entry: ModelIndexEntry): [string, string, string] {
    const fallbackUrl = `https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Models/master/2.0/${entry.name}/glTF/${entry.variants.glTF}`;
    const glbVariant = entry.variants["glTF-Binary"];
    return [
        entry.name,
        glbVariant !== undefined ? `https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Models/master/2.0/${entry.name}/glTF-Binary/${glbVariant}` : fallbackUrl,
        fallbackUrl
    ];
}

function mapped<A>(property: gear.Property<A>, mapper: gear.Mapper<gear.loops.PointerPosition, A>): gear.Property<gear.loops.PointerPosition> {
    const pos: [gear.loops.PointerPosition] = [[0, 0]]
    return {
        getter: () => pos[0],
        setter: b => {
            pos[0] = b
            property.setter(mapper(b))
        }
    }
}

const redVec  : aether.Vec2 = [-1, -1];
const greenVec: aether.Vec2 = [ 0,  1];
const blueVec : aether.Vec2 = [ 1, -1];
const palette = new Palette2D(redVec, greenVec, blueVec)

function positionToColor(vec: gear.loops.PointerPosition): aether.Vec4 {
    const [red, green, blue] = palette.toColor(vec)
    return [...aether.vec3.scale([red, green, blue], 1 / Math.max(red, green, blue)), 1.0];
}
