import type { Metadata } from "next";
import { LegalPage } from "../../components/LegalPage";
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from "../../lib/site";

export const metadata: Metadata = {
  title: "Terms of Service — Semay",
  description: "Terms for deploying apps, databases, and storage on Semay with ETB billing and a Birr spend cap.",
};

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of Service"
      intro="These terms govern your use of Semay, a platform for deploying applications, managed databases, and object storage, billed in Ethiopian Birr. By creating an account or deploying to Semay you agree to them."
    >
      <p className="font-mono text-[12px] text-[var(--text-muted)]">
        Last updated 31 December 2026.
      </p>
      <section>
        <h2>The service</h2>
        <p>
          Semay builds and runs your applications in Docker containers, provisions managed
          databases and S3-compatible object storage, routes traffic through Caddy with
          automatic TLS for custom domains, and provides a console for logs, metrics, team
          roles, API keys, and audit logs. Semay currently operates on a single-server
          deployment: we do not promise a multi-region edge network, a specific uptime
          percentage, or latency figures, and marketing pages label anything not yet built as
          planned. Features may change; we will not remove a paid feature mid-period without
          notice and a remedy.
        </p>
      </section>

      <section>
        <h2>Your account and workspace</h2>
        <ul>
          <li>You are responsible for activity under your account and for keeping your password, two-factor codes, and API keys secret.</li>
          <li>Workspace owners control members and roles. Members with sufficient role can view revealed secrets and deploy code, so invite only people you trust.</li>
          <li>Provide a working email address; billing, security, and service notices go there.</li>
        </ul>
      </section>

      <section>
        <h2>Your content</h2>
        <p>
          Your code, data, and files remain yours. You grant Semay only the rights needed to
          store, build, run, back up, and serve them as you direct. You are responsible for
          having the rights to what you deploy, for your applications&apos; behavior and content,
          and for keeping your own backups of anything you cannot lose — platform backups are a
          convenience, not a guarantee against every failure.
        </p>
      </section>

      <section>
        <h2>Acceptable use</h2>
        <p>You may not use Semay to:</p>
        <ul>
          <li>break Ethiopian law or the law that applies to your users;</li>
          <li>send spam, phish, distribute malware, or attack other systems (including denial-of-service, credential stuffing, and unauthorized scanning);</li>
          <li>mine cryptocurrency or run workloads whose main purpose is consuming platform resources;</li>
          <li>evade plan quotas, billing, the spend cap, or security controls, or access another workspace&apos;s data;</li>
          <li>host content you have no right to host, or that infringes others&apos; rights.</li>
        </ul>
        <p>
          We may suspend a deployment or account that is actively harming the platform or others,
          and we will tell the account holder what happened and how to appeal. Repeated or severe
          abuse ends the account.
        </p>
      </section>

      <section>
        <h2>Plans, ETB billing, and the Birr Spend Guard</h2>
        <ul>
          <li>Plans are priced in Ethiopian Birr per month (currently Free 0 ETB, Starter 450 ETB, Pro 1,800 ETB) and paid through Chapa or Telebirr. No USD card is required. Prices shown in the console at checkout are the prices that apply.</li>
          <li>Paid plans run for the period shown at checkout. If renewal payment fails, paid quotas continue through the grace period shown in the console, after which the workspace returns to the Free plan.</li>
          <li>The Birr Spend Guard lets the workspace owner set a hard monthly cap and choose whether paid resources auto-pause when it is reached. It is a control you configure, not a promise that no charge can ever occur: charges already settled with a payment provider, and anything outside Semay, are not undone by the cap.</li>
          <li>Cancelling a subscription in the console downgrades the workspace as shown there. Fees already paid are not refunded pro-rata, except for duplicate or erroneous charges, or where we fail to provide the paid service — contact support within 30 days of the charge and we will refund to the original payment method where the provider allows it.</li>
          <li>Invoices for successful payments are available in the billing console.</li>
        </ul>
      </section>

      <section>
        <h2>Availability and support</h2>
        <p>
          We work to keep Semay running and to communicate honestly about incidents, but the
          service is provided without an uptime guarantee. Support is available through the
          console support page and{" "}
          <a href={SUPPORT_MAILTO} className="underline underline-offset-4 semay-focusable">{SUPPORT_EMAIL}</a>{" "}
          in English or Amharic; response times are best-effort, not guaranteed.
        </p>
      </section>

      <section>
        <h2>Ending the service</h2>
        <ul>
          <li>You can delete projects, databases, buckets, your workspace, or your account at any time from the console (typed confirmation required). Export what you need first; deletion is permanent.</li>
          <li>We may end or suspend service for breach of these terms, non-payment after the grace period, or legal requirement, with notice where the situation allows.</li>
        </ul>
      </section>

      <section>
        <h2>Liability</h2>
        <p>
          To the extent the law allows, Semay is not liable for indirect or consequential losses
          (such as lost profits or lost data where you held no backup), and our total liability
          for a claim is limited to the amount you paid Semay in the three months before the
          event. Nothing in these terms limits liability that cannot legally be limited.
        </p>
      </section>

      <section>
        <h2>Changes and contact</h2>
        <p>
          We may update these terms; material changes will be announced by email or in the
          console with a new effective date before they apply. Questions:{" "}
          <a href={SUPPORT_MAILTO} className="underline underline-offset-4 semay-focusable">{SUPPORT_EMAIL}</a>.
        </p>
      </section>
    </LegalPage>
  );
}
