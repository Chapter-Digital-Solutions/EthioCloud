"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useTheme } from "../ThemeProvider";

gsap.registerPlugin(ScrollTrigger);

const GLASS_VERTEX = `
  varying vec3 vNormal;
  varying vec3 vViewPos;
  varying vec2 vUv;

  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vViewPos = -mvPos.xyz;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const GLASS_FRAGMENT = `
  uniform float uOpacity;
  uniform float uTime;
  uniform vec3 uBaseColor;
  uniform vec3 uRimColor;
  uniform vec3 uAccentColor;
  uniform float uAccentMix;

  varying vec3 vNormal;
  varying vec3 vViewPos;
  varying vec2 vUv;

  void main() {
    vec3 normal = normalize(vNormal);
    vec3 viewDir = normalize(vViewPos);
    float fresnel = pow(1.0 - max(dot(normal, viewDir), 0.0), 2.4);
    float sweep = 0.5 + 0.5 * sin(vUv.x * 6.2831 + uTime * 0.9);
    vec3 col = mix(uBaseColor, uRimColor, fresnel * 0.85 + sweep * 0.12);
    col = mix(col, uAccentColor, fresnel * uAccentMix * 0.45);
    float alpha = (0.16 + fresnel * 0.62) * uOpacity;
    gl_FragColor = vec4(col, alpha);
  }
