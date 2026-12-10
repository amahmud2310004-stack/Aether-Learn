import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { Subject } from '../types/domain';

interface TotemScene3DProps {
  subjects: Subject[];
  selectedSubjectId?: number | null;
  onSelectSubject?: (subject: Subject) => void;
  compact?: boolean;
  className?: string;
  emptyMessage?: string;
}

interface TotemEntry {
  subject: Subject;
  group: THREE.Group;
  hitMesh: THREE.Mesh;
  emissiveMaterials: THREE.MeshStandardMaterial[];
  basePos: THREE.Vector3;
  spinBoost: number;
  hoverAmount: number;
  phase: number;
}

function detectSoftwareGl(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function buildSubjectTotem(subject: Subject): {
  group: THREE.Group;
  hitMesh: THREE.Mesh;
  emissiveMaterials: THREE.MeshStandardMaterial[];
} {
  const group = new THREE.Group();
  const accent = new THREE.Color(subject.color_accent || '#00F5D4');
  const darkMetal = new THREE.MeshStandardMaterial({
    color: 0x162036,
    metalness: 0.82,
    roughness: 0.24,
  });
  const satinFrame = new THREE.MeshStandardMaterial({
    color: 0x263452,
    metalness: 0.55,
    roughness: 0.52,
  });
  const glowCore = new THREE.MeshStandardMaterial({
    color: accent,
    emissive: accent,
    emissiveIntensity: 0.65,
    metalness: 0.35,
    roughness: 0.18,
  });
  const glowTrim = new THREE.MeshStandardMaterial({
    color: accent,
    emissive: accent,
    emissiveIntensity: 0.35,
    metalness: 0.78,
    roughness: 0.2,
  });

  const emissiveMaterials = [glowCore, glowTrim];

  if (subject.icon_theme === 'physics') {
    // 5-part Atomic Orbital Gyroscope
    const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.42, 1), glowCore);
    group.add(core);

    const ringGeo = new THREE.TorusGeometry(0.82, 0.045, 14, 48);
    const ring1 = new THREE.Mesh(ringGeo, darkMetal);
    ring1.rotation.set(Math.PI / 3, 0.2, 0);
    const ring2 = new THREE.Mesh(ringGeo, glowTrim);
    ring2.rotation.set(-Math.PI / 3, -0.4, 0.3);
    const ring3 = new THREE.Mesh(new THREE.TorusGeometry(0.64, 0.032, 12, 42), satinFrame);
    ring3.rotation.set(Math.PI / 2, 0.6, 0);
    group.add(ring1, ring2, ring3);

    const nodeGeo = new THREE.SphereGeometry(0.095, 14, 14);
    const n1 = new THREE.Mesh(nodeGeo, glowCore);
    n1.position.set(0.82, 0, 0);
    ring1.add(n1);
    const n2 = new THREE.Mesh(nodeGeo, glowCore);
    n2.position.set(-0.82, 0, 0);
    ring2.add(n2);
  } else if (subject.icon_theme === 'math') {
    // 5-part Hyperbolic Polyhedron & Equatorial Dial
    const inner = new THREE.Mesh(new THREE.DodecahedronGeometry(0.46, 0), glowCore);
    const outerGeo = new THREE.OctahedronGeometry(0.84, 0);
    const outerShell = new THREE.Mesh(
      outerGeo,
      new THREE.MeshStandardMaterial({
        color: 0x1d2642,
        metalness: 0.7,
        roughness: 0.28,
        transparent: true,
        opacity: 0.55,
      }),
    );
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(outerGeo),
      new THREE.LineBasicMaterial({ color: accent }),
    );
    const halo = new THREE.Mesh(new THREE.TorusGeometry(0.92, 0.03, 12, 48), darkMetal);
    halo.rotation.x = Math.PI / 2.4;
    const capTop = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.26, 6), glowTrim);
    capTop.position.y = 0.88;
    group.add(inner, outerShell, edges, halo, capTop);
  } else if (subject.icon_theme === 'biology') {
    // Composite Double-Helix Lattice
    const helixGroup = new THREE.Group();
    const beadGeo = new THREE.SphereGeometry(0.11, 14, 14);
    const rungGeo = new THREE.CylinderGeometry(0.028, 0.028, 0.72, 10);
    rungGeo.rotateZ(Math.PI / 2);

    for (let i = 0; i < 6; i++) {
      const y = (i - 2.5) * 0.26;
      const angle = i * 0.72;
      const row = new THREE.Group();
      row.position.y = y;
      row.rotation.y = angle;

      const left = new THREE.Mesh(beadGeo, i % 2 === 0 ? glowCore : darkMetal);
      left.position.x = -0.38;
      const right = new THREE.Mesh(beadGeo, i % 2 === 0 ? darkMetal : glowTrim);
      right.position.x = 0.38;
      const rung = new THREE.Mesh(rungGeo, satinFrame);

      row.add(left, right, rung);
      helixGroup.add(row);
    }
    const outerRing = new THREE.Mesh(new THREE.TorusGeometry(0.76, 0.032, 12, 48), glowTrim);
    outerRing.rotation.set(0.4, 0.3, 0);
    group.add(helixGroup, outerRing);
  } else {
    // Computer Science: Algorithmic Prism Matrix (6-part composite)
    const coreCube = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.56, 0.56), glowCore);
    coreCube.rotation.set(Math.PI / 4, Math.PI / 4, 0);

    const frameGeo = new THREE.BoxGeometry(0.92, 0.92, 0.92);
    const wire = new THREE.LineSegments(
      new THREE.EdgesGeometry(frameGeo),
      new THREE.LineBasicMaterial({ color: accent }),
    );
    const pillarGeo = new THREE.CylinderGeometry(0.045, 0.045, 0.95, 10);
    const offsets: Array<[number, number]> = [
      [-0.45, -0.45],
      [0.45, -0.45],
      [-0.45, 0.45],
      [0.45, 0.45],
    ];
    offsets.forEach(([x, z]) => {
      const p = new THREE.Mesh(pillarGeo, darkMetal);
      p.position.set(x, 0, z);
      group.add(p);
    });
    const reticle = new THREE.Mesh(new THREE.TorusGeometry(0.84, 0.035, 12, 4), glowTrim);
    reticle.rotation.x = Math.PI / 2;
    group.add(coreCube, wire, reticle);
  }

  // Dedicated invisible proxy collider for fast, accurate raycasting
  const hitMesh = new THREE.Mesh(
    new THREE.SphereGeometry(1.02, 12, 12),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  hitMesh.userData.subjectId = subject.id;
  group.add(hitMesh);

  return { group, hitMesh, emissiveMaterials };
}

