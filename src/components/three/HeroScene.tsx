import { Component, Suspense, useEffect, useMemo, useRef, type ReactNode } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import {
  Environment,
  Float,
  Lightformer,
  MeshDistortMaterial,
  Sparkles,
} from "@react-three/drei";
import * as THREE from "three";
import type { SceneVariant } from "../../lib/domain";

type SceneProps = { accent: string; accent2: string; variant?: SceneVariant };

/* ================================================================== */
/*  Shared                                                            */
/* ================================================================== */

function Dust({ color }: { color: string }) {
  const ref = useRef<THREE.Points>(null);
  const positions = useMemo(() => {
    const count = 650;
    const arr = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const r = 2.4 + Math.random() * 4.2;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      arr[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      arr[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta) * 0.7;
      arr[i * 3 + 2] = r * Math.cos(phi);
    }
    return arr;
  }, []);

  useFrame((state, delta) => {
    if (!ref.current) return;
    ref.current.rotation.y += delta * 0.012;
    ref.current.rotation.x = Math.sin(state.clock.elapsedTime * 0.05) * 0.08;
  });

  return (
    <points ref={ref}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      <pointsMaterial
        size={0.022}
        color={color}
        transparent
        opacity={0.5}
        sizeAttenuation
        depthWrite={false}
        blending={THREE.AdditiveBlending}
      />
    </points>
  );
}

function Parallax({ children }: { children: ReactNode }) {
  const group = useRef<THREE.Group>(null);
  useFrame((state, delta) => {
    const g = group.current;
    if (!g) return;
    const px = state.pointer.x;
    const py = state.pointer.y;
    g.rotation.y = THREE.MathUtils.damp(g.rotation.y, px * 0.26, 2.5, delta);
    g.rotation.x = THREE.MathUtils.damp(g.rotation.x, -py * 0.18, 2.5, delta);
    g.position.x = THREE.MathUtils.damp(g.position.x, px * 0.12, 2.5, delta);
    g.position.y = THREE.MathUtils.damp(g.position.y, py * 0.07, 2.5, delta);
  });
  return <group ref={group}>{children}</group>;
}

function Satellite({
  radius,
  speed,
  y,
  size,
  phase,
  color,
}: {
  radius: number;
  speed: number;
  y: number;
  size: number;
  phase: number;
  color: string;
}) {
  const ref = useRef<THREE.Mesh>(null);
  useFrame((state) => {
    if (!ref.current) return;
    const t = state.clock.elapsedTime * speed + phase;
    ref.current.position.set(
      Math.cos(t) * radius,
      y + Math.sin(t * 1.4) * 0.14,
      Math.sin(t) * radius,
    );
  });
  return (
    <mesh ref={ref} position={[radius, y, 0]}>
      <sphereGeometry args={[size, 16, 16]} />
      <meshBasicMaterial color={color} />
    </mesh>
  );
}

/* ================================================================== */
/*  Orbit — product / full-stack                                      */
/* ================================================================== */

function OrbScene({ accent, accent2 }: SceneProps) {
  const satellites = useMemo(
    () => [
      { radius: 2.05, speed: 0.4, y: 0.7, size: 0.035, phase: 0 },
      { radius: 2.35, speed: -0.28, y: -0.5, size: 0.028, phase: 2.1 },
      { radius: 1.85, speed: 0.55, y: 0.1, size: 0.022, phase: 4.2 },
    ],
    [],
  );

  return (
    <Parallax>
      <group>
        <Float speed={1.4} rotationIntensity={0.35} floatIntensity={0.8}>
          <mesh>
            <icosahedronGeometry args={[1.42, 48]} />
            <MeshDistortMaterial
              color="#0a0a0d"
              metalness={1}
              roughness={0.13}
              envMapIntensity={2.6}
              distort={0.3}
              speed={1.15}
            />
          </mesh>

          <mesh scale={1.02}>
            <icosahedronGeometry args={[1.42, 3]} />
            <meshBasicMaterial
              color={accent}
              wireframe
              transparent
              opacity={0.055}
              depthWrite={false}
            />
          </mesh>

          <mesh rotation={[0.6, 0.2, 0.9]}>
            <torusGeometry args={[2.1, 0.006, 8, 240]} />
            <meshBasicMaterial color={accent} transparent opacity={0.55} />
          </mesh>
          <mesh rotation={[1.35, -0.4, 0.15]}>
            <torusGeometry args={[2.43, 0.004, 8, 240]} />
            <meshBasicMaterial color={accent2} transparent opacity={0.28} />
          </mesh>
        </Float>

        {satellites.map((s, i) => (
          <Satellite key={i} {...s} color={i % 2 ? accent2 : accent} />
        ))}
      </group>
    </Parallax>
  );
}

