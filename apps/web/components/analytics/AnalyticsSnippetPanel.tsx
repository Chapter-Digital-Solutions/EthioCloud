"use client";

import { useState } from "react";
import { Check, Copy, ShieldCheck } from "lucide-react";
import {
  copyTextWithFallback,
  COPY_FAILED_MESSAGE,
} from "../console/clipboard";

/**
 * Combined Web Analytics + Speed Insights snippet with the collection
 * disclosure next to it. Privacy-first by construction:
 *  - honours Do-Not-Track / Global Privacy Control and a local opt-out
 *    flag (`localStorage.semayAnalyticsOptOut = "1"`),
 *  - sends path only (no query string), referrer, and coarse vitals,
 *  - uses sendBeacon with a form-encoded payload: a CORS "simple
 *    request" that works from the customer's own domain.
 * The server additionally strips query strings, drops bots, and never
 * stores raw IPs or user-agents (see ANALYTICS_PRIVACY_DISCLOSURE).
 */
export function buildAnalyticsSnippet(
  projectId: string,
  apiBase: string,
): string {
  return `<script>
(function(){
  try{
    if(navigator.doNotTrack==="1"||window.doNotTrack==="1"||navigator.globalPrivacyControl) return;
    if(localStorage.getItem("semayAnalyticsOptOut")==="1") return;
  }catch(e){}
  var endpoint=${JSON.stringify(apiBase.replace(/\/+$/, ""))};
  var projectId=${JSON.stringify(projectId)};
  function send(kind,data){
    try{
      var body=new URLSearchParams();
      body.set("payload",JSON.stringify(Object.assign({projectId:projectId,path:location.pathname},data)));
      var url=endpoint+"/telemetry/"+kind;
      if(!(navigator.sendBeacon&&navigator.sendBeacon(url,body))){
        fetch(url,{method:"POST",body:body,keepalive:true,mode:"no-cors"}).catch(function(){});
      }
    }catch(e){}
  }
  var lastPath=location.pathname;
  send("pageview",{referrer:document.referrer||""});
  // SPA route changes (Next.js/React routers) are page views too.
  function routeChanged(){
    if(location.pathname===lastPath) return;
    lastPath=location.pathname;
    send("pageview",{referrer:""});
  }
  try{
    ["pushState","replaceState"].forEach(function(m){
      var orig=history[m];
      history[m]=function(){var r=orig.apply(this,arguments);routeChanged();return r;};
    });
    addEventListener("popstate",routeChanged);
  }catch(e){}
  var vitals={path:lastPath,device:innerWidth<768?"mobile":innerWidth<1024?"tablet":"desktop"};
  try{
    var nav=performance.getEntriesByType("navigation")[0];
    if(nav) vitals.ttfb=Math.round(nav.responseStart);
    new PerformanceObserver(function(l){l.getEntries().forEach(function(e){
      if(e.name==="first-contentful-paint") vitals.fcp=Math.round(e.startTime);
    });}).observe({type:"paint",buffered:true});
    var interacted=false;
    ["pointerdown","keydown"].forEach(function(t){addEventListener(t,function(){interacted=true;},{once:true,capture:true});});
    new PerformanceObserver(function(l){if(interacted)return;var es=l.getEntries();if(es.length)vitals.lcp=Math.round(es[es.length-1].startTime);})
      .observe({type:"largest-contentful-paint",buffered:true});
    // Session-window CLS (max window, 1s gap / 5s cap), as Google defines it.
    var cls=0,clsWindow=0,clsFirst=0,clsLast=0;
    new PerformanceObserver(function(l){l.getEntries().forEach(function(e){
      if(e.hadRecentInput)return;
      if(clsWindow&&(e.startTime-clsLast>1000||e.startTime-clsFirst>5000)){clsWindow=0;}
      if(!clsWindow)clsFirst=e.startTime;
      clsWindow+=e.value;clsLast=e.startTime;
      if(clsWindow>cls)cls=clsWindow;
    });}).observe({type:"layout-shift",buffered:true});
    // Approximate INP: worst interaction duration (exact INP needs
    // per-interaction grouping the raw Event Timing entries don't give).
    var inp=0;
    new PerformanceObserver(function(l){l.getEntries().forEach(function(e){if(e.interactionId&&e.duration>inp)inp=e.duration;});})
      .observe({type:"event",buffered:true,durationThreshold:16});
    var sent=false;
    function flush(){
      if(sent) return; sent=true;
      vitals.cls=Math.round(cls*1000)/1000;
      if(inp) vitals.inp=Math.round(inp);
      send("vitals",vitals);
    }
    addEventListener("pagehide",flush);
    document.addEventListener("visibilitychange",function(){if(document.visibilityState==="hidden")flush();});
  }catch(e){}
})();
</script>`;
}

export function AnalyticsSnippetPanel({ projectId }: { projectId: string }) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const apiBase =
    process.env.NEXT_PUBLIC_API_URL ||
    (typeof window !== "undefined"
      ? `${window.location.origin}/api/v1`
      : "/api/v1");
  const snippet = buildAnalyticsSnippet(projectId, apiBase);

  const copy = async () => {
    if (await copyTextWithFallback(snippet)) {
      setCopied(true);
      setError("");
      setTimeout(() => setCopied(false), 1800);
    } else {
      setError(COPY_FAILED_MESSAGE);
    }
  };

  return (
    <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
          Web Analytics + Speed Insights snippet
        </h3>
        <button
          type="button"
          onClick={() => void copy()}
          className="inline-flex items-center gap-1 min-h-10 px-2 text-xs font-semibold text-[#10B981] hover:underline cursor-pointer"
        >
          {copied ? (
            <Check className="w-3.5 h-3.5" />
          ) : (
            <Copy className="w-3.5 h-3.5" />
          )}
          {copied ? "Copied" : "Copy snippet"}
        </button>
      </div>
      {error && (
        <p role="alert" className="text-xs text-rose-400">
          {error}
        </p>
      )}
      <pre className="p-3 rounded bg-[var(--bg-canvas)] border border-[var(--border-hairline)] font-mono text-xs text-[var(--text-muted)] overflow-x-auto max-h-56">
        {snippet}
      </pre>
      <div className="flex gap-2 text-xs text-[var(--text-muted)]">
        <ShieldCheck className="w-4 h-4 shrink-0 text-[#10B981]" />
        <p>
          Paste before <code className="font-mono">&lt;/body&gt;</code> (or
          into your root layout) and redeploy, then visit your site once —
          the first page view and vitals sample should appear here within a
          minute. SPA route changes count as page views. It records page
          path (never the query string), referrer host, country when the
          edge provides one, and Core Web Vitals (INP is approximated by
          the worst interaction). No
          cookies or fingerprinting; raw IPs and user-agents are never stored —
          unique visitors use a daily-rotating keyed hash. Visitors with
          Do-Not-Track / Global Privacy Control, known bots, and anyone who sets{" "}
          <code className="font-mono">
            localStorage.semayAnalyticsOptOut=&quot;1&quot;
          </code>{" "}
          are not recorded. Events are pruned after 90 days. Tell your own
          visitors you measure this — the snippet is your disclosure to make.
        </p>
      </div>
    </section>
  );
}
