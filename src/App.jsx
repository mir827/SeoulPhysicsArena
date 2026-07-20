import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { OrbitControls, Html, Line } from '@react-three/drei'
import { Physics, RigidBody, CuboidCollider } from '@react-three/rapier'
import * as THREE from 'three'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

const TESTS = [
  { id: 'water', icon: '≈', label: '물', detail: '고지대 방류 · 중력 · 장애물 우회' },
  { id: 'wind', icon: '↝', label: '바람', detail: '수목 · 깃발 · 먼지 · 소형 물체' },
  { id: 'collision', icon: '✦', label: '충돌', detail: '차량 질량 · 반발 · 마찰' },
  { id: 'drop', icon: '↓', label: '낙하', detail: '중력 · 질량 · 바닥 충돌' },
  { id: 'earthquake', icon: '⌁', label: '지진', detail: '구조 흔들림 · 손상 · 교통 정지' },
  { id: 'recovery', icon: '✚', label: '복구', detail: '우회 · 드론 · 작업 차량' },
]

const CAMERA_PRESETS = {
  overview: { position: [116, 110, 128], target: [0, 3, 0], label: '도시 전체' },
  river: { position: [-16, 28, 35], target: [-46, 3, -14], label: '한강 근접' },
  road: { position: [0, 24, 62], target: [0, 5, 29], label: '도로 추적' },
}

const seeded = (seed) => {
  const value = Math.sin(seed * 9187.31) * 43758.5453
  return value - Math.floor(value)
}

function CameraRig({ preset, revision }) {
  const { camera } = useThree()
  const controls = useRef()
  const goal = CAMERA_PRESETS[preset]
  const goalPosition = useMemo(() => new THREE.Vector3(...goal.position), [goal])
  const goalTarget = useMemo(() => new THREE.Vector3(...goal.target), [goal])
  const transitioning = useRef(true)

  useEffect(() => {
    transitioning.current = true
  }, [preset, revision])

  useFrame((_, delta) => {
    if (!transitioning.current || !controls.current) return
    const amount = 1 - Math.exp(-delta * 2.8)
    camera.position.lerp(goalPosition, amount)
    controls.current.target.lerp(goalTarget, amount)
    controls.current.update()
    if (camera.position.distanceToSquared(goalPosition) < .0025 && controls.current.target.distanceToSquared(goalTarget) < .001) {
      camera.position.copy(goalPosition)
      controls.current.target.copy(goalTarget)
      controls.current.update()
      transitioning.current = false
    }
  })

  return (
    <OrbitControls
      ref={controls}
      makeDefault
      enableDamping
      dampingFactor={0.07}
      minDistance={8}
      maxDistance={250}
      maxPolarAngle={Math.PI * 0.48}
      target={goal.target}
    />
  )
}

function Atmosphere({ timeSpeed }) {
  const light = useRef()
  const hemi = useRef()
  const { scene } = useThree()
  const phase = useRef(0.28)

  useFrame((_, delta) => {
    phase.current = (phase.current + delta * 0.006 * timeSpeed) % 1
    const daylight = THREE.MathUtils.smoothstep(Math.sin(phase.current * Math.PI * 2) * 0.5 + 0.5, 0.05, 0.82)
    const bg = new THREE.Color('#020817').lerp(new THREE.Color('#79b9df'), daylight)
    scene.background = bg
    scene.fog.color.copy(bg)
    if (light.current) {
      light.current.intensity = 0.15 + daylight * 2.4
      const angle = phase.current * Math.PI * 2
      light.current.position.set(Math.cos(angle) * 90, Math.max(8, Math.sin(angle) * 100), 45)
    }
    if (hemi.current) hemi.current.intensity = 0.18 + daylight * 1.3
    scene.userData.daylight = daylight
    scene.userData.time = phase.current
  })

  return (
    <>
      <hemisphereLight ref={hemi} color="#d9efff" groundColor="#0b1720" intensity={1} />
      <directionalLight
        ref={light}
        castShadow
        color="#fff0d0"
        intensity={2}
        position={[60, 90, 40]}
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-120}
        shadow-camera-right={120}
        shadow-camera-top={120}
        shadow-camera-bottom={-120}
      />
    </>
  )
}