export function TotemScene3D({
  subjects,
  selectedSubjectId = null,
  onSelectSubject,
  compact = false,
  className = '',
  emptyMessage,
}: TotemScene3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const onSelectRef = useRef(onSelectSubject);
  const selectedIdRef = useRef(selectedSubjectId);
  const [hoveredTitle, setHoveredTitle] = useState<string | null>(null);
  const [webglUnavailable, setWebglUnavailable] = useState(false);

  onSelectRef.current = onSelectSubject;
  selectedIdRef.current = selectedSubjectId;

  const subjectSignature = subjects
    .map((s) => `${s.id}:${s.icon_theme}:${s.color_accent}:${s.title}`)
    .join('|');

  useEffect(() => {
    const container = mountRef.current;
    if (!container || subjects.length === 0) return;

    let renderer: THREE.WebGLRenderer;
    const isSoftwareGl = detectSoftwareGl();

    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglUnavailable(true);
      return;
    }

    const width = Math.max(container.clientWidth, 300);
    const height = Math.max(container.clientHeight, compact ? 220 : 300);

    renderer.setSize(width, height);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.shadowMap.enabled = false;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';

    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x090d16, 0.045);

    // Mandatory RoomEnvironment reflections so metallic totems gleam realistically
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100);
    camera.position.set(0, 0.55, subjects.length > 3 ? 8.2 : 6.8);
    camera.lookAt(0, 0, 0);

    // Warm/cool 3-point studio lighting rig
    const hemi = new THREE.HemisphereLight(0x8ecae6, 0x0b1020, 0.85);
    const keyLight = new THREE.DirectionalLight(0xfff4e0, 1.9);
    keyLight.position.set(5, 7, 6);
    const rimLight = new THREE.DirectionalLight(0x00f5d4, 1.15);
    rimLight.position.set(-6, 3, -5);
    scene.add(hemi, keyLight, rimLight);

    // Subtle procedural starfield via InstancedMesh (1 draw call)
    const starCount = 48;
    const starGeo = new THREE.OctahedronGeometry(0.032, 0);
    const starMat = new THREE.MeshBasicMaterial({ color: 0x64748b });
    const stars = new THREE.InstancedMesh(starGeo, starMat, starCount);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < starCount; i++) {
      const spreadX = ((i * 73) % 100) / 100 - 0.5;
      const spreadY = ((i * 41) % 100) / 100 - 0.5;
      const spreadZ = ((i * 29) % 100) / 100;
      dummy.position.set(spreadX * 14, spreadY * 6.5, -2.5 - spreadZ * 6);
      const sc = 0.6 + ((i * 19) % 10) * 0.08;
      dummy.scale.setScalar(sc);
      dummy.updateMatrix();
      stars.setMatrixAt(i, dummy.matrix);
    }
    stars.instanceMatrix.needsUpdate = true;
    stars.computeBoundingSphere();
    scene.add(stars);

    // Layout subject totems gracefully in an arc
    const entries: TotemEntry[] = [];
    const hitMeshes: THREE.Mesh[] = [];
    const spacing = subjects.length > 3 ? 2.45 : 2.75;
    const startX = -((subjects.length - 1) * spacing) / 2;

    subjects.forEach((subject, idx) => {
      const built = buildSubjectTotem(subject);
      const x = startX + idx * spacing;
      const z = -Math.abs(idx - (subjects.length - 1) / 2) * 0.45;
      const y = idx % 2 === 0 ? 0.12 : -0.1;
      built.group.position.set(x, y, z);
      scene.add(built.group);
      hitMeshes.push(built.hitMesh);
      entries.push({
        subject,
        group: built.group,
        hitMesh: built.hitMesh,
        emissiveMaterials: built.emissiveMaterials,
        basePos: new THREE.Vector3(x, y, z),
        spinBoost: 0,
        hoverAmount: 0,
        phase: idx * 1.4,
      });
    });

    // Scratch helpers (zero GC inside animation loop)
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2(0, 0);
    const targetParallax = new THREE.Vector2(0, 0);
    const currentParallax = new THREE.Vector2(0, 0);
    let hoveredId: number | null = null;
    let lastRaycastMs = 0;

    const handlePointerMove = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      targetParallax.set(pointer.x * 0.55, pointer.y * 0.32);

      const now = performance.now();
      if (now - lastRaycastMs < 45) return;
      lastRaycastMs = now;

      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(hitMeshes, false);
      if (hits.length > 0) {
        const sid = Number(hits[0].object.userData.subjectId);
        if (hoveredId !== sid) {
          hoveredId = sid;
          const found = entries.find((item) => item.subject.id === sid);
          setHoveredTitle(found?.subject.title ?? null);
          renderer.domElement.style.cursor = onSelectRef.current ? 'pointer' : 'default';
        }
      } else if (hoveredId !== null) {
        hoveredId = null;
        setHoveredTitle(null);
        renderer.domElement.style.cursor = 'default';
      }
    };

    const handlePointerLeave = () => {
      targetParallax.set(0, 0);
      hoveredId = null;
      setHoveredTitle(null);
      renderer.domElement.style.cursor = 'default';
    };

    const handleClick = (e: MouseEvent) => {
      if (!onSelectRef.current) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(hitMeshes, false);
      if (hits.length > 0) {
        const sid = Number(hits[0].object.userData.subjectId);
        const found = entries.find((item) => item.subject.id === sid);
        if (found) {
          found.spinBoost = 7.5;
          onSelectRef.current(found.subject);
        }
      }
    };

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setWebglUnavailable(true);
    };

    renderer.domElement.addEventListener('pointermove', handlePointerMove);
    renderer.domElement.addEventListener('pointerleave', handlePointerLeave);
    renderer.domElement.addEventListener('click', handleClick);
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);

    const resizeObserver = new ResizeObserver(() => {
      const nextW = Math.max(container.clientWidth, 260);
      const nextH = Math.max(container.clientHeight, compact ? 200 : 260);
      camera.aspect = nextW / nextH;
      camera.updateProjectionMatrix();
      renderer.setSize(nextW, nextH);
    });
    resizeObserver.observe(container);

    // Paced render loop (afterDraw on software WebGL, rAF on GPU)
    let disposed = false;
    let frameHandle = 0;
    const clock = new THREE.Clock();

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = typeof gl.fenceSync === 'function'
        ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
        : null;
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
        if (status === gl.UNSIGNALED) {
          frameHandle = window.setTimeout(poll, 8);
        } else {
          if (sync) gl.deleteSync(sync);
          frameHandle = window.setTimeout(cb, 90);
        }
      };
      frameHandle = window.setTimeout(poll, 8);
    }

    const tick = () => {
      if (disposed) return;
      const dt = Math.min(clock.getDelta(), 0.1);
      const elapsed = clock.getElapsedTime();

      currentParallax.x = THREE.MathUtils.damp(currentParallax.x, targetParallax.x, 4.5, dt);
      currentParallax.y = THREE.MathUtils.damp(currentParallax.y, targetParallax.y, 4.5, dt);
      camera.position.x = currentParallax.x;
      camera.position.y = 0.55 + currentParallax.y;
      camera.lookAt(0, 0, 0);

      for (const item of entries) {
        const isHovered = hoveredId === item.subject.id;
        const isSelected = selectedIdRef.current === item.subject.id;
        const targetHover = isHovered || isSelected ? 1 : 0;

        item.hoverAmount = THREE.MathUtils.damp(item.hoverAmount, targetHover, 6.5, dt);
        item.spinBoost = THREE.MathUtils.damp(item.spinBoost, 0, 3.8, dt);

        const floatY = Math.sin(elapsed * 1.45 + item.phase) * 0.11;
        item.group.position.y = item.basePos.y + floatY + item.hoverAmount * 0.14;
        item.group.rotation.y += (0.42 + item.hoverAmount * 0.9 + item.spinBoost) * dt;
        item.group.rotation.x = Math.sin(elapsed * 0.8 + item.phase) * 0.14;

        const scaleVal = 1 + item.hoverAmount * 0.14 + Math.min(item.spinBoost * 0.02, 0.15);
        item.group.scale.setScalar(scaleVal);

        const emissiveTarget = 0.55 + item.hoverAmount * 0.95;
        item.emissiveMaterials[0].emissiveIntensity = emissiveTarget;
        item.emissiveMaterials[1].emissiveIntensity = 0.3 + item.hoverAmount * 0.55;
      }

      stars.rotation.y = elapsed * 0.03;
      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameHandle = requestAnimationFrame(tick);
      }
    };

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }
    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameHandle);
      window.clearTimeout(frameHandle);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointermove', handlePointerMove);
      renderer.domElement.removeEventListener('pointerleave', handlePointerLeave);
      renderer.domElement.removeEventListener('click', handleClick);
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else {
            obj.material?.dispose();
          }
        }
      });
      envTarget.dispose();
      renderer.dispose();
    };
  }, [subjectSignature, compact]);

  if (subjects.length === 0) {
    return (
      <div
        data-testid="totem-scene-empty"
        className={`relative overflow-hidden rounded-2xl border border-slate-800/90 bg-[#080C15] p-6 flex flex-col items-center justify-center gap-2 text-center ${className}`}
        style={{
          backgroundImage:
            'radial-gradient(circle at 50% 40%, rgba(0, 245, 212, 0.12), transparent 62%), radial-gradient(circle at 20% 80%, rgba(123, 44, 191, 0.12), transparent 55%)',
        }}
      >
        <div className="w-11 h-11 rounded-2xl border border-cyan-400/25 bg-cyan-400/10 flex items-center justify-center mb-1">
          <div className="w-4 h-4 rotate-45 rounded-sm border-2 border-cyan-300/80 shadow-[0_0_16px_rgba(0,245,212,0.5)]" />
        </div>
        <p className="font-display text-sm sm:text-base font-semibold text-white">
          3D Subject Space Ready
        </p>
        <p className="text-xs text-slate-400 max-w-md">
          {emptyMessage ??
            (onSelectSubject
              ? 'Subjects assigned by your tutor will appear here as interactive 3D totems.'
              : 'Create your first subject in Chapter Lab to populate interactive 3D subject totems.')}
        </p>
      </div>
    );
  }

  if (webglUnavailable) {
    return (
      <div
        data-testid="totem-scene-fallback"
        className={`relative rounded-2xl bento-surface p-6 flex flex-col items-center justify-center gap-3 text-center ${className}`}
      >
        <p className="font-display text-base font-semibold text-white">
          Interactive Subject Constellation
        </p>
        <p className="text-xs text-slate-400 max-w-md">
          Select any subject card below to jump straight into chapters, interactive labs, and exams.
        </p>
      </div>
    );
  }

  return (
    <div
      data-testid="totem-scene-3d"
      className={`relative overflow-hidden rounded-2xl border border-slate-800/90 bg-[#080C15] ${className}`}
    >
      {/* Dedicated empty mount node for Three.js WebGL canvas */}
      <div ref={mountRef} className="w-full h-full" />

      {/* Minimal non-occluding bottom caption (solid rgba, zero backdrop-blur over WebGL) */}
      <div className="pointer-events-none absolute inset-x-0 bottom-3 flex items-center justify-between px-4">
        <span className="text-xs text-slate-400 bg-[#090D16]/90 px-3 py-1.5 rounded-lg border border-slate-800/90">
          {hoveredTitle
            ? `Click to enter ${hoveredTitle}`
            : onSelectSubject
              ? 'Hover or click a 3D subject totem to launch'
              : 'Interactive 3D subject totems'}
        </span>
      </div>
    </div>
  );
}
