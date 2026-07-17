import Link from "next/link";

const features = [
  { icon: "⚡", title: "Blazing Fast Deployments", desc: "Deploy globally in seconds with our optimized edge network." },
  { icon: "🛡️", title: "Enterprise Security", desc: "Isolated environments, encryption, and RBAC out of the box." },
  { icon: "📈", title: "Auto-Scaling", desc: "Scale from zero to millions of users. Pay only for what you use." },
  { icon: "🗄️", title: "Managed Databases", desc: "PostgreSQL, Redis & object storage with daily backups." },
  { icon: "🔍", title: "Real-Time Monitoring", desc: "Logs, metrics, alerts and distributed tracing built in." },
  { icon: "🌍", title: "Africa-First Network", desc: "Data centres optimised for low latency across Africa." },
];

const stats = [
  { value: "99.9%", label: "Uptime SLA" },
  { value: "50ms",  label: "Avg Latency" },
  { value: "10K+",  label: "Deployments" },
  { value: "500+",  label: "Customers" },
];

export default function Home() {
  return (
    <div className="min-h-screen bg-slate-50">

      {/* ── HERO ─────────────────────────────────────────── */}
      <section className="w-full py-16 md:py-24 px-4 sm:px-6 lg:px-8">
        <div className="max-w-4xl mx-auto text-center flex flex-col items-center">

          {/* Badge */}
          <div className="inline-flex items-center gap-2 bg-purple-100 border border-purple-200 text-purple-800 rounded-full px-4 py-1.5 text-sm font-semibold mb-8">
            <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block animate-pulse"></span>
            Now in Public Beta — Free tier available
          </div>

          {/* Heading */}
          <h1 className="text-4xl sm:text-5xl lg:text-6xl font-extrabold text-slate-900 leading-tight tracking-tight mb-6">
            The Cloud Platform <br className="hidden sm:block" />
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-purple-600 to-indigo-600">Built for Africa</span>
          </h1>

          {/* Subheading */}
          <p className="text-lg sm:text-xl text-slate-600 leading-relaxed mb-10 max-w-2xl mx-auto">
            EthioCloud gives developers a single platform to deploy, scale, and monitor
            cloud applications — with Africa-first infrastructure.
          </p>

          {/* CTAs */}
          <div className="flex flex-col sm:flex-row items-center justify-center gap-4 w-full sm:w-auto">
            <Link
              href="/register"
              className="w-full sm:w-auto inline-flex items-center justify-center h-12 px-8 rounded-lg bg-gradient-to-r from-purple-600 to-indigo-600 text-white font-semibold text-base hover:from-purple-700 hover:to-indigo-700 transition-all shadow-lg shadow-purple-500/30"
            >
              Get Started Free &rarr;
            </Link>
            <Link
              href="/about"
              className="w-full sm:w-auto inline-flex items-center justify-center h-12 px-8 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold text-base hover:bg-slate-50 transition-colors shadow-sm"
            >
              Learn More
            </Link>
          </div>
        </div>
      </section>

      {/* ── STATS ────────────────────────────────────────── */}
      <section className="w-full px-4 sm:px-6 lg:px-8 pb-20">
        <div className="max-w-4xl mx-auto grid grid-cols-2 md:grid-cols-4 gap-4 sm:gap-6">
          {stats.map((s) => (
            <div
              key={s.label}
              className="bg-white border border-slate-200 rounded-2xl p-6 text-center shadow-sm"
            >
              <p className="text-3xl font-extrabold text-transparent bg-clip-text bg-gradient-to-r from-purple-600 to-indigo-600">{s.value}</p>
              <p className="text-sm font-medium text-slate-500 mt-2">{s.label}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ── FEATURES ─────────────────────────────────────── */}
      <section className="w-full py-20 px-4 sm:px-6 lg:px-8 bg-white border-y border-slate-200">
        <div className="max-w-6xl mx-auto">
          <div className="text-center mb-16">
            <h2 className="text-3xl sm:text-4xl font-bold text-slate-900 mb-4">
              Everything you need to ship faster
            </h2>
            <p className="text-slate-600 text-lg max-w-2xl mx-auto">
              A complete cloud platform built for modern development teams.
            </p>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6 sm:gap-8">
            {features.map((f) => (
              <div
                key={f.title}
                className="bg-slate-50 border border-slate-200 rounded-2xl p-6 sm:p-8 hover:border-purple-300 hover:bg-white hover:shadow-md transition-all duration-200"
              >
                <span className="text-3xl mb-4 block">{f.icon}</span>
                <h3 className="font-bold text-slate-900 text-lg mb-2">{f.title}</h3>
                <p className="text-slate-600 text-base leading-relaxed">{f.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── CTA BANNER ───────────────────────────────────── */}
      <section className="w-full py-24 px-4 sm:px-6 lg:px-8 bg-slate-50">
        <div className="max-w-4xl mx-auto bg-white border border-slate-200 rounded-3xl p-8 sm:p-16 text-center shadow-xl shadow-slate-200/50">
          <h2 className="text-3xl sm:text-4xl font-extrabold text-slate-900 mb-4">
            Ready to build on EthioCloud?
          </h2>
          <p className="text-slate-600 text-lg mb-8 max-w-xl mx-auto">
            Join thousands of developers shipping faster with our infrastructure.
          </p>
          <div className="flex flex-col sm:flex-row gap-4 justify-center">
            <Link
              href="/register"
              className="inline-flex items-center justify-center h-12 px-8 rounded-lg bg-gradient-to-r from-purple-600 to-indigo-600 text-white font-semibold text-base hover:from-purple-700 hover:to-indigo-700 transition-all shadow-lg shadow-purple-500/30"
            >
              Start Building — It&apos;s Free
            </Link>
            <Link
              href="/contact"
              className="inline-flex items-center justify-center h-12 px-8 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold text-base hover:bg-slate-50 transition-colors shadow-sm"
            >
              Talk to Sales
            </Link>
          </div>
        </div>
      </section>

    </div>
  );
}
