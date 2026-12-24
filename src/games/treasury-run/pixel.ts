import * as THREE from 'three';

/** Dusk backdrop in the arcade's palette: violet to orange bands, low sun, stars and streaked clouds. */
export class DuskSky extends THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial> {
  constructor() {
    super(new THREE.SphereGeometry(3000, 32, 20), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, depthTest: false,
      vertexShader: `varying vec3 ray;
        void main() { ray = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `varying vec3 ray;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float noise(vec2 p) {
          vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
        }
        void main() {
          vec3 d = normalize(ray); float h = max(d.y, 0.0);
          vec3 color = mix(vec3(1.0, 0.42, 0.06), vec3(0.75, 0.1, 0.2), smoothstep(0.02, 0.16, h));
          color = mix(color, vec3(0.2, 0.035, 0.36), smoothstep(0.13, 0.36, h));
          color = mix(color, vec3(0.03, 0.012, 0.13), smoothstep(0.34, 0.8, h));
          vec3 sun = normalize(vec3(-0.75, 0.13, -0.65)); float facing = dot(d, sun);
          color += vec3(0.9, 0.3, 0.02) * pow(max(facing, 0.0), 14.0) * 0.6;
          vec2 plane = d.xz / (h + 0.12);
          float cloud = noise(plane * vec2(1.1, 2.6)) * 0.6 + noise(plane * vec2(2.7, 6.0) + 9.0) * 0.4;
          float cover = smoothstep(0.55, 0.62, cloud) * smoothstep(0.03, 0.12, h) * (1.0 - smoothstep(0.45, 0.75, h));
          color = mix(color, mix(vec3(0.9, 0.16, 0.12), vec3(0.42, 0.05, 0.36), smoothstep(0.08, 0.34, h)), cover * 0.8);
          if (facing > 0.993) color = vec3(1.0, 0.72, 0.12);
          vec2 cell = floor(d.xz * 160.0);
          color += step(0.9965, hash(cell)) * smoothstep(0.35, 0.6, h) * vec3(0.7, 0.65, 0.9);
          gl_FragColor = vec4(color, 1.0);
        }`,
    }));
    this.renderOrder = -1; this.frustumCulled = false;
  }
}

/** Draws the scene at pixel-art resolution with ink outlines and an ordered-dither colour ramp. */
export class PixelPass {
  private readonly target = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthTexture: new THREE.DepthTexture(1, 1),
  });
  private readonly material = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false,
    uniforms: {
      scene: { value: this.target.texture }, depth: { value: this.target.depthTexture },
      size: { value: new THREE.Vector2(1, 1) }, planes: { value: new THREE.Vector2(0.4, 3600) },
    },
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `uniform sampler2D scene, depth; uniform vec2 size, planes;
      float far(vec2 offset) {
        float z = texture2D(depth, (gl_FragCoord.xy + offset) / size).r * 2.0 - 1.0;
        return 2.0 * planes.x * planes.y / (planes.y + planes.x - z * (planes.y - planes.x));
      }
      float bayer(vec2 p) {
        vec2 a = mod(floor(p), 2.0), b = mod(floor(p / 2.0), 2.0);
        return (4.0 * mod(2.0 * a.x + 3.0 * a.y, 4.0) + mod(2.0 * b.x + 3.0 * b.y, 4.0)) / 16.0 - 0.47;
      }
      void main() {
        vec3 color = texture2D(scene, gl_FragCoord.xy / size).rgb;
        float c = far(vec2(0.0));
        float bend = max(far(vec2(1, 0)) + far(vec2(-1, 0)) - 2.0 * c, far(vec2(0, 1)) + far(vec2(0, -1)) - 2.0 * c);
        if (c < 900.0 && bend / c > 0.07) color *= 0.22;
        color = pow(clamp(color, 0.0, 1.0), vec3(1.0 / 2.2));
        color = mix(vec3(dot(color, vec3(0.3, 0.59, 0.11))), color, 1.18);
        color = floor(color * 13.0 + 0.5 + bayer(gl_FragCoord.xy) * 0.7) / 13.0;
        gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
      }`,
  });
  private readonly quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  constructor() { this.quad.frustumCulled = false; }

  setSize(width: number, height: number) {
    this.target.setSize(width, height); this.material.uniforms.size.value.set(width, height);
  }
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    this.material.uniforms.planes.value.set(camera.near, camera.far);
    renderer.setRenderTarget(this.target); renderer.render(scene, camera);
    renderer.setRenderTarget(null); renderer.render(this.quad, this.camera);
  }
  dispose() { this.target.depthTexture?.dispose(); this.target.dispose(); this.material.dispose(); this.quad.geometry.dispose(); }
}
