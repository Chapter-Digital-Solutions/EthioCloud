"use client";

import { useEffect } from "react";

export default function AuditLogsRedirectPage() {
  useEffect(() => {
    window.location.replace("/settings?tab=audit-logs");
  }, []);

  return null;
}
