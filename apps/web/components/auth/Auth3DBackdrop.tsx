"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { useTheme } from "../ThemeProvider";

export function Auth3DBackdrop() {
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
    const camera = new THREE.PerspectiveCamera(44, width / height, 0.1, 100);
    camera.position.set(0, 1.3, 8.8);
    camera.lookAt(0, 0, 0);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    const isMobile = width < 768;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, isMobile ? 1.25 : 1.75));
    renderer.setSize(width, height);
    renderer.setClearColor(0x000000, 0);
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    // Subtle 3-layer glass stack matching Home Page
    const stackGroup = new THREE.Group();
    stackGroup.scale.setScalar(isMobile ? 0.68 : 0.95);
    scene.add(stackGroup);

    const slabGeo = new THREE.BoxGeometry(3.4, 0.14, 2.3);
    const slabEdgeGeo = new THREE.EdgesGeometry(slabGeo);
    const slabs: THREE.Mesh[] = [];
    const edgesList: THREE.LineSegments[] = [];

    for (let i = 0; i < 3; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: "#10B981",
        transparent: true,
        opacity: 0.035,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(slabGeo, mat);
      const edgeMat = new THREE.LineBasicMaterial({
        color: "#71717A",
        transparent: true,
        opacity: 0.22,
      });
      const edges = new THREE.LineSegments(slabEdgeGeo, edgeMat);
      mesh.add(edges);
      mesh.position.y = (1 - i) * 1.15;
      stackGroup.add(mesh);
      slabs.push(mesh);
      edgesList.push(edges);
    }

    const ringGeo = new THREE.TorusGeometry(3.2, 0.01, 16, 100);
    const ringMat = new THREE.MeshBasicMaterial({
      color: "#10B981",
      transparent: true,
      opacity: 0.22,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = Math.PI * 0.43;
    stackGroup.add(ring);

    let mx = 0;
    let my = 0;
    let sx = 0;
    let sy = 0;

    const onMove = (e: PointerEvent) => {
      if (window.innerWidth < 768) return;
      mx = (e.clientX / window.innerWidth - 0.5) * 2;
      my = (e.clientY / window.innerHeight - 0.5) * 2;
    };
    window.addEventListener("pointermove", onMove, { passive: true });

    const onResize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener("resize", onResize);

    const clock = new THREE.Clock();
    let rafId = 0;
    let hidden = document.hidden;
    const onVis = () => {
      hidden = document.hidden;
      if (!hidden) clock.getDelta();
    };
    document.addEventListener("visibilitychange", onVis);

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      if (hidden) return;
      const t = clock.getElapsedTime();

      sx += (mx - sx) * 0.04;
      sy += (my - sy) * 0.04;

      const isDark = themeRef.current === "dark";
      edgesList.forEach((edge, i) => {
        const m = edge.material as THREE.LineBasicMaterial;
        m.color.set(i === 1 ? "#10B981" : isDark ? "#FFFFFF" : "#18181B");
        m.opacity = i === 1 ? 0.35 : isDark ? 0.16 : 0.14;
      });

      slabs.forEach((s, i) => {
        s.rotation.y = Math.sin(t * 0.3 + i * 0.5) * 0.08;
      });

      stackGroup.rotation.y = t * 0.1 + sx * 0.22;
      stackGroup.rotation.x = 0.22 - sy * 0.12;
      ring.rotation.z = t * 0.14;

      renderer.render(scene, camera);
    };

    animate();

    return () => {
      cancelAnimationFrame(rafId);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("resize", onResize);
      slabGeo.dispose();
      slabEdgeGeo.dispose();
      ringGeo.dispose();
      ringMat.dispose();
      renderer.dispose();
    };
  }, []);

  return (
    <div
      ref={mountRef}
      aria-hidden="true"
      className="fixed inset-0 z-0 pointer-events-none select-none overflow-hidden opacity-85"
    />
  );
}