/* ================================================================== */
/*  Network — cloud infrastructure & neural mesh                      */
/* ================================================================== */

type Vec3 = [number, number, number];

function NetworkScene({
  accent,
  accent2,
  dense,
}: SceneProps & { dense: boolean }) {
  const graph = useMemo(() => {
    let nodes: Vec3[];
    if (dense) {
      nodes = [[0, 0, 0]];
      const count = 30;
      for (let i = 0; i < count; i++) {
        const y = 1 - (i / (count - 1)) * 2;
        const radial = Math.sqrt(Math.max(0, 1 - y * y));
        const theta = i * 2.399963;
        const radius = 1.75 + (i % 4) * 0.1;
        nodes.push([
          Math.cos(theta) * radial * radius,
          y * radius * 0.92,
          Math.sin(theta) * radial * radius,
        ]);
      }
    } else {
      nodes = [
        [0, 0, 0],
        [1.95, 0.72, 0.15],
        [-1.85, 0.58, -0.2],
        [1.3, -0.72, 0.92],
        [-1.36, -0.9, 0.62],
        [0.1, 1.52, -0.62],
        [0.16, -1.52, -0.5],
        [2.05, -0.12, -0.8],
        [-2.05, 0.02, 0.72],
      ];
    }

    const edges: [number, number][] = [];
    if (dense) {
      for (let i = 1; i < nodes.length; i++) {
        if (i % 3 === 0) edges.push([0, i]);
        for (let j = i + 1; j < nodes.length; j++) {
          const dx = nodes[i][0] - nodes[j][0];
          const dy = nodes[i][1] - nodes[j][1];
          const dz = nodes[i][2] - nodes[j][2];
          if (dx * dx + dy * dy + dz * dz < 1.35 && edges.length < 74) {
            edges.push([i, j]);
          }
        }
      }
    } else {
      for (let i = 1; i < nodes.length; i++) edges.push([0, i]);
      for (let i = 1; i < nodes.length; i++) {
        const next = i === nodes.length - 1 ? 1 : i + 1;
        if (i % 2 === 1) edges.push([i, next]);
      }
    }

    const linePositions = new Float32Array(edges.length * 6);
    edges.forEach(([a, b], i) => {
      linePositions.set(nodes[a], i * 6);
      linePositions.set(nodes[b], i * 6 + 3);
    });
    return { nodes, edges, linePositions };
  }, [dense]);

  const lineGeometry = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(graph.linePositions, 3));
    return geo;
  }, [graph]);

  const pulses = useMemo(
    () =>
      graph.edges
        .filter(([a]) => a === 0)
        .slice(0, dense ? 7 : 5)
        .map(([a, b], i) => ({
          a: graph.nodes[a],
          b: graph.nodes[b],
          speed: 0.18 + (i % 4) * 0.05,
          offset: (i * 0.19) % 1,
          color: i % 2 ? accent2 : accent,
        })),
    [graph, dense, accent, accent2],
  );

  return (
    <Parallax>
      <group>
        <Float speed={1.1} rotationIntensity={0.22} floatIntensity={0.55}>
          <mesh>
            <icosahedronGeometry args={[dense ? 0.32 : 0.76, dense ? 2 : 40]} />
            {dense ? (
              <meshBasicMaterial color={accent} transparent opacity={0.16} wireframe />
            ) : (
              <MeshDistortMaterial
                color="#08080b"
                metalness={1}
                roughness={0.16}
                envMapIntensity={2.4}
                distort={0.16}
                speed={0.7}
              />
            )}
          </mesh>

          {!dense && (
            <mesh scale={1.07}>
              <icosahedronGeometry args={[0.78, 2]} />
              <meshBasicMaterial
                color={accent}
                wireframe
                transparent
                opacity={0.22}
                depthWrite={false}
              />
            </mesh>
          )}

          <lineSegments geometry={lineGeometry}>
            <lineBasicMaterial
              color={accent}
              transparent
              opacity={dense ? 0.16 : 0.3}
              depthWrite={false}
            />
          </lineSegments>

          {graph.nodes.slice(1).map((node, i) => (
            <group key={i} position={node}>
              <mesh>
                <sphereGeometry args={[dense ? 0.034 : 0.068, 14, 14]} />
                <meshBasicMaterial color={i % 3 === 0 ? accent2 : accent} />
              </mesh>
              {!dense && (
                <mesh rotation={[i * 0.7, i * 0.4, 0]}>
                  <boxGeometry args={[0.24, 0.24, 0.24]} />
                  <meshBasicMaterial
                    color={i % 2 ? accent2 : accent}
                    wireframe
                    transparent
                    opacity={0.24}
                    depthWrite={false}
                  />
                </mesh>
              )}
            </group>
          ))}

          <mesh rotation={[1.2, 0.3, 0.2]}>
            <torusGeometry args={[dense ? 2.22 : 2.32, 0.004, 8, 240]} />
            <meshBasicMaterial color={accent} transparent opacity={0.24} />
          </mesh>
          <mesh rotation={[0.35, 1.1, 0.9]}>
            <torusGeometry args={[dense ? 1.95 : 2.6, 0.003, 8, 220]} />
            <meshBasicMaterial color={accent2} transparent opacity={0.15} />
          </mesh>

          {pulses.map((p, i) => (
            <Pulse key={i} {...p} />
          ))}
        </Float>
      </group>
    </Parallax>
  );
}

