export interface InvoiceDocumentData {
  invoiceNumber: string;
  txRef: string;
  provider: string;
  providerReference: string;
  planName: string;
  planId: string;
  amountEtb: number;
  currency: string;
  status: string;
  issuedAt: Date;
  workspaceName: string;
  customerName: string;
  customerEmail: string;
}

function escapePdfText(raw: string): string {
  return String(raw || '')
    .replace(/[^\x20-\x7e]/g, '?')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

/**
 * Generates a compact, standards-compliant PDF 1.4 invoice receipt using
 * built-in Type1 Helvetica/Courier fonts (no native binary dependencies).
 */
export function buildInvoicePdfBuffer(data: InvoiceDocumentData): Buffer {
  const issuedStr =
    data.issuedAt.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  const lines: Array<{
    font: 'F2' | 'F1' | 'F3';
    size: number;
    y: number;
    text: string;
  }> = [
    { font: 'F2', size: 18, y: 745, text: 'SEMAY CLOUD PLATFORM' },
    {
      font: 'F1',
      size: 10,
      y: 727,
      text: 'Official Payment Receipt & Tax Invoice (Addis Ababa, Ethiopia)',
    },
    { font: 'F2', size: 13, y: 690, text: `Invoice #${data.invoiceNumber}` },
    { font: 'F1', size: 10, y: 672, text: `Issued At: ${issuedStr}` },
    { font: 'F1', size: 10, y: 656, text: `Status: PAID (${data.status})` },

    { font: 'F2', size: 11, y: 622, text: 'Billed To' },
    { font: 'F1', size: 10, y: 606, text: `Workspace: ${data.workspaceName}` },
    {
      font: 'F1',
      size: 10,
      y: 590,
      text: `Customer: ${data.customerName} <${data.customerEmail}>`,
    },

    { font: 'F2', size: 11, y: 556, text: 'Subscription Line Item' },
    {
      font: 'F3',
      size: 10,
      y: 538,
      text: `Plan Tier       : ${data.planName} (${data.planId})`,
    },
    {
      font: 'F3',
      size: 10,
      y: 522,
      text: 'Billing Cycle   : 30 Days Monthly Workspace Quota',
    },
    {
      font: 'F3',
      size: 10,
      y: 506,
      text: `Settlement      : ${data.provider}`,
    },
    { font: 'F3', size: 10, y: 490, text: `Transaction Ref : ${data.txRef}` },
    {
      font: 'F3',
      size: 10,
      y: 474,
      text: `Gateway Ref     : ${data.providerReference || 'Verified'}`,
    },

    {
      font: 'F2',
      size: 14,
      y: 432,
      text: `Total Paid: ${data.amountEtb.toLocaleString()} ${data.currency}`,
    },
    {
      font: 'F1',
      size: 9,
      y: 390,
      text: 'Thank you for building on Semay Cloud Platform. Retain this PDF for accounting records.',
    },
  ];

  const streamOps = [
    '0.10 0.12 0.16 rg',
    '54 715 m 558 715 l S',
    '54 452 m 558 452 l S',
    ...lines.map(
      (line) =>
        `BT /${line.font} ${line.size} Tf 54 ${line.y} Td (${escapePdfText(line.text)}) Tj ET`,
    ),
  ].join('\n');

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R /F2 5 0 R /F3 6 0 R >> >> /Contents 7 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
    '6 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>\nendobj\n',
    `7 0 obj\n<< /Length ${Buffer.byteLength(streamOps, 'utf8')} >>\nstream\n${streamOps}\nendstream\nendobj\n`,
  ];

  const header = '%PDF-1.4\n';
  const offsets: number[] = [0];
  let cursor = Buffer.byteLength(header, 'utf8');
  for (const obj of objects) {
    offsets.push(cursor);
    cursor += Buffer.byteLength(obj, 'utf8');
  }

  const xrefLines = [
    `xref\n0 ${objects.length + 1}\n`,
    '0000000000 65535 f \n',
    ...offsets
      .slice(1)
      .map((off) => `${String(off).padStart(10, '0')} 00000 n \n`),
  ].join('');

  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${cursor}\n%%EOF\n`;

  return Buffer.from(header + objects.join('') + xrefLines + trailer, 'utf8');
}

export function buildInvoiceHtml(data: InvoiceDocumentData): string {
  const esc = (s: string) =>
    String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Semay Invoice ${esc(data.invoiceNumber)}</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; color: #09090b; margin: 40px auto; max-width: 720px; padding: 24px; }
  .header { display: flex; justify-content: space-between; border-bottom: 2px solid #e4e4e7; padding-bottom: 16px; margin-bottom: 24px; }
  .badge { display: inline-block; padding: 3px 10px; border-radius: 4px; background: #10b9811a; color: #047857; font-size: 12px; font-weight: 600; }
  table { width: 100%; border-collapse: collapse; margin-top: 20px; }
  th, td { text-align: left; padding: 10px 8px; border-bottom: 1px solid #e4e4e7; font-size: 13px; }
  .total { font-size: 18px; font-weight: 700; margin-top: 20px; text-align: right; }
</style>
</head>
<body>
  <div class="header">
    <div>
      <h1 style="margin:0;font-size:20px;">Semay Cloud Platform</h1>
      <p style="margin:4px 0 0;font-size:12px;color:#52525b;">ETB Payment Receipt &amp; Invoice</p>
    </div>
    <div style="text-align:right">
      <div style="font-family:monospace;font-size:14px;font-weight:700;">#${esc(data.invoiceNumber)}</div>
      <div class="badge">${esc(data.status)}</div>
    </div>
  </div>
  <p style="font-size:13px;"><strong>Workspace:</strong> ${esc(data.workspaceName)}<br />
  <strong>Customer:</strong> ${esc(data.customerName)} (${esc(data.customerEmail)})<br />
  <strong>Issued At:</strong> ${esc(data.issuedAt.toISOString())}</p>
  <table>
    <thead><tr><th>Plan</th><th>Provider</th><th>Tx Ref</th><th>Gateway Ref</th><th>Amount</th></tr></thead>
    <tbody>
      <tr>
        <td>${esc(data.planName)} (30 days)</td>
        <td>${esc(data.provider)}</td>
        <td style="font-family:monospace;">${esc(data.txRef)}</td>
        <td style="font-family:monospace;">${esc(data.providerReference || 'Verified')}</td>
        <td><strong>${data.amountEtb.toLocaleString()} ${esc(data.currency)}</strong></td>
      </tr>
    </tbody>
  </table>
  <div class="total">Total Paid: ${data.amountEtb.toLocaleString()} ${esc(data.currency)}</div>
</body>
</html>`;
}
