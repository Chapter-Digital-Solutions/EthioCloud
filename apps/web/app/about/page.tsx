const team = [
  { name: "Selam Tesfaye", role: "CEO & Co-Founder", initials: "ST" },
  { name: "Dawit Haile", role: "CTO & Co-Founder", initials: "DH" },
  { name: "Marta Alemu", role: "Head of Engineering", initials: "MA" },
  { name: "Yonas Girma", role: "Head of Product", initials: "YG" },
];

const values = [
  {
    icon: "🌍",
    title: "Africa-First",
    desc: "We build for the African developer ecosystem first, solving real local problems.",
  },
  {
    icon: "⚡",
    title: "Speed",
    desc: "We move fast, ship often, and iterate relentlessly based on user feedback.",
  },
  {
    icon: "🔒",
    title: "Trust",
    desc: "Security and reliability are non-negotiable. We earn trust through uptime.",
  },
  {
    icon: "🤝",
    title: "Community",
    desc: "We invest in the developer community through open source and education.",
  },
];

export default function About() {
  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* ── Hero ── */}
      <section className="relative py-24 px-4 text-center overflow-hidden">
        <div
          className="pointer-events-none absolute -top-32 left-1/2 -translate-x-1/2 w-[600px] h-[600px] rounded-full opacity-15 blur-3xl"
          style={{ background: "radial-gradient(circle, #10B981, #0EA5E9)" }}
        />
        <div className="relative max-w-3xl mx-auto space-y-5">
          <span className="inline-flex items-center gap-2 bg-[#10B981]/10 text-[#10B981] border border-[#10B981]/30 rounded-full px-4 py-1.5 text-xs font-mono uppercase tracking-wider font-semibold">
            Our Story
          </span>
          <h1 className="font-display text-4xl sm:text-5xl font-bold text-[var(--text-primary)] leading-tight">
            We&apos;re building the cloud
            <br />
            <span className="text-[#10B981]">Africa deserves</span>
          </h1>
          <p className="text-lg text-[var(--text-secondary)] leading-relaxed">
            Semay was founded in Addis Ababa with a simple mission: make
            world-class cloud infrastructure accessible to every African
            developer and business.
          </p>
        </div>
      </section>

      {/* ── Mission ── */}
      <section className="py-20 px-4 bg-[var(--bg-surface)] border-y border-[var(--border-hairline)]">
        <div className="max-w-5xl mx-auto grid md:grid-cols-2 gap-12 items-center">
          <div className="space-y-5">
            <h2 className="font-display text-3xl font-bold text-[var(--text-primary)]">
              Our Mission
            </h2>
            <p className="text-[var(--text-secondary)] leading-relaxed">
              We believe that the next generation of great software companies
              will come from Africa. Our job is to give those companies the same
              infrastructure advantages that global leaders take for granted —
              built for local network conditions, compliance requirements, and
              ETB payment rails.
            </p>
            <p className="text-[var(--text-secondary)] leading-relaxed">
              From containerized deployments and managed databases to Chapa and
              Telebirr billing, every decision we make starts with one question:
              does this help African developers ship faster?
            </p>
          </div>
          <div className="grid grid-cols-2 gap-4">
            {[
              { num: "2021", label: "Founded" },
              { num: "ETB", label: "Local Billing" },
              { num: "Docker", label: "Isolated Runtimes" },
              { num: "Addis", label: "Built in Ethiopia" },
            ].map((s) => (
              <div
                key={s.label}
                className="p-6 bg-[var(--bg-canvas)] rounded-xl border border-[var(--border-hairline)] text-center"
              >
                <p className="font-display text-3xl font-bold text-[#10B981]">
                  {s.num}
                </p>
                <p className="text-sm text-[var(--text-muted)] mt-1">
                  {s.label}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── Values ── */}
      <section className="py-24 px-4">
        <div className="max-w-5xl mx-auto">
          <h2 className="font-display text-3xl font-bold text-[var(--text-primary)] text-center mb-12">
            What we stand for
          </h2>
          <div className="grid md:grid-cols-4 gap-6">
            {values.map((v) => (
              <div
                key={v.title}
                className="p-6 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-[#0EA5E9]/40 transition-colors"
              >
                <span className="text-3xl block mb-3">{v.icon}</span>
                <h3 className="font-semibold text-[var(--text-primary)] mb-2">
                  {v.title}
                </h3>
                <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
                  {v.desc}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── Team ── */}
      <section className="py-24 px-4 bg-[var(--bg-surface)] border-t border-[var(--border-hairline)]">
        <div className="max-w-4xl mx-auto">
          <h2 className="font-display text-3xl font-bold text-[var(--text-primary)] text-center mb-12">
            Meet the team
          </h2>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-6">
            {team.map((m) => (
              <div key={m.name} className="text-center space-y-3">
                <div className="w-20 h-20 mx-auto rounded-2xl bg-[#10B981]/15 border border-[#10B981]/35 flex items-center justify-center text-[#10B981] font-mono font-bold text-xl">
                  {m.initials}
                </div>
                <div>
                  <p className="font-semibold text-[var(--text-primary)] text-sm">
                    {m.name}
                  </p>
                  <p className="text-xs text-[var(--text-muted)] mt-0.5">
                    {m.role}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