function Pulse({
  a,
  b,
  speed,
  offset,
  color,
}: {
  a: Vec3;
  b: Vec3;
  speed: number;
  offset: number;
  color: string;
}) {
  const ref = useRef<THREE.Mesh>(null);
  useFrame((state) => {
    if (!ref.current) return;
    const t = (state.clock.elapsedTime * speed + offset) % 1;
    ref.current.position.set(
      a[0] + (b[0] - a[0]) * t,
      a[1] + (b[1] - a[1]) * t,
      a[2] + (b[2] - a[2]) * t,
    );
    const s = 0.55 + Math.sin(t * Math.PI) * 0.8;
    ref.current.scale.setScalar(s);
  });
  return (
    <mesh ref={ref} position={a}>
      <sphereGeometry args={[0.042, 12, 12]} />
      <meshBasicMaterial color={color} />
    </mesh>
  );
}

/* ================================================================== */
/*  Stack — frontend, backend, mobile                                 */
/* ================================================================== */

function makePanelTexture(accent: string, accent2: string): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 320;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#0a0a0f";
  ctx.fillRect(0, 0, 512, 320);

  ctx.fillStyle = "#15151d";
  ctx.fillRect(0, 0, 512, 34);
  [accent, accent2, "rgba(255,255,255,.22)"].forEach((color, i) => {
    ctx.beginPath();
    ctx.fillStyle = color;
    ctx.arc(20 + i * 16, 17, 4, 0, Math.PI * 2);
    ctx.fill();
  });

  ctx.fillStyle = "#0f0f16";
  ctx.fillRect(0, 34, 96, 286);
  for (let i = 0; i < 7; i++) {
    ctx.fillStyle = i === 1 ? accent : "rgba(255,255,255,.14)";
    ctx.fillRect(18, 62 + i * 26, i === 1 ? 52 : 38, 5);
  }

  ctx.fillStyle = "rgba(255,255,255,.08)";
  ctx.fillRect(124, 58, 164, 12);
  ctx.fillStyle = accent2;
  ctx.fillRect(124, 84, 92, 7);

  const cards = [
    { x: 124, y: 112, w: 112, h: 72, color: accent },
    { x: 248, y: 112, w: 112, h: 72, color: accent2 },
    { x: 372, y: 112, w: 112, h: 72, color: "rgba(255,255,255,.16)" },
  ];
  cards.forEach((c) => {
    ctx.fillStyle = "rgba(255,255,255,.045)";
    ctx.fillRect(c.x, c.y, c.w, c.h);
    ctx.strokeStyle = "rgba(255,255,255,.1)";
    ctx.strokeRect(c.x + 0.5, c.y + 0.5, c.w - 1, c.h - 1);
    ctx.fillStyle = c.color;
    ctx.fillRect(c.x + 12, c.y + 14, 34, 5);
    ctx.fillStyle = "rgba(255,255,255,.22)";
    ctx.fillRect(c.x + 12, c.y + 30, 70, 4);
    ctx.fillRect(c.x + 12, c.y + 42, 52, 4);
  });

  let y = 208;
  for (let i = 0; i < 5; i++) {
    ctx.fillStyle = "rgba(255,255,255,.1)";
    ctx.fillRect(124, y, 70, 5);
    ctx.fillStyle = i % 3 === 0 ? accent : "rgba(255,255,255,.24)";
    ctx.fillRect(206, y, 80 + (i % 3) * 34, 5);
    y += 19;
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function StackScene({ accent, accent2 }: SceneProps) {
  const texture = useMemo(() => makePanelTexture(accent, accent2), [accent, accent2]);
  const panels = useMemo(
    () => [
      { pos: [0, 0, 0.3] as Vec3, rot: [0.03, -0.06, 0] as Vec3, scale: 1.12 },
      { pos: [-1.72, 0.55, -0.9] as Vec3, rot: [0.02, 0.42, -0.02] as Vec3, scale: 0.82 },
      { pos: [1.68, -0.42, -0.7] as Vec3, rot: [0.04, -0.42, 0.02] as Vec3, scale: 0.84 },
      { pos: [0.15, 1.5, -1.7] as Vec3, rot: [-0.12, 0.08, 0.02] as Vec3, scale: 0.66 },
      { pos: [-0.1, -1.52, -1.45] as Vec3, rot: [0.12, -0.1, -0.03] as Vec3, scale: 0.7 },
    ],
    [],
  );

  return (
    <Parallax>
      <group>
        <Float speed={1.2} rotationIntensity={0.2} floatIntensity={0.6}>
          {panels.map((panel, i) => (
            <group key={i} position={panel.pos} rotation={panel.rot} scale={panel.scale}>
              <mesh position={[0, 0, -0.025]} scale={1.03}>
                <planeGeometry args={[2.0, 1.25]} />
                <meshBasicMaterial
                  color={i % 2 ? accent2 : accent}
                  transparent
                  opacity={0.12}
                  depthWrite={false}
                />
              </mesh>
              <mesh>
                <planeGeometry args={[1.95, 1.22]} />
                <meshBasicMaterial map={texture} toneMapped={false} />
              </mesh>
            </group>
          ))}

          <mesh rotation={[1.25, 0.2, 0.3]}>
            <torusGeometry args={[2.65, 0.004, 8, 240]} />
            <meshBasicMaterial color={accent} transparent opacity={0.3} />
          </mesh>
          <mesh rotation={[0.4, 1.2, 0.8]}>
            <torusGeometry args={[2.3, 0.003, 8, 220]} />
            <meshBasicMaterial color={accent2} transparent opacity={0.18} />
          </mesh>
        </Float>

        {[0, 1, 2].map((i) => (
          <Satellite
            key={i}
            radius={2.2 + i * 0.12}
            speed={0.24 + i * 0.1}
            y={0.5 - i * 0.5}
            size={0.028}
            phase={i * 2.1}
            color={i % 2 ? accent2 : accent}
          />
        ))}
      </group>
    </Parallax>
  );
}

/* ================================================================== */
/*  Design — chrome ribbon                                            */
/* ================================================================== */

function DesignScene({ accent, accent2 }: SceneProps) {
  return (
    <Parallax>
      <group>
        <Float speed={1.25} rotationIntensity={0.4} floatIntensity={0.8}>
          <mesh rotation={[0.4, 0.2, 0.1]}>
            <torusKnotGeometry args={[1.02, 0.36, 240, 36, 2, 3]} />
            <meshPhysicalMaterial
              color="#0b0b0f"
              metalness={1}
              roughness={0.12}
              clearcoat={1}
              clearcoatRoughness={0.15}
              envMapIntensity={2.8}
            />
          </mesh>
          <mesh rotation={[0.4, 0.2, 0.1]} scale={1.06}>
            <torusKnotGeometry args={[1.02, 0.36, 120, 18, 2, 3]} />
            <meshBasicMaterial
              color={accent}
              wireframe
              transparent
              opacity={0.055}
              depthWrite={false}
            />
          </mesh>

          <mesh rotation={[1.15, 0.25, 0.4]}>
            <torusGeometry args={[2.2, 0.005, 8, 240]} />
            <meshBasicMaterial color={accent} transparent opacity={0.5} />
          </mesh>
          <mesh rotation={[0.55, 1.2, 0.9]}>
            <torusGeometry args={[2.55, 0.004, 8, 240]} />
            <meshBasicMaterial color={accent2} transparent opacity={0.25} />
          </mesh>
        </Float>

        {[0, 1, 2, 3].map((i) => (
          <Satellite
            key={i}
            radius={2.0 + i * 0.16}
            speed={0.22 + i * 0.07}
            y={0.9 - i * 0.55}
            size={0.03}
            phase={i * 1.7}
            color={i % 2 ? accent2 : accent}
          />
        ))}
      </group>
    </Parallax>
  );
}

/* ================================================================== */
/*  Scene shell                                                       */
/* ================================================================== */

function CameraRig({ variant }: { variant: SceneVariant }) {
  const { camera, size } = useThree();
  useEffect(() => {
    const base =
      size.width < 640 ? 7.4 : size.width < 1024 ? 6.7 : variant === "cloud" ? 6.4 : 6.15;
    camera.position.set(0, 0, base);
    camera.updateProjectionMatrix();
  }, [camera, size.width, variant]);
  return null;
}

function Scene({ accent, accent2, variant = "orbit" }: SceneProps) {
  return (
    <>
      <ambientLight intensity={0.25} />
      <directionalLight position={[3, 4, 5]} intensity={1.4} color="#ffffff" />
      <pointLight position={[-4, -2, 3]} intensity={12} color={accent} distance={12} />
      <pointLight position={[4, 2, -2]} intensity={9} color={accent2} distance={14} />

      <Environment resolution={256} frames={1}>
        <Lightformer form="rect" intensity={5} color="#ffffff" position={[0, 4, -5]} scale={[7, 3, 1]} />
        <Lightformer form="circle" intensity={4.5} color={accent} position={[-4, 1, 2]} scale={4} />
        <Lightformer form="circle" intensity={3.5} color={accent2} position={[4, -2, 2]} scale={3} />
        <Lightformer form="rect" intensity={2} color="#8aa0ff" position={[3, 3, 4]} scale={[2, 6, 1]} />
      </Environment>

      {variant === "cloud" && <NetworkScene accent={accent} accent2={accent2} dense={false} />}
      {variant === "neural" && <NetworkScene accent={accent} accent2={accent2} dense />}
      {variant === "stack" && <StackScene accent={accent} accent2={accent2} />}
      {variant === "design" && <DesignScene accent={accent} accent2={accent2} />}
      {variant === "orbit" && <OrbScene accent={accent} accent2={accent2} />}

      <Dust color={accent2} />
      <Sparkles
        count={38}
        scale={5.6}
        size={1.6}
        speed={0.24}
        color={accent}
        opacity={0.45}
      />
      <CameraRig variant={variant} />
    </>
  );
}

class SceneBoundary extends Component<
  { children: ReactNode; fallback: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export default function HeroScene({
  accent = "#ff7a3d",
  accent2 = "#ffc46b",
  variant = "orbit",
  className = "",
}: Partial<SceneProps> & { className?: string }) {
  const reduceMotion =
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  return (
    <div className={`scene ${className}`} aria-hidden="true">
      <SceneBoundary
        fallback={<div className="orb-fallback" style={{ "--orb": accent } as React.CSSProperties} />}
      >
        <Suspense
          fallback={<div className="orb-fallback" style={{ "--orb": accent } as React.CSSProperties} />}
        >
          <Canvas
            dpr={[1, 1.75]}
            frameloop={reduceMotion ? "demand" : "always"}
            camera={{ position: [0, 0, 6.15], fov: 42 }}
            gl={{ alpha: true, antialias: false, powerPreference: "high-performance" }}
            onCreated={({ gl }) => {
              gl.toneMapping = THREE.ACESFilmicToneMapping;
              gl.toneMappingExposure = 1.05;
              gl.setClearAlpha(0);
            }}
          >
            <Scene accent={accent} accent2={accent2} variant={variant} />
          </Canvas>
        </Suspense>
      </SceneBoundary>
    </div>
  );
}