function River() {
  const material = useRef()
  useFrame((state) => {
    if (material.current) material.current.uniforms.uTime.value = state.clock.elapsedTime
  })
  return (
    <mesh position={[0, 0.13, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
      <planeGeometry args={[210, 17, 80, 8]} />
      <shaderMaterial
        ref={material}
        transparent
        uniforms={{ uTime: { value: 0 } }}
        vertexShader={`
          uniform float uTime;
          varying float vWave;
          varying vec2 vUv;
          void main(){
            vUv = uv;
            vec3 p = position;
            float wave = sin(p.x * .24 + uTime * 1.8) * .12 + cos(p.y * .55 - uTime) * .07;
            p.z += wave;
            vWave = wave;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
          }
        `}
        fragmentShader={`
          uniform float uTime;
          varying float vWave;
          varying vec2 vUv;
          void main(){
            float lanes = smoothstep(.97, 1., sin((vUv.x * 65. + uTime * .25) * 3.14159) * .5 + .5);
            vec3 deep = vec3(.015, .19, .29);
            vec3 crest = vec3(.08, .55, .68);
            vec3 col = mix(deep, crest, vWave * 2.5 + .45) + lanes * .08;
            gl_FragColor = vec4(col, .9);
          }
        `}
      />
    </mesh>
  )
}

function GroundAndRoads({ disaster, recovering, quakeActive, damaged }) {
  const roads = useMemo(() => [
    { p: [0, .08, -30], s: [190, .12, 7] },
    { p: [0, .08, 30], s: [190, .12, 7] },
    { p: [-44, .09, 0], s: [7, .12, 110] },
    { p: [0, .09, 0], s: [7, .12, 110] },
    { p: [44, .09, 0], s: [7, .12, 110] },
  ], [])
  return (
    <group>
      <mesh receiveShadow position={[0, -0.15, 0]}>
        <boxGeometry args={[210, .3, 120]} />
        <meshStandardMaterial color="#21362f" roughness={1} />
      </mesh>
      {roads.map((road, i) => (
        <group key={i}>
          <mesh receiveShadow position={road.p}>
            <boxGeometry args={road.s} />
            <meshStandardMaterial color="#172029" roughness={.82} />
          </mesh>
          <mesh position={[road.p[0], .17, road.p[2]]}>
            <boxGeometry args={road.s[0] > road.s[2] ? [road.s[0] - 2, .025, .12] : [.12, .025, road.s[2] - 2]} />
            <meshBasicMaterial color="#d5c56a" />
          </mesh>
        </group>
      ))}
      {[-68, -22, 22, 68].map((x) => <Bridge key={x} x={x} quakeActive={quakeActive} damaged={damaged} />)}
      {(disaster || recovering) && <RoadClosure recovering={recovering} />}
      <River />
    </group>
  )
}

function Bridge({ x, quakeActive, damaged }) {
  const structure = useRef()
  const response = useRef({ displacement: 0, velocity: 0, tilt: 0, tiltVelocity: 0 })
  const vulnerable = x === 22

  useFrame((state, delta) => {
    if (!structure.current) return
    const dt = Math.min(delta, .033)
    const responseState = response.current
    const groundAcceleration = quakeActive
      ? (Math.sin(state.clock.elapsedTime * 23 + x * .08) * 18 + Math.sin(state.clock.elapsedTime * 37) * 7)
      : 0
    const targetTilt = damaged && vulnerable ? .095 : 0
    responseState.velocity += (-28 * responseState.displacement - 7.4 * responseState.velocity + groundAcceleration) * dt
    responseState.displacement += responseState.velocity * dt
    responseState.tiltVelocity += (-20 * (responseState.tilt - targetTilt) - 6.2 * responseState.tiltVelocity + groundAcceleration * .018) * dt
    responseState.tilt += responseState.tiltVelocity * dt
    structure.current.position.x = x + responseState.displacement * .12
    structure.current.position.y = 1 + Math.abs(responseState.displacement) * .025
    structure.current.rotation.z = responseState.tilt
    structure.current.rotation.x = responseState.displacement * .006
  })

  return (
    <group ref={structure} position={[x, 1, 0]}>
      <mesh castShadow receiveShadow>
        <boxGeometry args={[5, .65, 20]} />
        <meshStandardMaterial color={damaged && vulnerable ? '#76514e' : '#57616a'} metalness={.45} roughness={.55} />
      </mesh>
      {[-2, 2].map((dx) => (
        <group key={dx} position={[dx, 2.4, 0]}>
          <mesh castShadow>
            <boxGeometry args={[.25, 3.5, .3]} />
            <meshStandardMaterial color="#cbd6dc" metalness={.6} />
          </mesh>
          <Line points={[[0, 1.6, -9], [0, .1, 0], [0, 1.6, 9]]} color="#dceef5" lineWidth={1} />
        </group>
      ))}
    </group>
  )
}

function RoadClosure({ recovering }) {
  return (
    <group position={[0, .65, 30]}>
      {[-2.2, 0, 2.2].map((x) => (
        <group key={x} position={[x, 0, 0]}>
          <mesh castShadow>
            <boxGeometry args={[1.6, .65, .45]} />
            <meshStandardMaterial color={recovering ? '#f2b544' : '#ef594e'} />
          </mesh>
          <mesh position={[0, .02, .24]}>
            <boxGeometry args={[1.35, .13, .02]} />
            <meshBasicMaterial color="#fff4cf" />
          </mesh>
        </group>
      ))}
    </group>
  )
}

function Hills() {
  return (
    <group>
      {Array.from({ length: 18 }, (_, i) => {
        const x = -100 + i * 12
        const z = -56 + seeded(i + 2) * 8
        const h = 8 + seeded(i + 4) * 15
        return (
          <mesh key={i} position={[x, h * .3, z]} scale={[1.2, .65, 1]} castShadow receiveShadow>
            <dodecahedronGeometry args={[h, 1]} />
            <meshStandardMaterial color={i % 2 ? '#1d4f3a' : '#285e42'} roughness={1} flatShading />
          </mesh>
        )
      })}
    </group>
  )
}

function Buildings({ quakeActive, damaged, recovering }) {
  const group = useRef()
  const buildings = useMemo(() => {
    const items = []
    let id = 0
    for (let x = -88; x <= 88; x += 9) {
      for (let z = -48; z <= 48; z += 9) {
        if (Math.abs(z) < 12 || Math.abs(x % 44) < 6 || Math.abs(z - 30) < 6 || Math.abs(z + 30) < 6) continue
        const density = Math.abs(x) < 55 && Math.abs(z) < 45
        const h = (density ? 7 : 3) + seeded(id + 20) * (density ? 24 : 11)
        items.push({ id, x: x + seeded(id) * 2, z: z + seeded(id + 9) * 2, h, w: 3.8 + seeded(id + 4) * 2.7 })
        id++
      }
    }
    return items
  }, [])

  useFrame((state) => {
    if (!group.current) return
    const t = state.clock.elapsedTime
    if (quakeActive) {
      group.current.position.x = Math.sin(t * 24) * .42
      group.current.position.z = Math.cos(t * 31) * .27
    } else {
      group.current.position.x = THREE.MathUtils.lerp(group.current.position.x, 0, .12)
      group.current.position.z = THREE.MathUtils.lerp(group.current.position.z, 0, .12)
    }
  })

  return (
    <group ref={group}>
      {buildings.map((b) => {
        const isDamaged = damaged && b.id % 17 === 0
        const repair = recovering ? .45 : 1
        return (
          <group
            key={b.id}
            position={[b.x, b.h / 2, b.z]}
            rotation={[0, 0, isDamaged ? (b.id % 2 ? .14 : -.16) * repair : 0]}
          >
            <mesh castShadow receiveShadow>
              <boxGeometry args={[b.w, b.h, b.w]} />
              <meshStandardMaterial color={b.id % 3 === 0 ? '#73858e' : b.id % 3 === 1 ? '#586b76' : '#8a8178'} roughness={.62} metalness={.15} />
            </mesh>
            <mesh position={[0, 0, b.w / 2 + .012]}>
              <planeGeometry args={[b.w * .72, b.h * .84]} />
              <meshStandardMaterial color="#214b68" emissive="#83d9ff" emissiveIntensity={.12 + (b.id % 5) * .08} roughness={.35} />
            </mesh>
            {isDamaged && <mesh position={[0, b.h * .34, b.w / 2 + .03]} rotation={[0, 0, .5]}>
              <planeGeometry args={[.18, b.w * .7]} />
              <meshBasicMaterial color="#1b1110" />
            </mesh>}
          </group>
        )
      })}
    </group>
  )
}

function Landmarks() {
  return (
    <group>
      <group position={[-72, 10, -49]}>
        <mesh castShadow position={[0, -4.5, 0]}>
          <coneGeometry args={[12, 9, 20]} />
          <meshStandardMaterial color="#31533d" flatShading />
        </mesh>
        <mesh castShadow position={[0, 8, 0]}>
          <cylinderGeometry args={[.42, .9, 22, 12]} />
          <meshStandardMaterial color="#d9e2e6" metalness={.6} />
        </mesh>
        <mesh position={[0, 7, 0]}>
          <cylinderGeometry args={[2.2, 2.2, 2.2, 18]} />
          <meshStandardMaterial color="#5dc4db" emissive="#54c7e2" emissiveIntensity={.75} />
        </mesh>
        <mesh position={[0, 21, 0]}>
          <coneGeometry args={[.35, 6, 10]} />
          <meshStandardMaterial color="#f4f7f8" />
        </mesh>
        <Html position={[0, 25, 0]} center distanceFactor={34}><span className="world-label">N서울타워</span></Html>
      </group>
      <group position={[72, 0, 37]}>
        {[0, 5, 11, 18, 26, 35].map((y, i) => (
          <mesh key={i} castShadow position={[0, y + (i + 1) * 1.8, 0]}>
            <cylinderGeometry args={[Math.max(.8, 4.8 - i * .65), 5.5 - i * .7, 4 + i * .8, 4]} />
            <meshStandardMaterial color="#9fc4d3" emissive="#a8e4ff" emissiveIntensity={.12} metalness={.45} roughness={.28} />
          </mesh>
        ))}
        <Html position={[0, 51, 0]} center distanceFactor={34}><span className="world-label">잠실 스카이라인</span></Html>
      </group>
      <group position={[-20, 0, -35]}>
        <mesh castShadow position={[0, 2.2, 0]}>
          <boxGeometry args={[12, 4.2, 5]} />
          <meshStandardMaterial color="#a54332" />
        </mesh>
        <mesh castShadow position={[0, 4.8, 0]} rotation={[0, Math.PI / 4, 0]}>
          <cylinderGeometry args={[5.6, 5.6, 2.2, 4]} />
          <meshStandardMaterial color="#31494b" />
        </mesh>
        <Html position={[0, 8, 0]} center distanceFactor={34}><span className="world-label">도심 역사축</span></Html>
      </group>
    </group>
  )
}

const routes = [
  { axis: 'x', fixed: -30, min: -94, max: 94 },
  { axis: 'x', fixed: 30, min: -94, max: 94 },
  { axis: 'z', fixed: -44, min: -52, max: 52 },
  { axis: 'z', fixed: 0, min: -52, max: 52 },
  { axis: 'z', fixed: 44, min: -52, max: 52 },
]

function Traffic({ activeTest, disaster, recovering, timeSpeed }) {
  const refs = useRef([])
  const cars = useMemo(() => Array.from({ length: 42 }, (_, i) => ({
    id: i,
    route: routes[i % routes.length],
    speed: 5 + seeded(i + 80) * 6,
    progress: seeded(i + 92),
    color: ['#ff5d4d', '#f5c84d', '#47b7d6', '#e7edf2', '#334a68'][i % 5],
  })), [])

  useFrame((_, delta) => {
    cars.forEach((car, i) => {
      const mesh = refs.current[i]
      if (!mesh) return
      const route = car.route
      const span = route.max - route.min
      const slowed = activeTest === 'earthquake' ? .12 : disaster && !recovering ? .45 : 1
      car.progress = (car.progress + (delta * car.speed * slowed * Math.max(.25, timeSpeed)) / span) % 1
      let value = route.min + car.progress * span
      let lane = i % 2 ? 1.45 : -1.45
      if (disaster && route.axis === 'x' && route.fixed === 30 && Math.abs(value) < 16) lane += recovering ? 2.3 : 6
      if (route.axis === 'x') {
        mesh.position.set(value, .75, route.fixed + lane)
        mesh.rotation.y = i % 2 ? -Math.PI / 2 : Math.PI / 2
      } else {
        mesh.position.set(route.fixed + lane, .75, value)
        mesh.rotation.y = i % 2 ? Math.PI : 0
      }
      if (activeTest === 'earthquake') mesh.rotation.z = Math.sin(performance.now() * .02 + i) * .05
      else mesh.rotation.z *= .8
    })
  })

  return (
    <group>
      {cars.map((car, i) => (
        <group key={car.id} ref={(el) => { refs.current[i] = el }}>
          <mesh castShadow>
            <boxGeometry args={[1.15, .48, 2.15]} />
            <meshStandardMaterial color={car.color} metalness={.3} roughness={.45} />
          </mesh>
          <mesh position={[0, .38, -.15]}>
            <boxGeometry args={[.9, .34, 1.1]} />
            <meshStandardMaterial color="#a9d5e4" metalness={.4} />
          </mesh>
          <mesh position={[0, .04, -1.09]}>
            <boxGeometry args={[.65, .16, .03]} />
            <meshBasicMaterial color="#ef3c3c" />
          </mesh>
        </group>
      ))}
    </group>
  )
}

function WindField({ strength, direction, active }) {
  const arrows = useRef([])
  const treeRefs = useRef([])
  const dustRef = useRef()
  const particles = useMemo(() => {
    const p = new Float32Array(180 * 3)
    for (let i = 0; i < 180; i++) {
      p[i * 3] = -90 + seeded(i + 170) * 180
      p[i * 3 + 1] = .5 + seeded(i + 190) * 9
      p[i * 3 + 2] = -48 + seeded(i + 210) * 96
    }
    return p
  }, [])
  const vector = useMemo(() => new THREE.Vector3(Math.cos(direction), 0, Math.sin(direction)), [direction])

  useFrame((state, delta) => {
    const force = active ? strength : strength * .12
    treeRefs.current.forEach((tree, i) => {
      if (!tree) return
      tree.rotation.z = Math.sin(state.clock.elapsedTime * 2 + i) * .025 + vector.x * force * .012
      tree.rotation.x = vector.z * force * .012
    })
    arrows.current.forEach((arrow, i) => {
      if (!arrow) return
      arrow.position.x += vector.x * delta * (3 + force)
      arrow.position.z += vector.z * delta * (3 + force)
      if (Math.abs(arrow.position.x) > 98 || Math.abs(arrow.position.z) > 53) {
        arrow.position.x = -vector.x * 92 + (i % 7) * 3
        arrow.position.z = -vector.z * 48 + (i % 5) * 4
      }
      arrow.rotation.y = -direction + Math.PI / 2
    })
    if (dustRef.current) {
      const attr = dustRef.current.geometry.attributes.position
      for (let i = 0; i < attr.count; i++) {
        attr.array[i * 3] += vector.x * delta * force * .75
        attr.array[i * 3 + 2] += vector.z * delta * force * .75
        if (Math.abs(attr.array[i * 3]) > 100) attr.array[i * 3] *= -.92
        if (Math.abs(attr.array[i * 3 + 2]) > 55) attr.array[i * 3 + 2] *= -.9
      }
      attr.needsUpdate = true
    }
  })

  return (
    <group>
      {Array.from({ length: 32 }, (_, i) => {
        const x = -90 + seeded(i + 230) * 180
        const z = -45 + seeded(i + 260) * 90
        if (Math.abs(z) < 11) return null
        return (
          <group key={i} ref={(el) => { treeRefs.current[i] = el }} position={[x, 1.5, z]}>
            <mesh castShadow position={[0, -1, 0]}><cylinderGeometry args={[.13, .2, 2, 7]} /><meshStandardMaterial color="#63452d" /></mesh>
            <mesh castShadow position={[0, .4, 0]}><coneGeometry args={[.8, 2.7, 8]} /><meshStandardMaterial color="#2f704b" /></mesh>
          </group>
        )
      })}
      <Flag strength={active ? strength : strength * .2} direction={direction} />
      <points ref={dustRef} visible={active && strength > .4}>
        <bufferGeometry><bufferAttribute attach="attributes-position" args={[particles, 3]} /></bufferGeometry>
        <pointsMaterial color="#d8c59a" size={.22} transparent opacity={.48} depthWrite={false} />
      </points>
      {active && Array.from({ length: 18 }, (_, i) => (
        <mesh key={i} ref={(el) => { arrows.current[i] = el }} position={[-80 + i * 8, 6 + (i % 4) * 2, -42 + (i % 6) * 14]}>
          <coneGeometry args={[.16, 2.5, 6]} />
          <meshBasicMaterial color="#8ce7ff" transparent opacity={.55} />
        </mesh>
      ))}
    </group>
  )
}

function Flag({ strength, direction }) {
  const mesh = useRef()
  const base = useRef()
  useEffect(() => {
    if (mesh.current) base.current = Float32Array.from(mesh.current.geometry.attributes.position.array)
  }, [])
  useFrame((state) => {
    if (!mesh.current || !base.current) return
    const attr = mesh.current.geometry.attributes.position
    for (let i = 0; i < attr.count; i++) {
      const x = base.current[i * 3]
      attr.array[i * 3 + 2] = base.current[i * 3 + 2] + Math.sin(x * 5 + state.clock.elapsedTime * (3 + strength)) * .12 * strength
    }
    attr.needsUpdate = true
    mesh.current.rotation.y = -direction
  })
  return (
    <group position={[-52, 5.2, -16]}>
      <mesh position={[0, -2.7, 0]} castShadow><cylinderGeometry args={[.06, .09, 7, 8]} /><meshStandardMaterial color="#d7dee2" metalness={.7} /></mesh>
      <mesh ref={mesh} position={[1.45, .55, 0]} castShadow>
        <planeGeometry args={[3, 1.8, 16, 5]} />
        <meshStandardMaterial color="#f4f5f6" side={THREE.DoubleSide} />
      </mesh>
      <mesh position={[1.2, .6, .03]}><circleGeometry args={[.5, 24]} /><meshBasicMaterial color="#d63b42" /></mesh>
      <mesh position={[1.2, .6, -.03]} rotation={[0, Math.PI, 0]}><circleGeometry args={[.5, 24]} /><meshBasicMaterial color="#2c5da8" /></mesh>
    </group>
  )
}

function WaterRelease({ trigger }) {
  const mesh = useRef()
  const count = 110
  const data = useRef([])
  const dummy = useMemo(() => new THREE.Object3D(), [])
  const obstacles = useMemo(() => [
    { x: -49, z: -19, r: 3 },
    { x: -36, z: -14, r: 3.8 },
    { x: -23, z: -9, r: 2.8 },
  ], [])

  const reset = useCallback(() => {
    data.current = Array.from({ length: count }, (_, i) => ({
      p: new THREE.Vector3(-67 + seeded(i + 310) * 5, 14 + seeded(i + 330) * 7, -25 + seeded(i + 350) * 7),
      v: new THREE.Vector3((seeded(i + 370) - .5) * 1.5, -1, (seeded(i + 390) - .5) * 1.2),
      delay: seeded(i + 410) * 2.5,
    }))
  }, [])
  useEffect(reset, [trigger, reset])

  useFrame((_, delta) => {
    if (!mesh.current || !trigger) return
    const dt = Math.min(delta, .033)
    data.current.forEach((drop) => {
      if (drop.delay > 0) { drop.delay -= dt; return }
      drop.v.y -= 9.81 * dt
      drop.v.x += 1.5 * dt
      drop.v.z += .32 * dt
      drop.p.addScaledVector(drop.v, dt)
      const terrainHeight = drop.p.z < -10 ? Math.max(.25, 8 - (drop.p.x + 67) * .12) : .32
      if (drop.p.y < terrainHeight) {
        drop.p.y = terrainHeight
        drop.v.y *= -.16
        drop.v.x = Math.max(drop.v.x, 2.2)
        drop.v.multiplyScalar(.992)
      }
      obstacles.forEach((o) => {
        const dx = drop.p.x - o.x
        const dz = drop.p.z - o.z
        const d = Math.hypot(dx, dz)
        if (d < o.r && drop.p.y < 5) {
          const nx = dx / Math.max(d, .01)
          const nz = dz / Math.max(d, .01)
          drop.p.x = o.x + nx * o.r
          drop.p.z = o.z + nz * o.r
          const dot = drop.v.x * nx + drop.v.z * nz
          drop.v.x -= 1.7 * dot * nx
          drop.v.z -= 1.7 * dot * nz
        }
      })
      if (drop.p.x > 20 || drop.p.y < -4) {
        drop.p.set(-65 + seeded(Math.random() * 99) * 3, 16 + seeded(Math.random() * 121) * 4, -23 + seeded(Math.random() * 77) * 4)
        drop.v.set(0, -1, 0)
      }
    })
    data.current.forEach((drop, i) => {
      dummy.position.copy(drop.p)
      dummy.scale.setScalar(.2 + seeded(i) * .22)
      dummy.updateMatrix()
      mesh.current.setMatrixAt(i, dummy.matrix)
    })
    mesh.current.instanceMatrix.needsUpdate = true
  })

  if (!trigger) return null
  return (
    <group>
      <instancedMesh ref={mesh} args={[null, null, count]} castShadow>
        <sphereGeometry args={[1, 8, 8]} />
        <meshStandardMaterial color="#28b8df" transparent opacity={.78} roughness={.2} metalness={.08} />
      </instancedMesh>
      {obstacles.map((o, i) => (
        <mesh key={i} position={[o.x, 2, o.z]} castShadow>
          <dodecahedronGeometry args={[o.r, 0]} />
          <meshStandardMaterial color="#52635c" roughness={1} />
        </mesh>
      ))}
    </group>
  )
}

function CrashTest({ trigger }) {
  const a = useRef()
  const b = useRef()
  useEffect(() => {
    if (!trigger) return
    const timer = setTimeout(() => {
      a.current?.setLinvel({ x: 13, y: 0, z: 0 }, true)
      b.current?.setLinvel({ x: -9, y: 0, z: 0 }, true)
      a.current?.setAngvel({ x: 0, y: 0, z: 0 }, true)
      b.current?.setAngvel({ x: 0, y: 0, z: 0 }, true)
    }, 80)
    return () => clearTimeout(timer)
  }, [trigger])
  if (!trigger) return null
  return (
    <group>
      <RigidBody key={`a-${trigger}`} ref={a} position={[-17, 1.2, 30]} mass={1.1} restitution={.32} friction={.75} colliders="cuboid">
        <TestCar color="#ff5c4d" />
      </RigidBody>
      <RigidBody key={`b-${trigger}`} ref={b} position={[17, 1.2, 30]} mass={2.7} restitution={.18} friction={.9} colliders="cuboid">
        <TestCar color="#4caee8" scale={1.18} />
      </RigidBody>
    </group>
  )
}

function TestCar({ color, scale = 1 }) {
  return (
    <group scale={scale}>
      <mesh castShadow><boxGeometry args={[2.7, .8, 1.45]} /><meshStandardMaterial color={color} metalness={.35} /></mesh>
      <mesh position={[0, .56, 0]}><boxGeometry args={[1.2, .5, 1.15]} /><meshStandardMaterial color="#b9e2ee" /></mesh>
    </group>
  )
}

function DropTest({ trigger }) {
  if (!trigger) return null
  const objects = [
    { p: [-9, 24, 18], size: 1, mass: .4, color: '#f1c64b', shape: 'sphere' },
    { p: [-3, 28, 18], size: 1.6, mass: 2.2, color: '#ef694e', shape: 'box' },
    { p: [5, 34, 18], size: 2.1, mass: 6, color: '#58b9df', shape: 'box' },
    { p: [12, 39, 18], size: 1.25, mass: 1.1, color: '#a785e7', shape: 'sphere' },
  ]
  return objects.map((o, i) => (
    <RigidBody key={`${trigger}-${i}`} position={o.p} mass={o.mass} restitution={o.shape === 'sphere' ? .72 : .18} friction={.65} colliders={o.shape === 'sphere' ? 'ball' : 'cuboid'}>
      <mesh castShadow>
        {o.shape === 'sphere' ? <sphereGeometry args={[o.size, 20, 20]} /> : <boxGeometry args={[o.size * 1.4, o.size, o.size]} />}
        <meshStandardMaterial color={o.color} metalness={.2} roughness={.48} />
      </mesh>
      <Html position={[0, o.size + .8, 0]} center distanceFactor={22}><span className="mass-tag">{o.mass} kg</span></Html>
    </RigidBody>
  ))
}

function WindObjects({ strength, direction, active }) {
  const refs = useRef([])
  useFrame(() => {
    if (!active) return
    const force = { x: Math.cos(direction) * strength * .05, y: strength * .006, z: Math.sin(direction) * strength * .05 }
    refs.current.forEach((body) => body?.applyImpulse(force, true))
  })
  return (
    <group>
      {Array.from({ length: 8 }, (_, i) => (
        <RigidBody key={i} ref={(el) => { refs.current[i] = el }} position={[-38 + i * 2.2, 1.1 + (i % 3), -18]} mass={.15 + i * .04} restitution={.55} colliders="cuboid">
          <mesh castShadow rotation={[seeded(i), seeded(i + 1), seeded(i + 2)]}>
            <boxGeometry args={[.45 + seeded(i) * .4, .18, .55]} />
            <meshStandardMaterial color={i % 2 ? '#d9c89a' : '#c5d6d8'} />
          </mesh>
        </RigidBody>
      ))}
    </group>
  )
}

function RecoveryFleet({ active, progress }) {
  const drones = useRef([])
  const trucks = useRef([])
  useFrame((state) => {
    if (!active) return
    drones.current.forEach((drone, i) => {
      if (!drone) return
      const t = state.clock.elapsedTime * (.6 + i * .08)
      drone.position.set(Math.sin(t + i) * 28, 12 + Math.sin(t * 2) * 2, 25 + Math.cos(t + i) * 16)
      drone.rotation.y = -t
    })
    trucks.current.forEach((truck, i) => {
      if (!truck) return
      truck.position.x = -75 + ((state.clock.elapsedTime * 7 + i * 22) % 150)
    })
  })
  if (!active) return null
  return (
    <group>
      {Array.from({ length: 4 }, (_, i) => (
        <group key={`d${i}`} ref={(el) => { drones.current[i] = el }}>
          <mesh castShadow><boxGeometry args={[1.3, .25, .7]} /><meshStandardMaterial color="#f6ca4d" metalness={.45} /></mesh>
          <mesh position={[0, -.7, 0]}><coneGeometry args={[.18, 1.6, 12]} /><meshBasicMaterial color="#8cecff" transparent opacity={.22} /></mesh>
          {[[-.8,0,-.55],[.8,0,-.55],[-.8,0,.55],[.8,0,.55]].map((p, j) => <mesh key={j} position={p} rotation={[0,0,Math.PI/2]}><cylinderGeometry args={[.32,.32,.04,12]} /><meshStandardMaterial color="#1a2730" /></mesh>)}
        </group>
      ))}
      {Array.from({ length: 3 }, (_, i) => (
        <group key={`t${i}`} ref={(el) => { trucks.current[i] = el }} position={[-60 + i * 18, .9, 32.2]}>
          <mesh castShadow><boxGeometry args={[3.2, 1.2, 1.5]} /><meshStandardMaterial color="#f2a936" /></mesh>
          <mesh position={[1.2, .75, 0]}><boxGeometry args={[1, .8, 1.4]} /><meshStandardMaterial color="#e2f2f4" /></mesh>
        </group>
      ))}
      <Html position={[0, 10, 30]} center distanceFactor={35}>
        <div className="repair-beacon"><span style={{ width: `${progress}%` }} />복구 {Math.round(progress)}%</div>
      </Html>
    </group>
  )
}

function EarthquakeRubble({ damaged, recovering }) {
  if (!damaged) return null
  return (
    <group>
      {Array.from({ length: 12 }, (_, i) => (
        <RigidBody key={i} type={recovering ? 'kinematicPosition' : 'dynamic'} position={[-15 + seeded(i + 500) * 30, 1 + seeded(i + 510) * 6, 23 + seeded(i + 520) * 13]} mass={.4 + seeded(i) * 1.5} colliders="cuboid">
          <mesh castShadow scale={recovering ? Math.max(.08, 1 - i * .07) : 1}>
            <boxGeometry args={[.5 + seeded(i) * 1.5, .4 + seeded(i + 1), .5 + seeded(i + 2)]} />
            <meshStandardMaterial color="#665f59" roughness={1} />
          </mesh>
        </RigidBody>
      ))}
    </group>
  )
}

function PhysicsFloor() {
  return (
    <RigidBody type="fixed" colliders={false}>
      <CuboidCollider args={[105, .15, 60]} position={[0, -.15, 0]} friction={.82} restitution={.12} />
    </RigidBody>
  )
}

function CityScene({ controls }) {
  const waterTrigger = controls.activeTest === 'water' ? controls.triggers.water : 0
  const collisionTrigger = controls.activeTest === 'collision' ? controls.triggers.collision : 0
  const dropTrigger = controls.activeTest === 'drop' ? controls.triggers.drop : 0
  return (
    <>
      <fog attach="fog" args={['#7fb5d2', 85, 245]} />
      <Atmosphere timeSpeed={controls.timeSpeed} />
      <CameraRig preset={controls.cameraPreset} revision={controls.cameraRevision} />
      <Physics gravity={[0, controls.gravity, 0]} timeStep="vary">
        <PhysicsFloor />
        <GroundAndRoads
          disaster={controls.damaged || controls.activeTest === 'water'}
          recovering={controls.recovering}
          quakeActive={controls.quakeActive}
          damaged={controls.damaged}
        />
        <Hills />
        <Buildings quakeActive={controls.quakeActive} damaged={controls.damaged} recovering={controls.recovering} />
        <Landmarks />
        <Traffic activeTest={controls.activeTest} disaster={controls.damaged || controls.activeTest === 'water'} recovering={controls.recovering} timeSpeed={controls.timeSpeed} />
        <WindField strength={controls.windStrength} direction={controls.windDirection} active={controls.activeTest === 'wind'} />
        <WindObjects strength={controls.windStrength} direction={controls.windDirection} active={controls.activeTest === 'wind'} />
        <WaterRelease trigger={waterTrigger} />
        <CrashTest trigger={collisionTrigger} />
        <DropTest trigger={dropTrigger} />
        <EarthquakeRubble damaged={controls.damaged} recovering={controls.recovering} />
        <RecoveryFleet active={controls.recovering} progress={controls.recoveryProgress} />
      </Physics>
      <mesh position={[0, -3, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[220, 64]} />
        <meshBasicMaterial color="#061019" />
      </mesh>
    </>
  )
}

function App() {
  const [activeTest, setActiveTest] = useState('idle')
  const [gravity, setGravity] = useState(-9.81)
  const [windStrength, setWindStrength] = useState(4)
  const [windDirection, setWindDirection] = useState(0.35)
  const [timeSpeed, setTimeSpeed] = useState(1)
  const [cameraPreset, setCameraPreset] = useState('overview')
  const [cameraRevision, setCameraRevision] = useState(0)
  const [quakeActive, setQuakeActive] = useState(false)
  const [damaged, setDamaged] = useState(false)
  const [recovering, setRecovering] = useState(false)
  const [recoveryProgress, setRecoveryProgress] = useState(0)
  const [eventLog, setEventLog] = useState(['시뮬레이션 준비 완료', '규칙 엔진: RAPier + custom flow'])
  const [triggers, setTriggers] = useState({ water: 0, collision: 0, drop: 0 })

  const addLog = useCallback((text) => {
    const stamp = new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    setEventLog((items) => [`${stamp}  ${text}`, ...items].slice(0, 5))
  }, [])

  const runTest = useCallback((id) => {
    setActiveTest(id)
    setCameraPreset(id === 'water' ? 'river' : id === 'collision' || id === 'drop' ? 'road' : 'overview')
    setCameraRevision((revision) => revision + 1)
    setTriggers((old) => ({ ...old, ...(id === 'water' || id === 'collision' || id === 'drop' ? { [id]: old[id] + 1 } : {}) }))
    setRecovering(false)
    if (id === 'water') addLog('팔당 방향 고지대 수문 개방 — 유체 입자 방류')
    if (id === 'wind') addLog(`서풍장 가동 — 풍속 ${windStrength.toFixed(1)} m/s`)
    if (id === 'collision') addLog('질량 1.1 / 2.7 차량 충돌 시험 시작')
    if (id === 'drop') addLog(`낙하 시험 시작 — 중력 ${gravity.toFixed(2)} m/s²`)
    if (id === 'earthquake') {
      setQuakeActive(true)
      addLog('규모 6.4 지진파 입력 — 구조/교통 동역학 계산')
      window.setTimeout(() => { setDamaged(true); addLog('취약 구조물 손상 감지 — 도로 통제 전환') }, 2500)
      window.setTimeout(() => { setQuakeActive(false); addLog('주진동 종료 — 여진 감시 중') }, 7000)
    }
    if (id === 'recovery') {
      setRecovering(true)
      setRecoveryProgress(0)
      if (!damaged) setDamaged(true)
      addLog('복구 프로토콜 — 드론 4대·작업차 3대 배치')
    }
  }, [addLog, damaged, gravity, windStrength])

  useEffect(() => {
    if (!recovering) return
    const timer = window.setInterval(() => {
      setRecoveryProgress((p) => {
        const next = Math.min(100, p + 2)
        if (next >= 100) {
          window.clearInterval(timer)
          window.setTimeout(() => {
            setDamaged(false)
            setRecovering(false)
            setActiveTest('idle')
            addLog('복구 완료 — 통제 해제·정상 교통 복귀')
          }, 500)
        }
        return next
      })
    }, 160)
    return () => window.clearInterval(timer)
  }, [recovering, addLog])

  const active = TESTS.find((test) => test.id === activeTest)
  const controls = { activeTest, gravity, windStrength, windDirection, timeSpeed, cameraPreset, cameraRevision, quakeActive, damaged, recovering, recoveryProgress, triggers }

  return (
    <main className="app-shell">
      <Canvas shadows dpr={[1, 1.75]} camera={{ position: CAMERA_PRESETS.overview.position, fov: 45, near: .1, far: 500 }} gl={{ antialias: true, powerPreference: 'high-performance' }}>
        <CityScene controls={controls} />
      </Canvas>

      <header className="topbar">
        <div className="brand-block">
          <span className="brand-mark">S</span>
          <div><h1>SEOUL PHYSICS ARENA</h1><p>도시 디지털 트윈 · 규칙 기반 검증 환경</p></div>
        </div>
        <div className="system-status"><span className="pulse-dot" /> SIMULATION ONLINE <b>60 FPS TARGET</b></div>
      </header>

      <aside className="test-panel panel">
        <div className="panel-heading"><span>PHYSICS LAB</span><small>실험 선택</small></div>
        <div className="test-grid">
          {TESTS.map((test) => (
            <button key={test.id} className={activeTest === test.id ? 'active' : ''} onClick={() => runTest(test.id)} aria-label={`${test.label} 물리 테스트 실행`}>
              <span className="test-icon">{test.icon}</span>
              <span><strong>{test.label}</strong><small>{test.detail}</small></span>
            </button>
          ))}
        </div>
      </aside>

      <aside className="control-panel panel">
        <div className="panel-heading"><span>ENVIRONMENT</span><small>실시간 변수</small></div>
        <Control label="중력" value={gravity} min={-18} max={-1} step={.01} unit="m/s²" onChange={setGravity} />
        <Control label="바람 세기" value={windStrength} min={0} max={15} step={.1} unit="m/s" onChange={setWindStrength} />
        <Control label="바람 방향" value={windDirection * 180 / Math.PI} min={0} max={360} step={1} unit="°" onChange={(v) => setWindDirection(v * Math.PI / 180)} />
        <Control label="시간 속도" value={timeSpeed} min={.1} max={8} step={.1} unit="×" onChange={setTimeSpeed} />
      </aside>

      <section className="active-panel panel">
        <div className="active-label"><span className={active ? 'live' : ''} /> CURRENT TEST</div>
        <div className="active-content">
          <strong>{active ? `${active.icon} ${active.label} 검증` : '도시 관찰 모드'}</strong>
          <p>{active ? active.detail : '좌클릭 회전 · 우클릭 이동 · 휠 확대/축소'}</p>
        </div>
        <div className="metrics">
          <span><b>{gravity.toFixed(2)}</b>중력</span><span><b>{windStrength.toFixed(1)}</b>풍속</span><span><b>{damaged ? '주의' : '정상'}</b>도시 상태</span>
        </div>
      </section>

      <section className="camera-bar">
        <span>CAMERA</span>
        {Object.entries(CAMERA_PRESETS).map(([id, preset]) => (
          <button
            key={id}
            className={cameraPreset === id ? 'active' : ''}
            onClick={() => {
              setCameraPreset(id)
              setCameraRevision((revision) => revision + 1)
            }}
          >
            {preset.label}
          </button>
        ))}
      </section>

      <section className="event-log panel">
        <div className="panel-heading"><span>EVENT STREAM</span><small>최근 규칙 판정</small></div>
        {eventLog.map((entry, i) => <p key={`${entry}-${i}`}><i className={i === 0 ? 'hot' : ''} />{entry}</p>)}
      </section>

      <div className="map-key"><span><i className="river" />한강</span><span><i className="road" />간선도로</span><span><i className="damage" />통제/손상</span></div>
    </main>
  )
}

function Control({ label, value, min, max, step, unit, onChange }) {
  return (
    <label className="control-row">
      <span><b>{label}</b><output>{Number(value).toFixed(step < 1 ? 1 : 0)} {unit}</output></span>
      <input type="range" value={value} min={min} max={max} step={step} onChange={(event) => onChange(Number(event.target.value))} />
    </label>
  )
}

export default App