`;

export type OriginCityId = "addis" | "nairobi" | "london" | "frankfurt";

const CITY_COORDS: Record<OriginCityId, [number, number]> = {
  addis: [9.03, 38.74],
  nairobi: [-1.29, 36.82],
  london: [51.5, -0.12],
  frankfurt: [50.11, 8.68],
};

function latLonToVec3(lat: number, lon: number, radius: number): THREE.Vector3 {
  const phi = (90 - lat) * (Math.PI / 180);
  const theta = (lon + 180) * (Math.PI / 180);
  return new THREE.Vector3(
    -radius * Math.sin(phi) * Math.cos(theta),
    radius * Math.cos(phi),
    radius * Math.sin(phi) * Math.sin(theta)
  );
}

export function Semay3DStage() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const { theme } = useTheme();
  const themeRef = useRef(theme);
  themeRef.current = theme;

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const width = window.innerWidth;
    const height = window.innerHeight;

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(themeRef.current === "dark" ? 0x070709 : 0xf8f8fa, 0.052);

    const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 100);
    camera.position.set(0, 1.1, 8.6);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.setClearColor(0x000000, 0);
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    // ── Group 1: 3-Layer Glass Stack (Edge / Docker / Database) ────────
    const stackGroup = new THREE.Group();
    scene.add(stackGroup);

    const layerUniforms = [0, 1, 2].map(() => ({
      uOpacity: { value: 1.0 },
      uTime: { value: 0 },
      uBaseColor: { value: new THREE.Color("#141418") },
      uRimColor: { value: new THREE.Color("#FFFFFF") },
      uAccentColor: { value: new THREE.Color("#10B981") },
      uAccentMix: { value: 0.25 },
    }));

    const slabGeo = new THREE.BoxGeometry(3.2, 0.18, 2.2);
    const slabEdgeGeo = new THREE.EdgesGeometry(slabGeo);
    const slabs: THREE.Mesh[] = [];
    const slabEdges: THREE.LineSegments[] = [];

    for (let i = 0; i < 3; i++) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: GLASS_VERTEX,
        fragmentShader: GLASS_FRAGMENT,
        uniforms: layerUniforms[i],
        transparent: true,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(slabGeo, mat);
      const edgeMat = new THREE.LineBasicMaterial({
        color: "#FFFFFF",
        transparent: true,
        opacity: 0.28,
      });
      const edges = new THREE.LineSegments(slabEdgeGeo, edgeMat);
      mesh.add(edges);
      mesh.position.y = (1 - i) * 0.24;
      stackGroup.add(mesh);
      slabs.push(mesh);
      slabEdges.push(edges);
    }

    const ringGeo1 = new THREE.TorusGeometry(2.85, 0.012, 16, 120);
    const ringMat1 = new THREE.MeshBasicMaterial({ color: "#FFFFFF", transparent: true, opacity: 0.22 });
    const ring1 = new THREE.Mesh(ringGeo1, ringMat1);
    ring1.rotation.x = Math.PI * 0.42;
    stackGroup.add(ring1);

    const ringGeo2 = new THREE.TorusGeometry(3.35, 0.01, 16, 120);
    const ringMat2 = new THREE.MeshBasicMaterial({ color: "#10B981", transparent: true, opacity: 0.28 });
    const ring2 = new THREE.Mesh(ringGeo2, ringMat2);
    ring2.rotation.x = -Math.PI * 0.36;
    ring2.rotation.y = Math.PI * 0.18;
    stackGroup.add(ring2);

    const streamCount = 90;
    const streamPos = new Float32Array(streamCount * 3);
    const streamSpeed = new Float32Array(streamCount);
    for (let i = 0; i < streamCount; i++) {
      streamPos[i * 3] = (Math.random() - 0.5) * 2.4;
      streamPos[i * 3 + 1] = (Math.random() - 0.5) * 3.4;
      streamPos[i * 3 + 2] = (Math.random() - 0.5) * 1.6;
      streamSpeed[i] = 0.012 + Math.random() * 0.02;
    }
    const streamGeo = new THREE.BufferGeometry();
    streamGeo.setAttribute("position", new THREE.BufferAttribute(streamPos, 3));
    const streamMat = new THREE.PointsMaterial({
      color: "#10B981",
      size: 0.055,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    const streamPoints = new THREE.Points(streamGeo, streamMat);
    stackGroup.add(streamPoints);

    // ── Group 2: 3D Wireframe Globe ────────────────────────────────────
    const globeGroup = new THREE.Group();
    globeGroup.scale.setScalar(0.85);
    scene.add(globeGroup);

    const globeRadius = 2.25;
    const globeGeo = new THREE.IcosahedronGeometry(globeRadius, 3);
    const globeWire = new THREE.WireframeGeometry(globeGeo);
    const globeLineMat = new THREE.LineBasicMaterial({ color: "#FFFFFF", transparent: true, opacity: 0 });
    const globeMesh = new THREE.LineSegments(globeWire, globeLineMat);
    globeGroup.add(globeMesh);

    const addisPos = latLonToVec3(9.03, 38.74, globeRadius);
    const addisGeo = new THREE.SphereGeometry(0.095, 16, 16);
    const addisMat = new THREE.MeshBasicMaterial({ color: "#10B981", transparent: true, opacity: 0 });
    const addisNode = new THREE.Mesh(addisGeo, addisMat);
    addisNode.position.copy(addisPos);
    globeGroup.add(addisNode);

    const arcEntries: { id: OriginCityId; mat: THREE.LineBasicMaterial; pulse: THREE.Mesh; curve: THREE.QuadraticBezierCurve3 }[] = [];
    (Object.keys(CITY_COORDS) as OriginCityId[]).forEach((cityId) => {
      const [lat, lon] = CITY_COORDS[cityId];
      const start = latLonToVec3(lat, lon, globeRadius);
      const mid =
        cityId === "addis"
          ? addisPos.clone().multiplyScalar(1.25)
          : start.clone().add(addisPos).multiplyScalar(0.5).normalize().multiplyScalar(globeRadius * 1.42);
      const curve = new THREE.QuadraticBezierCurve3(start, mid, addisPos);
      const arcGeo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(44));
      const arcMat = new THREE.LineBasicMaterial({ color: "#10B981", transparent: true, opacity: 0 });
      globeGroup.add(new THREE.Line(arcGeo, arcMat));

      const pulseGeo = new THREE.SphereGeometry(0.065, 12, 12);
      const pulseMat = new THREE.MeshBasicMaterial({ color: "#10B981", transparent: true, opacity: 0 });
      const pulse = new THREE.Mesh(pulseGeo, pulseMat);
      globeGroup.add(pulse);
      arcEntries.push({ id: cityId, mat: arcMat, pulse, curve });
    });

    // ── Group 3: Ambient Starfield ─────────────────────────────────────
    const starCount = 260;
    const starPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      starPos[i * 3] = (Math.random() - 0.5) * 30;
      starPos[i * 3 + 1] = (Math.random() - 0.5) * 20;
      starPos[i * 3 + 2] = -3 - Math.random() * 14;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3));
    const starMat = new THREE.PointsMaterial({
      color: "#FFFFFF",
      size: 0.035,
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
    });
    const stars = new THREE.Points(starGeo, starMat);
    scene.add(stars);

    // ── GSAP ScrollTrigger Across Full Page ────────────────────────────
    const scrollState = {
      split: 0,
      stackOpacity: 1,
      globeOpacity: 0,
      globeScale: 0.85,
      camZ: 8.6,
      camY: 1.1,
      camX: 0,
    };

    const tl = gsap.timeline({
      scrollTrigger: {
        trigger: "#semay-scroll-root",
        start: "top top",
        end: "bottom bottom",
        scrub: 0.35,
      },
    });

    // Brief tight monolith at hero top
    tl.to(scrollState, {
      split: 0.05,
      duration: 0.05,
      ease: "none",
    });

    // Fast dramatic separation into 3 floating glass layers
    tl.to(scrollState, {
      camZ: 6.4,
      camY: 0.45,
      camX: 1.0,
      split: 1.55,
      duration: 0.08,
      ease: "power4.out",
    });

    // Hold 3-layer split through simulator, architecture & workbench
    tl.to(scrollState, {
      camZ: 7.2,
      camX: -0.7,
      split: 1.7,
      duration: 0.47,
      ease: "none",
    });

    // Transition to 3D Globe at Addis Edge section
    tl.to(scrollState, {
      stackOpacity: 0,
      globeOpacity: 1,
      globeScale: 1.15,
      camZ: 6.4,
      camY: 0.15,
      camX: 0,
      duration: 0.22,
      ease: "power2.inOut",
    });

    // Soften behind Pricing & Footer
    tl.to(scrollState, {
      globeOpacity: 0.28,
      globeScale: 1.5,
      camZ: 9.0,
      camY: -0.7,
      duration: 0.18,
      ease: "power2.out",
    });

    let activeLayer = -1; // -1 = all equal, 0 = Top (Frontend), 1 = Middle (Backend), 2 = Bottom (Data)
    const onActiveLayer = (e: Event) => {
      const custom = e as CustomEvent<{ layer: number }>;
      if (typeof custom.detail?.layer === "number") {
        activeLayer = custom.detail.layer;
      }
    };
    window.addEventListener("semay:active-layer", onActiveLayer);

    let targetMouseX = 0;
    let targetMouseY = 0;
    let smoothMouseX = 0;
    let smoothMouseY = 0;
    let isMobile = window.innerWidth < 768;

    const onPointerMove = (e: PointerEvent) => {
      if (isMobile) return;
      targetMouseX = (e.clientX / window.innerWidth - 0.5) * 2;
      targetMouseY = (e.clientY / window.innerHeight - 0.5) * 2;
    };
    window.addEventListener("pointermove", onPointerMove, { passive: true });

    const onResize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      isMobile = w < 768;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, isMobile ? 1.5 : 2));
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener("resize", onResize);

    const clock = new THREE.Clock();
    let rafId = 0;
    let isHidden = document.hidden;

    const onVisibility = () => {
      isHidden = document.hidden;
      if (!isHidden) clock.getDelta();
    };
    document.addEventListener("visibilitychange", onVisibility);

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      if (isHidden) return;
      const t = clock.getElapsedTime();

      smoothMouseX += (targetMouseX - smoothMouseX) * 0.05;
      smoothMouseY += (targetMouseY - smoothMouseY) * 0.05;

      const isDark = themeRef.current === "dark";
      (scene.fog as THREE.FogExp2).color.setHex(isDark ? 0x070709 : 0xf8f8fa);
      const rimHex = isDark ? "#FFFFFF" : "#09090B";
      const baseHex = isDark ? "#121216" : "#E4E4E7";

      stackGroup.scale.setScalar(isMobile ? 0.72 : 1);

      slabs.forEach((slab, idx) => {
        const spread = 0.24 + scrollState.split * (isMobile ? 0.92 : 1.18);
        slab.position.y = (1 - idx) * spread;
        slab.rotation.y = Math.sin(t * 0.35 + idx * 0.4) * 0.06;

        const isHighlighted = activeLayer === -1 || activeLayer === idx;
        const focusMul = activeLayer === -1 ? 1 : isHighlighted ? 1.25 : 0.32;

        layerUniforms[idx].uTime.value = t;
        layerUniforms[idx].uOpacity.value = scrollState.stackOpacity * focusMul;
        layerUniforms[idx].uAccentMix.value = activeLayer === idx ? 1.0 : 0.25;
        layerUniforms[idx].uBaseColor.value.set(baseHex);
        layerUniforms[idx].uRimColor.value.set(activeLayer === idx ? "#10B981" : rimHex);
        (slabEdges[idx].material as THREE.LineBasicMaterial).color.set(
          activeLayer === idx ? "#10B981" : rimHex
        );
        (slabEdges[idx].material as THREE.LineBasicMaterial).opacity =
          (activeLayer === idx ? 0.85 : isDark ? 0.28 : 0.36) * scrollState.stackOpacity * focusMul;
      });

      stackGroup.rotation.y = t * 0.14 + smoothMouseX * 0.25;
      stackGroup.rotation.x = 0.24 - smoothMouseY * 0.14;
      stackGroup.visible = scrollState.stackOpacity > 0.01;

      ring1.rotation.z = t * 0.25;
      ringMat1.color.set(rimHex);
      ringMat1.opacity = 0.22 * scrollState.stackOpacity;

      ring2.rotation.z = -t * 0.2;
      ringMat2.opacity = 0.28 * scrollState.stackOpacity;

      const sAttr = streamGeo.getAttribute("position") as THREE.BufferAttribute;
      const sArr = sAttr.array as Float32Array;
      for (let i = 0; i < streamCount; i++) {
        sArr[i * 3 + 1] += streamSpeed[i];
        if (sArr[i * 3 + 1] > 1.8) sArr[i * 3 + 1] = -1.8;
      }
      sAttr.needsUpdate = true;
      streamMat.opacity = (0.15 + scrollState.split * 0.55) * scrollState.stackOpacity;

      globeGroup.visible = scrollState.globeOpacity > 0.01;
      globeGroup.scale.setScalar(scrollState.globeScale);
      globeGroup.rotation.y = t * 0.16 + smoothMouseX * 0.32;
      globeGroup.rotation.x = 0.16 - smoothMouseY * 0.15;
      globeLineMat.color.set(rimHex);
      globeLineMat.opacity = (isDark ? 0.18 : 0.22) * scrollState.globeOpacity;
      addisMat.opacity = scrollState.globeOpacity;

      arcEntries.forEach((entry, idx) => {
        entry.mat.opacity = 0.65 * scrollState.globeOpacity;
        const pMat = entry.pulse.material as THREE.MeshBasicMaterial;
        pMat.opacity = 0.85 * scrollState.globeOpacity;
        const prog = (t * 0.35 + idx * 0.23) % 1;
        entry.pulse.position.copy(entry.curve.getPoint(prog));
      });

      starMat.color.set(rimHex);
      starMat.opacity = isDark ? 0.35 : 0.16;
      stars.rotation.y = t * 0.01;

      camera.position.x = scrollState.camX + smoothMouseX * 0.45;
      camera.position.y = scrollState.camY - smoothMouseY * 0.25;
      camera.position.z = scrollState.camZ;
      camera.lookAt(0, 0, 0);

      renderer.render(scene, camera);
    };

    animate();

    return () => {
      cancelAnimationFrame(rafId);
      tl.kill();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("semay:active-layer", onActiveLayer);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("resize", onResize);
      slabGeo.dispose();
      slabEdgeGeo.dispose();
      ringGeo1.dispose();
      ringGeo2.dispose();
      streamGeo.dispose();
      globeGeo.dispose();
      globeWire.dispose();
      addisGeo.dispose();
      starGeo.dispose();
      renderer.dispose();
    };
  }, []);

  return (
    <div
      ref={mountRef}
      aria-hidden="true"
      className="fixed inset-0 z-0 pointer-events-none select-none overflow-hidden"
    />
  );
}
