import * as THREE from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { SSAOPass } from 'three/addons/postprocessing/SSAOPass.js'
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'

export function createStudioPipeline(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, surface: HTMLElement) {
  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 })
  const composer = new EffectComposer(renderer, target)
  const renderPass = new RenderPass(scene, camera)
  const ao = new SSAOPass(scene, camera, 512, 512, 16)
  ao.kernelRadius = 0.16
  ao.minDistance = 0.0008
  ao.maxDistance = 0.035
  const bokeh = new BokehPass(scene, camera, { focus: 5, aperture: 0.0000015, maxblur: 0.0004 })
  // Keep the blur kernel's averaged alpha so the CSS studio backdrop shows through.
  bokeh.materialBokeh.fragmentShader = bokeh.materialBokeh.fragmentShader.replace('gl_FragColor.a = 1.0;', '')
  const output = new OutputPass()
  composer.addPass(renderPass)
  composer.addPass(ao)
  composer.addPass(bokeh)
  composer.addPass(output)
  let aoEnabled = false
  let depthOfField = false
  let lineWork = true

  return {
    resize(width: number, height: number) {
      composer.setSize(width, height)
      ao.setSize(Math.max(1, Math.round(width / 2)), Math.max(1, Math.round(height / 2)))
    },
    render(targetPosition: [number, number, number], shotIndex: number, hasWireWork: boolean) {
      const enhanced = surface.clientWidth >= 700
      lineWork = hasWireWork
      aoEnabled = enhanced && !lineWork
      depthOfField = enhanced && !lineWork && shotIndex >= 2 && shotIndex <= 5
      ao.enabled = aoEnabled
      bokeh.enabled = depthOfField
      scene.background = null
      if (!enhanced || lineWork) {
        renderer.render(scene, camera)
        return
      }
      bokeh.materialBokeh.uniforms.focus.value = camera.position.distanceTo(new THREE.Vector3(...targetPosition))
      composer.render()
    },
    getState() {
      return { ao: aoEnabled, depthOfField, lineWork, msaaSamples: target.samples, pipeline: lineWork ? 'direct-line-work' : 'RenderPass/SSAO/Bokeh/Output' }
    },
    dispose() {
      ao.dispose()
      bokeh.dispose()
      output.dispose()
      composer.dispose()
    },
  }
}
