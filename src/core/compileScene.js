/**
 * `renderer.compileAsync`, without the console warning three logs when it has
 * nothing to wait for.
 *
 * compileAsync looks the extension up with
 * `extensions.get('KHR_parallel_shader_compile')`, and `get` logs
 * "THREE.WebGLRenderer: KHR_parallel_shader_compile extension not supported."
 * on any browser that lacks it. In headless Chromium (SwiftShader), booting the
 * merged build, that was the boot's only `THREE.` warning, and the e2e boot test
 * counts every such warning as a defect.
 *
 * Without the extension there is nothing to wait for. three marks every program
 * ready as soon as it is created (WebGLProgram: `programReady` starts as
 * `!rendererExtensionParallelShaderCompile`), so compileAsync amounts to
 * `compile()` plus one 10 ms timer. Calling `compile()` directly does the same
 * work and logs nothing. `extensions.has` is three's lookup that does not warn.
 *
 * A renderer that cannot say whether it has the extension (a test double with
 * no `extensions`) keeps compileAsync. Either way `compile()` runs synchronously
 * inside this call, so a caller may restore render targets or materials as soon
 * as it returns, and a throw from compiling is thrown here, not as a rejection.
 *
 * @param {import('three').WebGLRenderer} renderer
 * @param {import('three').Object3D} scene
 * @param {import('three').Camera} camera
 * @returns {Promise<import('three').Object3D>} resolves once the programs can be used
 */
export function compileScene(renderer, scene, camera) {
  if (renderer.extensions?.has?.('KHR_parallel_shader_compile') === false) {
    renderer.compile(scene, camera);
    return Promise.resolve(scene);
  }
  return renderer.compileAsync(scene, camera);
}
