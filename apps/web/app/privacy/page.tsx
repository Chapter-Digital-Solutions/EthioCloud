import type { Metadata } from "next";
import { LegalPage } from "../../components/LegalPage";
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from "../../lib/site";

export const metadata: Metadata = {
  title: "Privacy Policy — Semay",
  description: "How Semay handles account data, your code, secrets, databases, and ETB billing records.",
};

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy Policy"
      intro="In short: your code and data are yours; we collect only what we need to run Semay and bill you in Birr, and we never sell it. This policy says plainly what we collect, why, who else touches it, and how you get it back or delete it."
    >
      <p className="font-mono text-[12px] text-[var(--text-muted)]">
        Last updated 31 December 2026.
      </p>
      <section>
        <h2>What we collect</h2>
        <ul>
          <li><strong>Account data:</strong> your name, email address, password hash (never the password itself), and — if you enable it — two-factor authentication secrets, which are stored encrypted.</li>
          <li><strong>Workspace data:</strong> organization names, member roles, invitations, and activity-log entries recording who did what in a workspace.</li>
          <li><strong>Your content:</strong> the code, container images, environment variables and secrets, databases, and files in file storage that you deploy or upload. This is yours; we process it only to run the service you asked for.</li>
          <li><strong>Billing records:</strong> plan, transaction references, amounts in ETB, provider (Chapa or Telebirr), and payment status. We do not receive or store your card number or Telebirr PIN.</li>
          <li><strong>Operational data:</strong> build and runtime logs, measurements of how much CPU and memory your apps use, IP addresses in request and security logs, and support messages you send us.</li>
        </ul>
      </section>

      <section>
        <h2>How we use it</h2>
        <p>
          To operate your deployments, databases, storage, and domains; to bill you in Birr and
          enforce the spend cap you set; to secure accounts (sign-in, two-factor checks, abuse
          prevention); to show you your own logs, metrics, and activity log; and to answer support
          requests. We do not sell personal data, and we do not use your code or database contents
          to train models or for advertising.
        </p>
      </section>

      <section>
        <h2>Secrets</h2>
        <p>
          Environment variables and other secrets you store in Semay are encrypted when stored and
          hidden in the console by default; they are revealed only when an authorized workspace
          member explicitly asks, and they are given to your app when it runs. Anyone
          with sufficient workspace role can reveal them, so treat workspace membership as access
          to your secrets and remove people promptly when they leave.
        </p>
      </section>

      <section>
        <h2>Who else processes data</h2>
        <ul>
          <li><strong>Chapa and Telebirr (Ethio telecom):</strong> payment processing for ETB plan purchases. They receive the amount, transaction reference, and the contact details needed to complete payment, under their own privacy policies.</li>
          <li><strong>Let&apos;s Encrypt:</strong> certificate issuance for custom domains; domain names are submitted for validation and appear in public certificate-transparency logs, as with any public TLS certificate.</li>
          <li><strong>GitHub and Google:</strong> only if you choose to sign in or connect a repository through them; we receive the profile and repository access you approve on their consent screens.</li>
          <li><strong>AI model providers (Google Gemini, Groq, OpenRouter, Cloudflare Workers AI, Anthropic Claude, OpenAI):</strong> only when you use Copilot chat, Deploy Doctor AI diagnosis, or the AI model router. Copilot tries free tiers first; free tiers can have weaker data protections (for example, Gemini&apos;s free tier may use content to improve Google products, and OpenRouter free models run on other companies&apos; servers). Each Copilot answer is labelled with the provider that answered. Your prompt is sent to that provider and processed on servers outside Ethiopia, under the provider&apos;s own terms and privacy policy. Prompts are not stored by Semay beyond request metadata (provider, model, token counts, estimated cost, status) — but the provider receives the full prompt text. Never paste secrets, passwords, API keys, or personal data into AI model router prompts.</li>
          <li><strong>Our server infrastructure:</strong> Semay currently runs on server infrastructure we operate. Your content is stored there, including database backups in file storage on the same platform. Keep your own off-platform copies of anything you cannot afford to lose.</li>
        </ul>
        <p>We disclose data to authorities only when legally required, and we will tell you unless the law prohibits it.</p>
      </section>

      <section>
        <h2>Retention, export, and deletion</h2>
        <ul>
          <li>Your content stays until you delete it: delete a project, database, bucket, or domain in the console and it is removed from the live platform; backups you created remain until you delete them.</li>
          <li>You can export your data at any time using the tools you already have: your Git repository is your code, database connection details and backups let you dump your databases, and object-storage keys let you download your files.</li>
          <li>Deleting a workspace (Settings, owner only, typed confirmation) removes its projects, databases, storage, and domains. Deleting your account revokes your sessions and removes your profile; workspaces you solely own must be deleted or transferred first.</li>
          <li>Billing records and audit logs are retained after deletion where needed for accounting, tax, fraud prevention, and dispute handling, then deleted or anonymized.</li>
        </ul>
      </section>

      <section>
        <h2>Security practices</h2>
        <p>
          Passwords are hashed, secrets are encrypted at rest and masked by default, sessions can
          be reviewed and revoked, two-factor authentication is available, API keys are shown once
          and stored hashed, and destructive actions require confirmation. No system is perfectly
          secure: if we confirm a breach affecting your data, we will notify affected account
          holders by email and describe what happened and what we changed.
        </p>
      </section>

      <section>
        <h2>Your choices</h2>
        <p>
          You can access and correct your profile in Settings, manage workspace members and API
          keys, download invoices, and delete your workspace or account as described above. For
          anything the console does not cover, email{" "}
          <a href={SUPPORT_MAILTO} className="underline underline-offset-4 semay-focusable">{SUPPORT_EMAIL}</a>{" "}
          and we will respond to the address on the account.
        </p>
      </section>

      <section>
        <h2>Changes</h2>
        <p>
          If this policy changes materially, we will update the effective date above and notify
          account holders by email or in the console before the change applies to existing data.
        </p>
      </section>
    </LegalPage>
  );
}
