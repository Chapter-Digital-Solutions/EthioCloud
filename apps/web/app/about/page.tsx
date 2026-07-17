const team = [
  { name: "Selam Tesfaye", role: "CEO & Co-Founder", initials: "ST" },
  { name: "Dawit Haile", role: "CTO & Co-Founder", initials: "DH" },
  { name: "Marta Alemu", role: "Head of Engineering", initials: "MA" },
  { name: "Yonas Girma", role: "Head of Product", initials: "YG" },
];

const values = [
  { icon: "🌍", title: "Africa-First", desc: "We build for the African developer ecosystem first, solving real local problems." },
  { icon: "⚡", title: "Speed", desc: "We move fast, ship often, and iterate relentlessly based on user feedback." },
  { icon: "🔒", title: "Trust", desc: "Security and reliability are non-negotiable. We earn trust through uptime." },
  { icon: "🤝", title: "Community", desc: "We invest in the developer community through open source and education." },
];

export default function About() {
  return (
    <div className="min-h-screen">
      {/* ── Hero ── */}
      <section className="relative py-24 px-4 text-center overflow-hidden">
        <div
          className="pointer-events-none absolute -top-32 left-1/2 -translate-x-1/2 w-[600px] h-[600px] rounded-full opacity-10"
          style={{ background: "radial-gradient(circle, var(--primary), var(--secondary))" }}
        />
        <div className="relative max-w-3xl mx-auto space-y-5 animate-fade-in-up">
          <span className="inline-flex items-center gap-2 bg-purple-50 text-purple-700 border border-purple-200 rounded-full px-4 py-1.5 text-sm font-semibold">
            Our Story
          </span>
          <h1 className="text-5xl font-extrabold text-slate-900 leading-tight">
            We're building the cloud<br />
            <span className="gradient-text">Africa deserves</span>
          </h1>
          <p className="text-xl text-slate-500 leading-relaxed">
            EthioCloud was founded in Addis Ababa with a simple mission: make world-class cloud infrastructure
            accessible to every African developer and business.
          </p>
        </div>
      </section>

      {/* ── Mission ── */}
      <section className="py-20 px-4 bg-white border-y border-slate-100">
        <div className="max-w-5xl mx-auto grid md:grid-cols-2 gap-12 items-center">
          <div className="space-y-5">
            <h2 className="text-3xl font-bold text-slate-900">Our Mission</h2>
            <p className="text-slate-500 leading-relaxed">
              We believe that the next generation of great software companies will come from Africa.
              Our job is to give those companies the same infrastructure advantages that Silicon Valley
              companies take for granted — but built for our network conditions, compliance requirements,
              and local payment systems.
            </p>
            <p className="text-slate-500 leading-relaxed">
              From our edge nodes in Addis Ababa, Nairobi, and Lagos to our developer-first API design,
              every decision we make starts with a single question: does this help African developers move faster?
            </p>
          </div>
          <div className="grid grid-cols-2 gap-4">
            {[
              { num: "2021", label: "Founded" },
              { num: "500+", label: "Customers" },
              { num: "10K+", label: "Deployments" },
              { num: "3", label: "Data Centres" },
            ].map((s) => (
              <div key={s.label} className="p-6 bg-slate-50 rounded-2xl border border-slate-200 text-center">
                <p className="text-3xl font-extrabold gradient-text">{s.num}</p>
                <p className="text-sm text-slate-500 mt-1">{s.label}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── Values ── */}
      <section className="py-24 px-4">
        <div className="max-w-5xl mx-auto">
          <h2 className="text-3xl font-bold text-slate-900 text-center mb-12">What we stand for</h2>
          <div className="grid md:grid-cols-4 gap-6">
            {values.map((v, i) => (
              <div
                key={v.title}
                className="p-6 rounded-2xl border border-slate-200 bg-white hover:border-purple-300 hover:shadow-md transition-all animate-fade-in-up"
                style={{ animationDelay: `${i * 80}ms` }}
              >
                <span className="text-3xl block mb-3">{v.icon}</span>
                <h3 className="font-bold text-slate-900 mb-2">{v.title}</h3>
                <p className="text-sm text-slate-500 leading-relaxed">{v.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── Team ── */}
      <section className="py-24 px-4 bg-white border-t border-slate-100">
        <div className="max-w-4xl mx-auto">
          <h2 className="text-3xl font-bold text-slate-900 text-center mb-12">Meet the team</h2>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-6">
            {team.map((m) => (
              <div key={m.name} className="text-center space-y-3">
                <div className="w-20 h-20 mx-auto rounded-2xl gradient-bg flex items-center justify-center text-white font-bold text-xl">
                  {m.initials}
                </div>
                <div>
                  <p className="font-semibold text-slate-900 text-sm">{m.name}</p>
                  <p className="text-xs text-slate-500 mt-0.5">{m.role}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
