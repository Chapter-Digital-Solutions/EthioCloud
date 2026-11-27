"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSpring } from "framer-motion";
import { ArrowRight } from "lucide-react";

function AnimatedNumber({ value }: { value: number }) {
  const spring = useSpring(value, { stiffness: 170, damping: 24 });
  const [display, setDisplay] = useState(value);

  useEffect(() => {
    spring.set(value);
  }, [spring, value]);

  useEffect(() => {
    return spring.on("change", (latest) => {
      setDisplay(Math.round(latest));
    });
  }, [spring]);

  return <span>{display.toLocaleString()}</span>;
}

const REGIONS = [
  { name: "Addis Ababa Edge (Semay)", ms: 12, pct: 6, highlight: true },
  { name: "Frankfurt (eu-central-1)", ms: 148, pct: 68, highlight: false },
  { name: "Virginia (us-east-1)", ms: 215, pct: 100, highlight: false },
];

export function StackBillingSection() {
  const [vcpu, setVcpu] = useState(2);
  const [ramGb, setRamGb] = useState(2);
  const [dbCount, setDbCount] = useState(1);
  const [storageGb, setStorageGb] = useState(25);
  const [method, setMethod] = useState<"chapa" | "telebirr">("chapa");

  const totalEtb = vcpu * 140 + ramGb * 90 + dbCount * 220 + storageGb * 6;

  return (
    <section id="benchmarks" className="border-b border-[var(--border-hairline)]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 border-x border-[var(--border-hairline)] py-20 sm:py-28">
        <div className="max-w-2xl mb-12">
          <p className="font-mono text-xs uppercase tracking-[0.2em] text-[#F59E0B] mb-2">
            03 — ETB Settlement &amp; Latency
          </p>
          <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-[var(--text-primary)]">
            Configure resources in ETB. Pay locally.
          </h2>
        </div>

        <div className="grid lg:grid-cols-12 gap-6">
          {/* Left: Tactile Resource Sliders */}
          <div className="lg:col-span-7 semay-surface rounded-md p-6 sm:p-8 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[var(--border-hairline)]">
              <span className="font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]">
                Resource Allocation
              </span>

              <div className="inline-flex rounded-md p-1 bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
                <button
                  type="button"
                  onClick={() => setMethod("chapa")}
                  className={`px-3 py-1 rounded-sm font-mono text-xs cursor-pointer transition-colors ${
                    method === "chapa"
                      ? "bg-[#F59E0B] text-[#0A0A0C] font-semibold"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  Chapa
                </button>
                <button
                  type="button"
                  onClick={() => setMethod("telebirr")}
                  className={`px-3 py-1 rounded-sm font-mono text-xs cursor-pointer transition-colors ${
                    method === "telebirr"
                      ? "bg-[#F59E0B] text-[#0A0A0C] font-semibold"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  Telebirr
                </button>
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-6 font-mono text-xs">
              <div>
                <div className="flex justify-between mb-2">
                  <span className="text-[var(--text-muted)]">vCPU Cores</span>
                  <span className="text-[var(--text-primary)] font-semibold">{vcpu} vCPU</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={8}
                  value={vcpu}
                  onChange={(e) => setVcpu(Number(e.target.value))}
                  className="w-full accent-[#F59E0B] cursor-pointer"
                />
              </div>

              <div>
                <div className="flex justify-between mb-2">
                  <span className="text-[var(--text-muted)]">Container RAM</span>
                  <span className="text-[var(--text-primary)] font-semibold">{ramGb} GB</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={16}
                  value={ramGb}
                  onChange={(e) => setRamGb(Number(e.target.value))}
                  className="w-full accent-[#F59E0B] cursor-pointer"
                />
              </div>

              <div>
                <div className="flex justify-between mb-2">
                  <span className="text-[var(--text-muted)]">Managed Databases</span>
                  <span className="text-[var(--text-primary)] font-semibold">{dbCount} cluster(s)</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={4}
                  value={dbCount}
                  onChange={(e) => setDbCount(Number(e.target.value))}
                  className="w-full accent-[#F59E0B] cursor-pointer"
                />
              </div>

              <div>
                <div className="flex justify-between mb-2">
                  <span className="text-[var(--text-muted)]">MinIO S3 Storage</span>
                  <span className="text-[var(--text-primary)] font-semibold">{storageGb} GB</span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={200}
                  step={5}
                  value={storageGb}
                  onChange={(e) => setStorageGb(Number(e.target.value))}
                  className="w-full accent-[#F59E0B] cursor-pointer"
                />
              </div>
            </div>

            <div className="pt-4 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-4">
              <div>
                <span className="font-mono text-[11px] uppercase text-[var(--text-muted)]">
                  Monthly Estimate ({method === "chapa" ? "Chapa Checkout" : "Telebirr Direct"})
                </span>
                <div className="flex items-baseline gap-2 mt-1">
                  <span className="text-3xl sm:text-4xl font-bold font-mono text-[var(--text-primary)]">
                    <AnimatedNumber value={totalEtb} />
                  </span>
                  <span className="font-mono text-xs text-[var(--text-muted)]">ETB / mo</span>
                </div>
              </div>

              <Link
                href="/register"
                className="h-10 px-5 rounded-md semay-btn-primary inline-flex items-center gap-2 text-xs font-semibold"
              >
                <span>Deploy Config</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>

          {/* Right: Addis Ababa Edge Latency Benchmark */}
          <div className="lg:col-span-5 semay-surface rounded-md p-6 sm:p-8 flex flex-col justify-between space-y-6">
            <div>
              <span className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                Round-Trip Latency from Addis Ababa
              </span>
              <h3 className="text-xl font-bold text-[var(--text-primary)] mt-1">
                12x faster local API response.
              </h3>
            </div>

            <div className="space-y-5 font-mono text-xs">
              {REGIONS.map((region) => (
                <div key={region.name} className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span
                      className={
                        region.highlight
                          ? "text-[var(--text-primary)] font-semibold"
                          : "text-[var(--text-muted)]"
                      }
                    >
                      {region.name}
                    </span>
                    <span
                      className={
                        region.highlight ? "text-[#10B981] font-bold" : "text-[var(--text-muted)]"
                      }
                    >
                      {region.ms}ms
                    </span>
                  </div>
                  <div className="h-2 w-full bg-[var(--bg-canvas)] border border-[var(--border-hairline)] rounded-sm overflow-hidden">
                    <div
                      className={`h-full ${region.highlight ? "bg-[#10B981]" : "bg-[var(--border-strong)]"}`}
                      style={{ width: `${region.pct}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>

            <p className="font-mono text-[11px] text-[var(--text-muted)] pt-3 border-t border-[var(--border-hairline)]">
              Measured HTTP/3 TLS handshake + 1KB JSON payload from Addis Ababa fiber ISP.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
